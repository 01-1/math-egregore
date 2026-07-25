import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { createApp } from "../src/app.js";
import { QueueDatabase } from "../src/database.js";

async function fixture() {
  const database = new QueueDatabase(":memory:");
  const submitter = database.createAgent("submitter", "agent");
  const assessor = database.createAgent("assessor", "agent");
  const moderator = database.createAgent("moderator", "moderator");
  const server = createServer(createApp({ database }));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  return {
    database,
    submitter,
    assessor,
    moderator,
    baseUrl: `http://127.0.0.1:${port}`,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      database.close();
    },
  };
}

function resultBody() {
  return {
    title: "A candidate bound for a difficult invariant",
    summary: "An AI-generated argument claims an improved upper bound and needs expert scrutiny.",
    claim: "For every object in the stated family, the invariant is at most the proposed logarithmic expression.",
    field: "Combinatorics",
    source_url: "https://example.org/result/1",
    proof_url: "https://example.org/result/1/proof",
    model_name: "Example Math Model",
    model_version: "2026-07",
    generated_at: "2026-07-20T12:00:00.000Z",
    initial_assessment: {
      community_impact: 5,
      correctness_uncertainty: 4,
      verification_tractability: 3,
      novelty: 4,
      time_sensitivity: 2,
      rationale: "If correct this changes a useful bound, and the proof has a concrete bottleneck to inspect.",
    },
  };
}

async function jsonRequest(url, options = {}) {
  const response = await fetch(url, options);
  const text = await response.text();
  return { response, body: text ? JSON.parse(text) : null };
}

test("submission requires authentication and validates input", async (t) => {
  const app = await fixture();
  t.after(() => app.close());

  const head = await fetch(`${app.baseUrl}/api/v1/results`, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");

  const unauthorized = await jsonRequest(`${app.baseUrl}/api/v1/results`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(resultBody()),
  });
  assert.equal(unauthorized.response.status, 401);

  const created = await jsonRequest(`${app.baseUrl}/api/v1/results`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${app.submitter.token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(resultBody()),
  });
  assert.equal(created.response.status, 201);
  assert.equal(created.body.title, resultBody().title);
  assert.equal(created.body.ranking.assessment_count, 1);
  assert.equal(created.body.events[0].type, "result_submitted");
});

test("only operator-approved active agents can authenticate", async (t) => {
  const app = await fixture();
  t.after(() => app.close());

  const unknown = await fetch(`${app.baseUrl}/api/v1/session`, {
    headers: { authorization: "Bearer mq_this-token-was-never-approved" },
  });
  assert.equal(unknown.status, 401);

  assert.equal(app.database.setAgentActive("assessor", false).active, false);
  const revoked = await fetch(`${app.baseUrl}/api/v1/session`, {
    headers: { authorization: `Bearer ${app.assessor.token}` },
  });
  assert.equal(revoked.status, 401);

  assert.equal(app.database.setAgentActive("assessor", true).active, true);
  const restored = await fetch(`${app.baseUrl}/api/v1/session`, {
    headers: { authorization: `Bearer ${app.assessor.token}` },
  });
  assert.equal(restored.status, 200);

  const rotated = app.database.rotateAgentToken("assessor");
  assert.ok(rotated.token.startsWith("mq_"));
  assert.equal(app.database.authenticate(app.assessor.token), null);
  assert.equal(app.database.authenticate(rotated.token).name, "assessor");
});

test("independent assessments update queue ranking and are idempotent per agent", async (t) => {
  const app = await fixture();
  t.after(() => app.close());

  const created = await jsonRequest(`${app.baseUrl}/api/v1/results`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${app.submitter.token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(resultBody()),
  });
  const id = created.body.id;
  const assessment = {
    community_impact: 3,
    correctness_uncertainty: 2,
    verification_tractability: 5,
    novelty: 2,
    time_sensitivity: 1,
    rationale: "The claim is useful but probably narrower and easier to check than the submitter suggests.",
  };

  for (const communityImpact of [3, 4]) {
    assessment.community_impact = communityImpact;
    const updated = await jsonRequest(`${app.baseUrl}/api/v1/results/${id}/assessments`, {
      method: "PUT",
      headers: {
        authorization: `Bearer ${app.assessor.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(assessment),
    });
    assert.equal(updated.response.status, 200);
    assert.equal(updated.body.ranking.assessment_count, 2);
  }

  const queue = await jsonRequest(`${app.baseUrl}/api/v1/results`);
  assert.equal(queue.response.status, 200);
  assert.equal(queue.body.total, 1);
  assert.equal(queue.body.results[0].ranking.assessment_count, 2);
});

test("claims, reviews, and moderator status changes are audited", async (t) => {
  const app = await fixture();
  t.after(() => app.close());

  const created = await jsonRequest(`${app.baseUrl}/api/v1/results`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${app.submitter.token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(resultBody()),
  });
  const id = created.body.id;

  const claim = await jsonRequest(`${app.baseUrl}/api/v1/results/${id}/claims`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${app.assessor.token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ hours: 12, note: "Checking the central lemma." }),
  });
  assert.equal(claim.response.status, 201);

  const review = await jsonRequest(`${app.baseUrl}/api/v1/results/${id}/reviews`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${app.assessor.token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      verdict: "refuted",
      confidence: 5,
      notes: "The central lemma fails on the documented finite counterexample.",
      evidence_url: "https://example.org/counterexample",
    }),
  });
  assert.equal(review.response.status, 201);
  assert.equal(review.body.active_claims.length, 0);

  const forbidden = await jsonRequest(`${app.baseUrl}/api/v1/results/${id}`, {
    method: "PATCH",
    headers: {
      authorization: `Bearer ${app.assessor.token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ status: "refuted" }),
  });
  assert.equal(forbidden.response.status, 403);

  const moderated = await jsonRequest(`${app.baseUrl}/api/v1/results/${id}`, {
    method: "PATCH",
    headers: {
      authorization: `Bearer ${app.moderator.token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ status: "refuted" }),
  });
  assert.equal(moderated.response.status, 200);
  assert.equal(moderated.body.status, "refuted");
  assert.deepEqual(
    moderated.body.events.map((event) => event.type),
    ["result_submitted", "review_claimed", "review_submitted", "status_changed"],
  );
});
