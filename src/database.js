import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { formatUsdc } from "./payments.js";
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
        reviewer_approved INTEGER NOT NULL DEFAULT 1 CHECK (reviewer_approved IN (0, 1)),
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
        proof_filename TEXT,
        proof_media_type TEXT,
        proof_size_bytes INTEGER,
        proof_sha256 TEXT,
        proof_stored_name TEXT,
        model_name TEXT,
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
        -- Zero remains physically valid only so a fresh server can receive an
        -- old-client assessment without failing after validation. Current
        -- inputs require 1..5, and confidence_correct NULL keeps the entire
        -- legacy row out of current ranking and presentation semantics.
        community_impact INTEGER NOT NULL CHECK (community_impact BETWEEN 0 AND 5),
        confidence_correct INTEGER CHECK (confidence_correct BETWEEN 1 AND 5),
        rationale TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        CHECK (confidence_correct IS NULL OR community_impact BETWEEN 1 AND 5),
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

      CREATE TABLE IF NOT EXISTS payments (
        id TEXT PRIMARY KEY,
        result_id TEXT NOT NULL UNIQUE REFERENCES results(id) ON DELETE CASCADE,
        tx_hash TEXT NOT NULL UNIQUE,
        chain_id INTEGER NOT NULL,
        token_address TEXT NOT NULL,
        payer_address TEXT NOT NULL,
        recipient_address TEXT NOT NULL,
        refund_address TEXT,
        payer_signature TEXT,
        refund_signature TEXT,
        amount_base_units TEXT NOT NULL,
        required_base_units TEXT NOT NULL,
        confirmed_block INTEGER NOT NULL,
        log_index INTEGER NOT NULL,
        refund_tx_hash TEXT UNIQUE,
        refunded_base_units TEXT,
        paid_at TEXT NOT NULL,
        refunded_at TEXT
      ) STRICT;

      CREATE TABLE IF NOT EXISTS payment_spends (
        id TEXT PRIMARY KEY,
        result_id TEXT NOT NULL REFERENCES results(id) ON DELETE CASCADE,
        amount_base_units TEXT NOT NULL,
        note TEXT NOT NULL,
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
      CREATE INDEX IF NOT EXISTS idx_payment_spends_result ON payment_spends(result_id);
      CREATE INDEX IF NOT EXISTS idx_events_result ON events(result_id, id);
    `);
    this.ensureColumn(
      "agents",
      "reviewer_approved",
      "INTEGER NOT NULL DEFAULT 1 CHECK (reviewer_approved IN (0, 1))",
    );
    this.ensureColumn("payments", "refund_address", "TEXT");
    this.ensureColumn("payments", "payer_signature", "TEXT");
    this.ensureColumn("payments", "refund_signature", "TEXT");
    this.ensureColumn("results", "proof_filename", "TEXT");
    this.ensureColumn("results", "proof_media_type", "TEXT");
    this.ensureColumn("results", "proof_size_bytes", "INTEGER");
    this.ensureColumn("results", "proof_sha256", "TEXT");
    this.ensureColumn("results", "proof_stored_name", "TEXT");
    this.ensureColumn(
      "assessments",
      "confidence_correct",
      "INTEGER CHECK (confidence_correct BETWEEN 1 AND 5)",
    );
    this.assessmentColumns = new Set(
      this.db.prepare("PRAGMA table_info(assessments)").all().map((column) => column.name),
    );
    this.db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_results_proof_stored_name
      ON results(proof_stored_name)
      WHERE proof_stored_name IS NOT NULL
    `);
    this.db.exec("UPDATE payments SET refund_address = payer_address WHERE refund_address IS NULL");
  }

  ensureColumn(table, column, definition) {
    const exists = this.db
      .prepare(`PRAGMA table_info(${table})`)
      .all()
      .some((candidate) => candidate.name === column);
    if (!exists) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }

  createAgent(name, role = "agent", suppliedToken = null, reviewerApproved = true) {
    if (!["agent", "moderator"].includes(role)) throw new Error("Invalid role.");
    const token = suppliedToken ?? `mq_${randomBytes(32).toString("base64url")}`;
    const id = randomUUID();
    this.db
      .prepare(`
        INSERT INTO agents (id, name, token_hash, role, active, reviewer_approved, created_at)
        VALUES (?, ?, ?, ?, 1, ?, ?)
      `)
      .run(id, name, hashToken(token), role, reviewerApproved ? 1 : 0, now());
    return { id, name, role, active: true, reviewer_approved: reviewerApproved, token };
  }

  registerAgent(name) {
    return this.createAgent(name, "agent", null, false);
  }

  listAgents() {
    return this.db
      .prepare(`
        SELECT id, name, role, active, reviewer_approved, created_at
        FROM agents
        ORDER BY created_at, name
      `)
      .all()
      .map((agent) => ({
        ...agent,
        active: Boolean(agent.active),
        reviewer_approved: Boolean(agent.reviewer_approved),
      }));
  }

  setAgentActive(name, active) {
    const result = this.db
      .prepare("UPDATE agents SET active = ? WHERE name = ?")
      .run(active ? 1 : 0, name);
    if (result.changes === 0) return null;
    return this.listAgents().find((agent) => agent.name === name);
  }

  approveAgent(name, role = "agent") {
    if (!["agent", "moderator"].includes(role)) throw new Error("Invalid role.");
    const result = this.db
      .prepare("UPDATE agents SET reviewer_approved = 1, role = ? WHERE name = ?")
      .run(role, name);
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
      .prepare(`
        SELECT id, name, token_hash, role, reviewer_approved
        FROM agents WHERE active = 1
      `)
      .all();
    for (const row of rows) {
      const stored = Buffer.from(row.token_hash);
      if (candidate.length === stored.length && timingSafeEqual(candidate, stored)) {
        return {
          id: row.id,
          name: row.name,
          role: row.role,
          reviewer_approved: Boolean(row.reviewer_approved),
        };
      }
    }
    return null;
  }

  createResult(agent, input, payment, options = {}) {
    const id = options.id ?? randomUUID();
    const proof = options.proof ?? null;
    const timestamp = now();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare(`
          INSERT INTO results (
            id, title, summary, claim, field, source_url, proof_url,
            proof_filename, proof_media_type, proof_size_bytes, proof_sha256, proof_stored_name,
            model_name, model_version, generated_at,
            submitted_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          id,
          input.title,
          input.summary,
          input.claim,
          input.field,
          input.source_url,
          null,
          proof?.filename ?? null,
          proof?.media_type ?? null,
          proof?.size_bytes ?? null,
          proof?.sha256 ?? null,
          proof?.stored_name ?? null,
          input.model_name ?? "",
          input.model_version,
          input.generated_at,
          agent.id,
          timestamp,
          timestamp,
        );
      this.db
        .prepare(`
          INSERT INTO payments (
            id, result_id, tx_hash, chain_id, token_address, payer_address,
            recipient_address, refund_address, payer_signature, refund_signature,
            amount_base_units, required_base_units, confirmed_block, log_index,
            paid_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          randomUUID(),
          id,
          payment.tx_hash,
          payment.chain_id,
          payment.token_address,
          payment.payer_address,
          payment.recipient_address,
          payment.refund_address,
          payment.payer_signature,
          payment.refund_signature,
          payment.amount_base_units,
          payment.required_base_units,
          payment.confirmed_block,
          payment.log_index,
          timestamp,
        );
      this.addEvent(id, agent.id, "result_submitted", null, timestamp);
      this.addEvent(
        id,
        agent.id,
        "submission_fee_received",
        {
          tx_hash: payment.tx_hash,
          amount_base_units: payment.amount_base_units,
        },
        timestamp,
      );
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
      where.push("r.field = ?");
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
        (right.ranking.priority_score ?? -1) - (left.ranking.priority_score ?? -1) ||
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
        SELECT s.community_impact, s.confidence_correct, s.rationale,
          s.created_at, s.updated_at, a.name AS agent_name
        FROM assessments s JOIN agents a ON a.id = s.agent_id
        WHERE s.result_id = ?
          AND s.agent_id != ?
          AND a.active = 1
          AND a.reviewer_approved = 1
        ORDER BY s.created_at
      `)
      .all(row.id, row.submitted_by)
      .map((assessment) =>
        assessment.confidence_correct === null
          ? {
              ...assessment,
              // The pre-migration impact scale had different semantics. Keep
              // its stored value intact, but never expose it as a current
              // base-2 logarithmic impact level.
              community_impact: null,
            }
          : assessment,
      );
    const activeClaims = this.db
      .prepare(`
        SELECT c.id, a.name AS agent_name, c.note, c.claimed_at, c.expires_at
        FROM review_claims c JOIN agents a ON a.id = c.agent_id
        WHERE c.result_id = ? AND c.expires_at > ? ORDER BY c.claimed_at
      `)
      .all(row.id, now());
    const reviews = this.db
      .prepare(`
        SELECT v.id, a.name AS agent_name, v.verdict, v.confidence,
          v.notes, v.evidence_url, v.created_at
        FROM reviews v JOIN agents a ON a.id = v.agent_id
        WHERE v.result_id = ? ORDER BY v.created_at
      `)
      .all(row.id);

    const ranking = calculatePriority(assessments, reviews);
    const result = {
      id: row.id,
      title: row.title,
      summary: row.summary,
      claim: row.claim,
      field: row.field,
      source_url: row.source_url,
      proof_url: row.proof_url,
      proof: row.proof_stored_name
        ? {
            filename: row.proof_filename,
            media_type: row.proof_media_type,
            size_bytes: row.proof_size_bytes,
            sha256: row.proof_sha256,
            download_url: `/api/v1/results/${row.id}/proof`,
          }
        : null,
      model: { name: row.model_name || null, version: row.model_version },
      generated_at: row.generated_at,
      status: row.status,
      submitted_by: { id: row.submitted_by, name: row.submitted_by_name },
      created_at: row.created_at,
      updated_at: row.updated_at,
      ranking,
      payment: this.getPayment(row.id),
      active_claims: activeClaims,
      review_count: reviews.length,
    };
    if (includeDetail) {
      result.assessments = assessments;
      result.reviews = reviews;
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
    const result = this.db.prepare("SELECT submitted_by FROM results WHERE id = ?").get(resultId);
    if (!result) return "not_found";
    if (result.submitted_by === agent.id) return "self_assessment_forbidden";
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
    const legacyDefaults = {
      correctness_uncertainty: 0,
      problem_scale: 3,
      verification_tractability: 0,
      novelty: 0,
      time_sensitivity: 0,
    };
    const legacyColumns = Object.keys(legacyDefaults).filter((column) =>
      this.assessmentColumns.has(column),
    );
    const existing = legacyColumns.length
      ? this.db
          .prepare(`
            SELECT ${legacyColumns.join(", ")}
            FROM assessments WHERE result_id = ? AND agent_id = ?
          `)
          .get(resultId, agentId)
      : null;
    const legacyValues = legacyColumns.map((column) => {
      if (column === "correctness_uncertainty") {
        return input.legacy_correctness_uncertainty ??
          existing?.correctness_uncertainty ??
          legacyDefaults[column];
      }
      if (column === "problem_scale") {
        return input.legacy_problem_scale ??
          existing?.problem_scale ??
          legacyDefaults[column];
      }
      return existing?.[column] ?? legacyDefaults[column];
    });
    const columns = [
      "id",
      "result_id",
      "agent_id",
      "community_impact",
      "confidence_correct",
      ...legacyColumns,
      "rationale",
      "created_at",
      "updated_at",
    ];
    const updates = [
      `community_impact = CASE
        WHEN excluded.confidence_correct IS NULL
          AND assessments.confidence_correct IS NOT NULL
        THEN assessments.community_impact
        ELSE excluded.community_impact
      END`,
      "confidence_correct = COALESCE(excluded.confidence_correct, assessments.confidence_correct)",
      ...legacyColumns.map((column) => `${column} = excluded.${column}`),
      `rationale = CASE
        WHEN excluded.confidence_correct IS NULL
          AND assessments.confidence_correct IS NOT NULL
        THEN assessments.rationale
        ELSE excluded.rationale
      END`,
      `updated_at = CASE
        WHEN excluded.confidence_correct IS NULL
          AND assessments.confidence_correct IS NOT NULL
        THEN assessments.updated_at
        ELSE excluded.updated_at
      END`,
    ];
    this.db
      .prepare(`
        INSERT INTO assessments (${columns.join(", ")})
        VALUES (${columns.map(() => "?").join(", ")})
        ON CONFLICT(result_id, agent_id) DO UPDATE SET ${updates.join(", ")}
      `)
      .run(
        randomUUID(),
        resultId,
        agentId,
        input.community_impact,
        input.confidence_correct,
        ...legacyValues,
        input.rationale,
        timestamp,
        timestamp,
      );
  }

  getProof(resultId) {
    const proof = this.db
      .prepare(`
        SELECT proof_filename AS filename, proof_media_type AS media_type,
          proof_size_bytes AS size_bytes, proof_sha256 AS sha256,
          proof_stored_name AS stored_name
        FROM results
        WHERE id = ? AND proof_stored_name IS NOT NULL
      `)
      .get(resultId);
    return proof ?? null;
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

  paymentTransactionUsed(txHash) {
    return Boolean(this.db.prepare("SELECT 1 FROM payments WHERE tx_hash = ?").get(txHash.toLowerCase()));
  }

  getPayment(resultId) {
    const payment = this.db
      .prepare(`
        SELECT p.*, COALESCE((
          SELECT sum(CAST(s.amount_base_units AS INTEGER))
          FROM payment_spends s WHERE s.result_id = p.result_id
        ), 0) AS spent_base_units
        FROM payments p WHERE p.result_id = ?
      `)
      .get(resultId);
    return payment ? publicPayment(payment) : null;
  }

  listPayments() {
    return this.db
      .prepare(`
        SELECT p.*, r.title, COALESCE((
          SELECT sum(CAST(s.amount_base_units AS INTEGER))
          FROM payment_spends s WHERE s.result_id = p.result_id
        ), 0) AS spent_base_units
        FROM payments p JOIN results r ON r.id = p.result_id
        ORDER BY p.paid_at
      `)
      .all()
      .map((payment) => ({ ...publicPayment(payment), title: payment.title }));
  }

  recordPaymentSpend(resultId, amountBaseUnits, note) {
    const payment = this.getPayment(resultId);
    if (!payment) return null;
    const amount = BigInt(amountBaseUnits);
    if (amount <= 0n || amount > BigInt(payment.refundable_base_units)) {
      throw new Error("INVALID_PAYMENT_SPEND");
    }
    const timestamp = now();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare(`
          INSERT INTO payment_spends (id, result_id, amount_base_units, note, created_at)
          VALUES (?, ?, ?, ?, ?)
        `)
        .run(randomUUID(), resultId, amount.toString(), note, timestamp);
      this.addEvent(
        resultId,
        null,
        "verification_spend_recorded",
        { amount_base_units: amount.toString(), note },
        timestamp,
      );
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    return this.getPayment(resultId);
  }

  recordPaymentRefund(resultId, txHash, amountBaseUnits) {
    const payment = this.getPayment(resultId);
    if (!payment) return null;
    if (payment.refund_tx_hash) throw new Error("PAYMENT_ALREADY_REFUNDED");
    const amount = BigInt(amountBaseUnits);
    if (amount !== BigInt(payment.refundable_base_units)) {
      throw new Error("INVALID_REFUND_AMOUNT");
    }
    const timestamp = now();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare(`
          UPDATE payments
          SET refund_tx_hash = ?, refunded_base_units = ?, refunded_at = ?
          WHERE result_id = ?
        `)
        .run(txHash.toLowerCase(), amount.toString(), timestamp, resultId);
      this.addEvent(
        resultId,
        null,
        "submission_balance_refunded",
        { tx_hash: txHash.toLowerCase(), amount_base_units: amount.toString() },
        timestamp,
      );
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    return this.getPayment(resultId);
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

function publicPayment(payment) {
  const paid = BigInt(payment.amount_base_units);
  const spent = BigInt(payment.spent_base_units);
  const refunded = BigInt(payment.refunded_base_units ?? 0);
  const refundable = paid - spent - refunded;
  return {
    network: "Base mainnet",
    chain_id: payment.chain_id,
    token: "USDC",
    token_address: payment.token_address,
    tx_hash: payment.tx_hash,
    payer_address: payment.payer_address,
    refund_address: payment.refund_address,
    recipient_address: payment.recipient_address,
    payer_signature: payment.payer_signature,
    refund_signature: payment.refund_signature,
    paid_base_units: paid.toString(),
    paid_usdc: formatUsdc(paid),
    verification_spent_base_units: spent.toString(),
    verification_spent_usdc: formatUsdc(spent),
    refunded_base_units: refunded.toString(),
    refunded_usdc: formatUsdc(refunded),
    refundable_base_units: refundable.toString(),
    refundable_usdc: formatUsdc(refundable),
    refund_tx_hash: payment.refund_tx_hash,
    paid_at: payment.paid_at,
    refunded_at: payment.refunded_at,
  };
}
