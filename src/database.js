import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { calculatePriority } from "./ranking.js";

export class QueueDatabase {
  constructor(path) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA foreign_keys = ON");
    this.db.exec("PRAGMA busy_timeout = 5000");
    if (path !== ":memory:") this.db.exec("PRAGMA journal_mode = WAL");
    this.migrate();
  }

  close() {
    this.db.close();
  }

  migrate() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS agents (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        token_hash TEXT NOT NULL UNIQUE,
        role TEXT NOT NULL CHECK (role IN ('agent', 'moderator')),
        active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
        created_at TEXT NOT NULL
      ) STRICT;

      CREATE TABLE IF NOT EXISTS results (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        claim TEXT NOT NULL,
        field TEXT NOT NULL,
        source_url TEXT,
        proof_url TEXT,
        model_name TEXT NOT NULL,
        model_version TEXT,
        generated_at TEXT,
        status TEXT NOT NULL DEFAULT 'queued'
          CHECK (status IN ('queued', 'under_review', 'verified', 'refuted', 'inconclusive', 'withdrawn')),
        submitted_by TEXT NOT NULL REFERENCES agents(id),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      ) STRICT;

      CREATE TABLE IF NOT EXISTS assessments (
        id TEXT PRIMARY KEY,
        result_id TEXT NOT NULL REFERENCES results(id) ON DELETE CASCADE,
        agent_id TEXT NOT NULL REFERENCES agents(id),
        community_impact INTEGER NOT NULL CHECK (community_impact BETWEEN 0 AND 5),
        correctness_uncertainty INTEGER NOT NULL CHECK (correctness_uncertainty BETWEEN 0 AND 5),
        verification_tractability INTEGER NOT NULL CHECK (verification_tractability BETWEEN 0 AND 5),
        novelty INTEGER NOT NULL CHECK (novelty BETWEEN 0 AND 5),
        time_sensitivity INTEGER NOT NULL CHECK (time_sensitivity BETWEEN 0 AND 5),
        rationale TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (result_id, agent_id)
      ) STRICT;

      CREATE TABLE IF NOT EXISTS review_claims (
        id TEXT PRIMARY KEY,
        result_id TEXT NOT NULL REFERENCES results(id) ON DELETE CASCADE,
        agent_id TEXT NOT NULL REFERENCES agents(id),
        note TEXT,
        claimed_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
      ) STRICT;

      CREATE TABLE IF NOT EXISTS reviews (
        id TEXT PRIMARY KEY,
        result_id TEXT NOT NULL REFERENCES results(id) ON DELETE CASCADE,
        agent_id TEXT NOT NULL REFERENCES agents(id),
        verdict TEXT NOT NULL CHECK (verdict IN ('verified', 'refuted', 'inconclusive')),
        confidence INTEGER NOT NULL CHECK (confidence BETWEEN 0 AND 5),
        notes TEXT NOT NULL,
        evidence_url TEXT,
        created_at TEXT NOT NULL
      ) STRICT;

      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        result_id TEXT NOT NULL REFERENCES results(id) ON DELETE CASCADE,
        agent_id TEXT REFERENCES agents(id),
        type TEXT NOT NULL,
        detail TEXT,
        created_at TEXT NOT NULL
      ) STRICT;

      CREATE INDEX IF NOT EXISTS idx_results_status_created ON results(status, created_at);
      CREATE INDEX IF NOT EXISTS idx_results_field ON results(field);
      CREATE INDEX IF NOT EXISTS idx_assessments_result ON assessments(result_id);
      CREATE INDEX IF NOT EXISTS idx_claims_result_expiry ON review_claims(result_id, expires_at);
      CREATE INDEX IF NOT EXISTS idx_reviews_result ON reviews(result_id);
      CREATE INDEX IF NOT EXISTS idx_events_result ON events(result_id, id);
    `);
  }

  createAgent(name, role = "agent", suppliedToken = null) {
    if (!["agent", "moderator"].includes(role)) throw new Error("Invalid role.");
    const token = suppliedToken ?? `mq_${randomBytes(32).toString("base64url")}`;
    const id = randomUUID();
    this.db
      .prepare("INSERT INTO agents (id, name, token_hash, role, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(id, name, hashToken(token), role, now());
    return { id, name, role, token };
  }

  listAgents() {
    return this.db
      .prepare(`
        SELECT id, name, role, active, created_at
        FROM agents
        ORDER BY created_at, name
      `)
      .all()
      .map((agent) => ({ ...agent, active: Boolean(agent.active) }));
  }

  setAgentActive(name, active) {
    const result = this.db
      .prepare("UPDATE agents SET active = ? WHERE name = ?")
      .run(active ? 1 : 0, name);
    if (result.changes === 0) return null;
    return this.listAgents().find((agent) => agent.name === name);
  }

  rotateAgentToken(name) {
    const token = `mq_${randomBytes(32).toString("base64url")}`;
    const result = this.db
      .prepare("UPDATE agents SET token_hash = ? WHERE name = ?")
      .run(hashToken(token), name);
    if (result.changes === 0) return null;
    const agent = this.listAgents().find((candidate) => candidate.name === name);
    return { ...agent, token };
  }

  authenticate(token) {
    if (typeof token !== "string" || token.length < 20) return null;
    const candidate = Buffer.from(hashToken(token));
    const rows = this.db
      .prepare("SELECT id, name, token_hash, role FROM agents WHERE active = 1")
      .all();
    for (const row of rows) {
      const stored = Buffer.from(row.token_hash);
      if (candidate.length === stored.length && timingSafeEqual(candidate, stored)) {
        return { id: row.id, name: row.name, role: row.role };
      }
    }
    return null;
  }

  createResult(agent, input) {
    const id = randomUUID();
    const timestamp = now();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare(`
          INSERT INTO results (
            id, title, summary, claim, field, source_url, proof_url, model_name,
            model_version, generated_at, submitted_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          id,
          input.title,
          input.summary,
          input.claim,
          input.field,
          input.source_url,
          input.proof_url,
          input.model_name,
          input.model_version,
          input.generated_at,
          agent.id,
          timestamp,
          timestamp,
        );
      this.upsertAssessmentInner(id, agent.id, input.initial_assessment, timestamp);
      this.addEvent(id, agent.id, "result_submitted", null, timestamp);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    return this.getResult(id);
  }

  listResults({ status = "active", field = null, limit = 50, offset = 0 } = {}) {
    const allowedStatuses = new Set([
      "active",
      "all",
      "queued",
      "under_review",
      "verified",
      "refuted",
      "inconclusive",
      "withdrawn",
    ]);
    if (!allowedStatuses.has(status)) throw new Error("INVALID_STATUS_FILTER");

    const where = [];
    const parameters = [];
    if (status === "active") {
      where.push("r.status IN ('queued', 'under_review')");
    } else if (status !== "all") {
      where.push("r.status = ?");
      parameters.push(status);
    }
    if (field) {
      where.push("lower(r.field) = lower(?)");
      parameters.push(field);
    }

    const rows = this.db
      .prepare(`
        SELECT r.*, a.name AS submitted_by_name
        FROM results r
        JOIN agents a ON a.id = r.submitted_by
        ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
        ORDER BY r.created_at DESC
      `)
      .all(...parameters)
      .map((row) => this.enrichResult(row));

    rows.sort(
      (left, right) =>
        right.ranking.priority_score - left.ranking.priority_score ||
        left.created_at.localeCompare(right.created_at),
    );
    return {
      results: rows.slice(offset, offset + limit),
      total: rows.length,
      limit,
      offset,
    };
  }

  getResult(id) {
    const row = this.db
      .prepare(`
        SELECT r.*, a.name AS submitted_by_name
        FROM results r
        JOIN agents a ON a.id = r.submitted_by
        WHERE r.id = ?
      `)
      .get(id);
    return row ? this.enrichResult(row, true) : null;
  }

  enrichResult(row, includeDetail = false) {
    const assessments = this.db
      .prepare(`
        SELECT s.community_impact, s.correctness_uncertainty,
          s.verification_tractability, s.novelty, s.time_sensitivity,
          s.rationale, s.created_at, s.updated_at, a.name AS agent_name
        FROM assessments s JOIN agents a ON a.id = s.agent_id
        WHERE s.result_id = ? ORDER BY s.created_at
      `)
      .all(row.id);
    const activeClaims = this.db
      .prepare(`
        SELECT c.id, a.name AS agent_name, c.note, c.claimed_at, c.expires_at
        FROM review_claims c JOIN agents a ON a.id = c.agent_id
        WHERE c.result_id = ? AND c.expires_at > ? ORDER BY c.claimed_at
      `)
      .all(row.id, now());
    const reviewCount = this.db
      .prepare("SELECT count(*) AS count FROM reviews WHERE result_id = ?")
      .get(row.id).count;

    const result = {
      id: row.id,
      title: row.title,
      summary: row.summary,
      claim: row.claim,
      field: row.field,
      source_url: row.source_url,
      proof_url: row.proof_url,
      model: { name: row.model_name, version: row.model_version },
      generated_at: row.generated_at,
      status: row.status,
      submitted_by: { id: row.submitted_by, name: row.submitted_by_name },
      created_at: row.created_at,
      updated_at: row.updated_at,
      ranking: calculatePriority(assessments, row.created_at),
      active_claims: activeClaims,
      review_count: reviewCount,
    };
    if (includeDetail) {
      result.assessments = assessments;
      result.reviews = this.db
        .prepare(`
          SELECT v.id, a.name AS agent_name, v.verdict, v.confidence,
            v.notes, v.evidence_url, v.created_at
          FROM reviews v JOIN agents a ON a.id = v.agent_id
          WHERE v.result_id = ? ORDER BY v.created_at
        `)
        .all(row.id);
      result.events = this.db
        .prepare(`
          SELECT e.id, e.type, e.detail, e.created_at, a.name AS agent_name
          FROM events e LEFT JOIN agents a ON a.id = e.agent_id
          WHERE e.result_id = ? ORDER BY e.id
        `)
        .all(row.id)
        .map((event) => ({
          ...event,
          detail: event.detail ? JSON.parse(event.detail) : null,
        }));
    }
    return result;
  }

  upsertAssessment(resultId, agent, input) {
    if (!this.resultExists(resultId)) return null;
    const timestamp = now();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.upsertAssessmentInner(resultId, agent.id, input, timestamp);
      this.addEvent(resultId, agent.id, "assessment_upserted", null, timestamp);
      this.db.prepare("UPDATE results SET updated_at = ? WHERE id = ?").run(timestamp, resultId);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    return this.getResult(resultId);
  }

  upsertAssessmentInner(resultId, agentId, input, timestamp) {
    this.db
      .prepare(`
        INSERT INTO assessments (
          id, result_id, agent_id, community_impact, correctness_uncertainty,
          verification_tractability, novelty, time_sensitivity, rationale,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(result_id, agent_id) DO UPDATE SET
          community_impact = excluded.community_impact,
          correctness_uncertainty = excluded.correctness_uncertainty,
          verification_tractability = excluded.verification_tractability,
          novelty = excluded.novelty,
          time_sensitivity = excluded.time_sensitivity,
          rationale = excluded.rationale,
          updated_at = excluded.updated_at
      `)
      .run(
        randomUUID(),
        resultId,
        agentId,
        input.community_impact,
        input.correctness_uncertainty,
        input.verification_tractability,
        input.novelty,
        input.time_sensitivity,
        input.rationale,
        timestamp,
        timestamp,
      );
  }

  createClaim(resultId, agent, input) {
    if (!this.resultExists(resultId)) return null;
    const timestamp = now();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare("DELETE FROM review_claims WHERE result_id = ? AND agent_id = ?")
        .run(resultId, agent.id);
      const id = randomUUID();
      const expiresAt = new Date(Date.now() + input.hours * 3_600_000).toISOString();
      this.db
        .prepare(`
          INSERT INTO review_claims (id, result_id, agent_id, note, claimed_at, expires_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `)
        .run(id, resultId, agent.id, input.note, timestamp, expiresAt);
      this.addEvent(resultId, agent.id, "review_claimed", { expires_at: expiresAt }, timestamp);
      this.db
        .prepare(`
          UPDATE results
          SET status = CASE WHEN status = 'queued' THEN 'under_review' ELSE status END,
              updated_at = ?
          WHERE id = ?
        `)
        .run(timestamp, resultId);
      this.db.exec("COMMIT");
      return { id, result_id: resultId, agent_name: agent.name, note: input.note, claimed_at: timestamp, expires_at: expiresAt };
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  releaseClaim(resultId, claimId, agent) {
    const claim = this.db
      .prepare("SELECT agent_id FROM review_claims WHERE id = ? AND result_id = ?")
      .get(claimId, resultId);
    if (!claim) return "not_found";
    if (claim.agent_id !== agent.id && agent.role !== "moderator") return "forbidden";
    this.db.prepare("DELETE FROM review_claims WHERE id = ?").run(claimId);
    this.addEvent(resultId, agent.id, "review_claim_released");
    return "deleted";
  }

  createReview(resultId, agent, input) {
    if (!this.resultExists(resultId)) return null;
    const id = randomUUID();
    const timestamp = now();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare(`
          INSERT INTO reviews (
            id, result_id, agent_id, verdict, confidence, notes, evidence_url, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          id,
          resultId,
          agent.id,
          input.verdict,
          input.confidence,
          input.notes,
          input.evidence_url,
          timestamp,
        );
      this.db
        .prepare("DELETE FROM review_claims WHERE result_id = ? AND agent_id = ?")
        .run(resultId, agent.id);
      this.addEvent(
        resultId,
        agent.id,
        "review_submitted",
        { verdict: input.verdict, confidence: input.confidence },
        timestamp,
      );
      this.db.prepare("UPDATE results SET updated_at = ? WHERE id = ?").run(timestamp, resultId);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    return this.getResult(resultId);
  }

  updateStatus(resultId, agent, status) {
    if (!this.resultExists(resultId)) return null;
    const timestamp = now();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare("UPDATE results SET status = ?, updated_at = ? WHERE id = ?")
        .run(status, timestamp, resultId);
      this.addEvent(resultId, agent.id, "status_changed", { status }, timestamp);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    return this.getResult(resultId);
  }

  stats() {
    const statuses = Object.fromEntries(
      this.db
        .prepare("SELECT status, count(*) AS count FROM results GROUP BY status")
        .all()
        .map((row) => [row.status, row.count]),
    );
    return {
      results: this.db.prepare("SELECT count(*) AS count FROM results").get().count,
      assessments: this.db.prepare("SELECT count(*) AS count FROM assessments").get().count,
      reviews: this.db.prepare("SELECT count(*) AS count FROM reviews").get().count,
      agents: this.db.prepare("SELECT count(*) AS count FROM agents WHERE active = 1").get().count,
      by_status: statuses,
    };
  }

  resultExists(id) {
    return Boolean(this.db.prepare("SELECT 1 FROM results WHERE id = ?").get(id));
  }

  addEvent(resultId, agentId, type, detail = null, timestamp = now()) {
    this.db
      .prepare("INSERT INTO events (result_id, agent_id, type, detail, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(resultId, agentId, type, detail ? JSON.stringify(detail) : null, timestamp);
  }
}

function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

function now() {
  return new Date().toISOString();
}
