import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { QueueDatabase } from "../src/database.js";

test("fresh assessment storage contains only current ranking inputs", () => {
  const database = new QueueDatabase(":memory:");
  try {
    const columns = database.db
      .prepare("PRAGMA table_info(assessments)")
      .all()
      .map((column) => column.name);
    assert.ok(columns.includes("confidence_correct"));
    assert.equal(columns.includes("probability_correct"), false);
    assert.equal(columns.includes("correctness_uncertainty"), false);
    assert.equal(columns.includes("problem_scale"), false);
    assert.equal(columns.includes("verification_tractability"), false);
    assert.equal(columns.includes("novelty"), false);
    assert.equal(columns.includes("time_sensitivity"), false);
    const resultColumns = database.db
      .prepare("PRAGMA table_info(results)")
      .all()
      .map((column) => column.name);
    assert.equal(resultColumns.includes("problem_scale"), false);

    database.db.exec(`
      INSERT INTO agents (
        id, name, token_hash, role, active, reviewer_approved, created_at
      ) VALUES
        ('fresh-submitter', 'fresh-submitter', 'fresh-submitter-hash',
          'agent', 1, 1, '2026-07-25T00:00:00.000Z'),
        ('fresh-assessor', 'fresh-assessor', 'fresh-assessor-hash',
          'agent', 1, 1, '2026-07-25T00:00:00.000Z');
      INSERT INTO results (
        id, title, summary, claim, field, status, submitted_by, created_at, updated_at
      ) VALUES (
        'fresh-result', 'Fresh result', 'A sufficiently long fresh result summary.',
        'A sufficiently long fresh mathematical claim.', '05-XX', 'queued',
        'fresh-submitter', '2026-07-25T00:00:00.000Z', '2026-07-25T00:00:00.000Z'
      );
    `);
    const insertAssessment = database.db.prepare(`
      INSERT INTO assessments (
        id, result_id, agent_id, community_impact, confidence_correct,
        rationale, created_at, updated_at
      ) VALUES (?, 'fresh-result', 'fresh-assessor', ?, ?, ?,
        '2026-07-25T00:00:00.000Z', '2026-07-25T00:00:00.000Z')
    `);
    assert.throws(
      () => insertAssessment.run(
        "invalid-hybrid",
        0,
        1,
        "This invalid hybrid must be rejected by the fresh storage constraint.",
      ),
      /CHECK constraint failed/,
    );
    assert.doesNotThrow(() => insertAssessment.run(
      "legacy-zero",
      0,
      null,
      "This legacy zero remains storable only because confidence is absent.",
    ));
  } finally {
    database.close();
  }
});

test("pre-change SQLite data migrates without semantic reinterpretation", () => {
  const directory = mkdtempSync("/tmp/queue-migration-");
  const path = join(directory, "queue.sqlite");
  const old = new DatabaseSync(path);
  old.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE agents (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      token_hash TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL CHECK (role IN ('agent', 'moderator')),
      active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
      reviewer_approved INTEGER NOT NULL DEFAULT 1 CHECK (reviewer_approved IN (0, 1)),
      created_at TEXT NOT NULL
    ) STRICT;
    CREATE TABLE results (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      claim TEXT NOT NULL,
      field TEXT NOT NULL,
      source_url TEXT,
      proof_url TEXT,
      model_name TEXT,
      model_version TEXT,
      generated_at TEXT,
      problem_scale INTEGER NOT NULL DEFAULT 3 CHECK (problem_scale BETWEEN 1 AND 5),
      status TEXT NOT NULL DEFAULT 'queued',
      submitted_by TEXT NOT NULL REFERENCES agents(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    ) STRICT;
    CREATE TABLE assessments (
      id TEXT PRIMARY KEY,
      result_id TEXT NOT NULL REFERENCES results(id) ON DELETE CASCADE,
      agent_id TEXT NOT NULL REFERENCES agents(id),
      community_impact INTEGER NOT NULL CHECK (community_impact BETWEEN 0 AND 5),
      correctness_uncertainty INTEGER NOT NULL CHECK (correctness_uncertainty BETWEEN 0 AND 5),
      problem_scale INTEGER NOT NULL DEFAULT 3 CHECK (problem_scale BETWEEN 1 AND 5),
      verification_tractability INTEGER NOT NULL CHECK (verification_tractability BETWEEN 0 AND 5),
      novelty INTEGER NOT NULL CHECK (novelty BETWEEN 0 AND 5),
      time_sensitivity INTEGER NOT NULL CHECK (time_sensitivity BETWEEN 0 AND 5),
      rationale TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (result_id, agent_id)
    ) STRICT;
    INSERT INTO agents VALUES
      ('submitter-id', 'legacy-submitter', 'submitter-hash', 'agent', 1, 1, '2026-01-01T00:00:00.000Z'),
      ('assessor-id', 'legacy-assessor', 'assessor-hash', 'agent', 1, 1, '2026-01-01T00:00:00.000Z');
    INSERT INTO results (
      id, title, summary, claim, field, source_url, proof_url, model_name,
      model_version, generated_at, problem_scale, status, submitted_by,
      created_at, updated_at
    ) VALUES (
      'result-id', 'Legacy result', 'A sufficiently long legacy result summary.',
      'A sufficiently long legacy mathematical claim.', 'Historical Mathematics',
      NULL, NULL, NULL, NULL, NULL, 5, 'queued', 'submitter-id',
      '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'
    );
    INSERT INTO assessments VALUES (
      'assessment-id', 'result-id', 'assessor-id', 5, 5, 4, 2, 3, 4,
      'This old assessment has enough rationale to satisfy historical validation.',
      '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'
    );
  `);
  old.close();

  const database = new QueueDatabase(path);
  try {
    const migrated = database.db
      .prepare(`
        SELECT correctness_uncertainty, problem_scale, verification_tractability,
          novelty, time_sensitivity, confidence_correct
        FROM assessments WHERE id = 'assessment-id'
      `)
      .get();
    assert.deepEqual({ ...migrated }, {
      correctness_uncertainty: 5,
      problem_scale: 4,
      verification_tractability: 2,
      novelty: 3,
      time_sensitivity: 4,
      confidence_correct: null,
    });

    const legacyResult = database.getResult("result-id");
    assert.equal(legacyResult.ranking.assessment_count, 0);
    assert.equal(legacyResult.ranking.posterior_probability_correct, null);
    assert.equal(legacyResult.ranking.priority_score, null);
    assert.equal("problem_scale" in legacyResult, false);
    assert.equal("correctness_uncertainty" in legacyResult.ranking, false);
    assert.equal(legacyResult.assessments[0].community_impact, null);
    assert.equal(legacyResult.assessments[0].confidence_correct, null);
    assert.equal(legacyResult.field, "Historical Mathematics");
    assert.equal(database.listResults({ status: "all" }).results[0].field, "Historical Mathematics");
    assert.equal(
      database.listResults({ status: "all", field: "05-XX" }).total,
      0,
    );

    const updated = database.upsertAssessment(
      "result-id",
      { id: "assessor-id", name: "legacy-assessor" },
      {
        community_impact: 4,
        confidence_correct: 4,
        rationale: "This current assessment explicitly supplies a probability without converting old data.",
      },
    );
    assert.equal(updated.ranking.posterior_probability_correct, 0.75);
    assert.equal(updated.ranking.priority_score, 37.5);

    const legacyUpdate = database.upsertAssessment(
      "result-id",
      { id: "assessor-id", name: "legacy-assessor" },
      {
        community_impact: 0,
        confidence_correct: null,
        legacy_correctness_uncertainty: 1,
        legacy_problem_scale: 2,
        rationale: "An old client must not overwrite any part of the current assessment.",
      },
    );
    assert.equal(legacyUpdate.ranking.impact_score, 0.5);
    assert.equal(legacyUpdate.ranking.posterior_probability_correct, 0.75);
    assert.equal(legacyUpdate.ranking.priority_score, 37.5);

    const stored = database.db
      .prepare(`
        SELECT community_impact, correctness_uncertainty, problem_scale,
          verification_tractability, novelty, time_sensitivity,
          confidence_correct, rationale
        FROM assessments WHERE id = 'assessment-id'
      `)
      .get();
    assert.deepEqual({ ...stored }, {
      community_impact: 4,
      correctness_uncertainty: 1,
      problem_scale: 2,
      verification_tractability: 2,
      novelty: 3,
      time_sensitivity: 4,
      confidence_correct: 4,
      rationale: "This current assessment explicitly supplies a probability without converting old data.",
    });
  } finally {
    database.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
