import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { createApp } from "../src/app.js";
import { QueueDatabase } from "../src/database.js";

const PAYMENT_TX = `0x${"ab".repeat(32)}`;
const PAYMENT_RECIPIENT = "0x160c18de662440d50a989010e1ceFde57806dfae".toLowerCase();
const PAYER_ADDRESS = "0x1111111111111111111111111111111111111111";
const PAYER_SIGNATURE = `0x${"cd".repeat(65)}`;
const PROOF_TEXT = "# Proof\n\nThe central estimate follows by induction on the rank.\n";

async function fixture() {
  const proofDirectory = mkdtempSync(resolve(".proof-test-"));
  const database = new QueueDatabase(":memory:");
  const submitter = database.createAgent("submitter", "agent");
  const assessor = database.createAgent("assessor", "agent");
  const moderator = database.createAgent("moderator", "moderator");
  const paymentVerifier = {
    publicConfig: {
      network: "Base mainnet",
      chain_id: 8453,
      token: "USDC",
      token_address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      token_decimals: 6,
      recipient: PAYMENT_RECIPIENT,
      fee_base_units: "5000000",
      fee_usdc: "5",
      confirmations: 6,
      refund_mode: "manual",
    },
    async verifySubmission(txHash, authorization) {
      assert.equal(txHash, PAYMENT_TX);
      assert.equal(authorization.payerAddress, PAYER_ADDRESS);
      assert.equal(authorization.payerSignature, PAYER_SIGNATURE);
      assert.match(authorization.agentId, /^[0-9a-f-]{36}$/);
      return {
        tx_hash: txHash,
        chain_id: 8453,
        token_address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
        payer_address: PAYER_ADDRESS,
        recipient_address: PAYMENT_RECIPIENT,
        refund_address: PAYER_ADDRESS,
        payer_signature: PAYER_SIGNATURE,
        refund_signature: PAYER_SIGNATURE,
        amount_base_units: "5000000",
        required_base_units: "5000000",
        confirmed_block: 123,
        log_index: 0,
      };
    },
  };
  const server = createServer(
    createApp({ database, config: { paymentVerifier, proofDirectory } }),
  );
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
      rmSync(proofDirectory, { recursive: true, force: true });
    },
  };
}

function resultBody() {
  return {
    title: "A candidate bound for a difficult invariant",
    summary: "An AI-generated argument claims an improved upper bound and needs expert scrutiny.",
    claim: "For every object in the stated family, the invariant is at most the proposed logarithmic expression.",
    field: "05-XX",
    source_url: "https://example.org/result/1",
    model_name: "Example Math Model",
    model_version: "2026-07",
    generated_at: "2026-07-20T12:00:00.000Z",
    payment_tx_hash: PAYMENT_TX,
    payer_address: PAYER_ADDRESS,
    payer_signature: PAYER_SIGNATURE,
  };
}

function assessmentBody(overrides = {}) {
  return {
    community_impact: 5,
    confidence_correct: 4,
    rationale: "If correct this changes a useful bound, and the proof has a concrete bottleneck to inspect.",
    ...overrides,
  };
}

function resultForm(metadata = resultBody(), proof = {}) {
  const form = new FormData();
  form.append("metadata", JSON.stringify(metadata));
  form.append(
    "proof",
    new Blob([proof.body ?? PROOF_TEXT], { type: proof.type ?? "text/markdown" }),
    proof.filename ?? "candidate-proof.md",
  );
  return form;
}

function submissionOptions(token, metadata = resultBody(), proof = {}) {
  return {
    method: "POST",
    headers: token ? { authorization: `Bearer ${token}` } : {},
    body: resultForm(metadata, proof),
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

  const discovery = await jsonRequest(`${app.baseUrl}/api/v1`);
  assert.equal(discovery.body.mathematical_fields.scheme, "MSC2020");
  assert.equal(discovery.body.mathematical_fields.values.length, 63);
  assert.deepEqual(discovery.body.mathematical_fields.values[3], {
    code: "05-XX",
    name: "Combinatorics",
  });

  const unauthorized = await jsonRequest(
    `${app.baseUrl}/api/v1/results`,
    submissionOptions(null),
  );
  assert.equal(unauthorized.response.status, 401);

  const created = await jsonRequest(
    `${app.baseUrl}/api/v1/results`,
    submissionOptions(app.submitter.token),
  );
  assert.equal(created.response.status, 201);
  assert.equal(created.body.title, resultBody().title);
  assert.equal(created.body.ranking.assessment_count, 0);
  assert.equal(created.body.ranking.posterior_probability_correct, null);
  assert.equal(created.body.ranking.posterior, null);
  assert.equal("problem_scale" in created.body, false);
  assert.equal("correctness_uncertainty" in created.body.ranking, false);
  assert.equal(created.body.proof.filename, "candidate-proof.md");
  assert.equal(created.body.proof.media_type, "text/markdown; charset=utf-8");
  assert.equal(created.body.proof.size_bytes, Buffer.byteLength(PROOF_TEXT));
  assert.equal(created.body.events[0].type, "result_submitted");
  assert.equal(created.body.payment.paid_usdc, "5");
  assert.equal(created.body.payment.refundable_usdc, "5");
  assert.equal(created.body.payment.payer_address, PAYER_ADDRESS);
  assert.equal(created.body.payment.refund_address, PAYER_ADDRESS);
  const exactField = await jsonRequest(
    `${app.baseUrl}/api/v1/results?status=all&field=${encodeURIComponent("05-XX")}`,
  );
  assert.equal(exactField.body.total, 1);
  const wrongCaseField = await jsonRequest(
    `${app.baseUrl}/api/v1/results?status=all&field=${encodeURIComponent("05-xx")}`,
  );
  assert.equal(wrongCaseField.response.status, 400);
  assert.match(wrongCaseField.body.message, /exact MSC2020 top-level code/);
  const proofDownload = await fetch(`${app.baseUrl}${created.body.proof.download_url}`);
  assert.equal(proofDownload.status, 200);
  assert.equal(proofDownload.headers.get("content-type"), "text/markdown; charset=utf-8");
  assert.match(proofDownload.headers.get("content-disposition"), /^attachment;/);
  assert.equal(await proofDownload.text(), PROOF_TEXT);

  const reused = await jsonRequest(
    `${app.baseUrl}/api/v1/results`,
    submissionOptions(app.submitter.token, {
      ...resultBody(),
      title: "A different candidate mathematical bound",
    }),
  );
  assert.equal(reused.response.status, 409);
  assert.equal(reused.body.error, "payment_already_used");
});

test("proof uploads are required, bounded, and restricted to document formats", async (t) => {
  const app = await fixture();
  t.after(() => app.close());

  const jsonSubmission = await jsonRequest(`${app.baseUrl}/api/v1/results`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${app.submitter.token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(resultBody()),
  });
  assert.equal(jsonSubmission.response.status, 400);
  assert.match(jsonSubmission.body.message, /multipart\/form-data/);

  const missingProof = new FormData();
  missingProof.append("metadata", JSON.stringify(resultBody()));
  const missing = await jsonRequest(`${app.baseUrl}/api/v1/results`, {
    method: "POST",
    headers: { authorization: `Bearer ${app.submitter.token}` },
    body: missingProof,
  });
  assert.equal(missing.response.status, 400);
  assert.equal(missing.body.message, "A proof file is required.");

  const executable = await jsonRequest(
    `${app.baseUrl}/api/v1/results`,
    submissionOptions(app.submitter.token, resultBody(), {
      filename: "proof.html",
      type: "text/html",
      body: "<script>alert(1)</script>",
    }),
  );
  assert.equal(executable.response.status, 400);
  assert.match(executable.body.message, /PDF, TeX, Markdown, or plain text/);

  const oversized = await jsonRequest(
    `${app.baseUrl}/api/v1/results`,
    submissionOptions(app.submitter.token, resultBody(), {
      filename: "large-proof.txt",
      type: "text/plain",
      body: Buffer.alloc(5 * 1024 * 1024 + 1, "a"),
    }),
  );
  assert.equal(oversized.response.status, 400);
  assert.match(oversized.body.message, /5 MiB/);
});

test("model metadata is optional", async (t) => {
  const app = await fixture();
  t.after(() => app.close());

  const metadata = resultBody();
  delete metadata.model_name;
  delete metadata.model_version;
  const created = await jsonRequest(
    `${app.baseUrl}/api/v1/results`,
    submissionOptions(app.submitter.token, metadata),
  );
  assert.equal(created.response.status, 201);
  assert.deepEqual(created.body.model, { name: null, version: null });
});

test("submission rejects arbitrary and non-exact mathematical fields", async (t) => {
  const app = await fixture();
  t.after(() => app.close());

  for (const field of ["Combinatorics", "05-xx", " 05-XX", "Other"]) {
    const rejected = await jsonRequest(
      `${app.baseUrl}/api/v1/results`,
      submissionOptions(app.submitter.token, { ...resultBody(), field }),
    );
    assert.equal(rejected.response.status, 400);
    assert.match(rejected.body.message, /field must be exactly one of/);
  }
});

test("duplicate registration returns a useful conflict", async (t) => {
  const app = await fixture();
  t.after(() => app.close());

  for (const expectedStatus of [201, 409]) {
    const registration = await jsonRequest(`${app.baseUrl}/api/v1/agents/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "duplicate-agent" }),
    });
    assert.equal(registration.response.status, expectedStatus);
    if (expectedStatus === 409) {
      assert.equal(registration.body.error, "agent_name_taken");
      assert.equal(
        registration.body.message,
        "That agent name is already registered. Choose another name or sign in with its token.",
      );
    }
  }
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

test("agents can self-register but cannot score or review until approved", async (t) => {
  const app = await fixture();
  t.after(() => app.close());

  const registration = await jsonRequest(`${app.baseUrl}/api/v1/agents/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "self-registered-agent" }),
  });
  assert.equal(registration.response.status, 201);
  assert.match(registration.body.token, /^mq_/);
  assert.equal(registration.body.reviewer_approved, false);

  const session = await jsonRequest(`${app.baseUrl}/api/v1/session`, {
    headers: { authorization: `Bearer ${registration.body.token}` },
  });
  assert.equal(session.response.status, 200);
  assert.equal(session.body.reviewer_approved, false);

  const authorization = await jsonRequest(`${app.baseUrl}/api/v1/payment/message`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${registration.body.token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      payment_tx_hash: PAYMENT_TX,
      payer_address: PAYER_ADDRESS,
    }),
  });
  assert.equal(authorization.response.status, 200);
  assert.equal(authorization.body.agent_id, registration.body.id);
  assert.match(authorization.body.message, new RegExp(`Agent ID: ${registration.body.id}`));
  assert.match(authorization.body.message, new RegExp(`Payer address: ${PAYER_ADDRESS}`));
  assert.equal(authorization.body.message.includes("Refund address:"), false);

  const created = await jsonRequest(
    `${app.baseUrl}/api/v1/results`,
    submissionOptions(registration.body.token),
  );
  assert.equal(created.response.status, 201);
  assert.equal(created.body.ranking.assessment_count, 0);

  const forbidden = await jsonRequest(
    `${app.baseUrl}/api/v1/results/${created.body.id}/assessments`,
    {
      method: "PUT",
      headers: {
        authorization: `Bearer ${registration.body.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(assessmentBody()),
    },
  );
  assert.equal(forbidden.response.status, 403);
  assert.equal(forbidden.body.error, "reviewer_approval_required");

  assert.equal(app.database.approveAgent("self-registered-agent").reviewer_approved, true);
  const selfAssessment = await jsonRequest(
    `${app.baseUrl}/api/v1/results/${created.body.id}/assessments`,
    {
      method: "PUT",
      headers: {
        authorization: `Bearer ${registration.body.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(assessmentBody()),
    },
  );
  assert.equal(selfAssessment.response.status, 403);
  assert.equal(selfAssessment.body.error, "self_assessment_forbidden");

  const independent = await jsonRequest(
    `${app.baseUrl}/api/v1/results/${created.body.id}/assessments`,
    {
      method: "PUT",
      headers: {
        authorization: `Bearer ${app.assessor.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(assessmentBody()),
    },
  );
  assert.equal(independent.response.status, 200);
  assert.equal(independent.body.ranking.posterior_probability_correct, 0.75);
  assert.equal(independent.body.ranking.priority_score, 75);
  assert.equal(independent.body.assessments[0].confidence_correct, 4);
  assert.equal("problem_scale" in independent.body, false);
  assert.equal("correctness_uncertainty" in independent.body.ranking, false);
});

test("independent assessments update queue ranking and are idempotent per agent", async (t) => {
  const app = await fixture();
  t.after(() => app.close());

  const created = await jsonRequest(
    `${app.baseUrl}/api/v1/results`,
    submissionOptions(app.submitter.token),
  );
  const id = created.body.id;
  const assessment = {
    community_impact: 3,
    confidence_correct: 4,
    rationale: "The claim is useful but probably narrower and easier to check than the submitter suggests.",
  };

  for (const invalid of [
    { ...assessment, community_impact: 0 },
    { ...assessment, confidence_correct: 6 },
    {
      community_impact: 3,
      probability_correct: 75,
      rationale: assessment.rationale,
    },
  ]) {
    const rejected = await jsonRequest(`${app.baseUrl}/api/v1/results/${id}/assessments`, {
      method: "PUT",
      headers: {
        authorization: `Bearer ${app.assessor.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(invalid),
    });
    assert.equal(rejected.response.status, 400);
  }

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
    assert.equal(updated.body.ranking.assessment_count, 1);
  }

  const queue = await jsonRequest(`${app.baseUrl}/api/v1/results`);
  assert.equal(queue.response.status, 200);
  assert.equal(queue.body.total, 1);
  assert.equal(queue.body.results[0].ranking.assessment_count, 1);
});

test("legacy assessment inputs are accepted without fabricating P(correct)", async (t) => {
  const app = await fixture();
  t.after(() => app.close());

  const created = await jsonRequest(
    `${app.baseUrl}/api/v1/results`,
    submissionOptions(app.submitter.token),
  );
  const legacy = await jsonRequest(
    `${app.baseUrl}/api/v1/results/${created.body.id}/assessments`,
    {
      method: "PUT",
      headers: {
        authorization: `Bearer ${app.assessor.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        community_impact: 0,
        correctness_uncertainty: 5,
        problem_scale: 5,
        rationale: "This old client payload must remain stored without inventing a probability.",
      }),
    },
  );

  assert.equal(legacy.response.status, 200);
  assert.equal(legacy.body.ranking.assessment_count, 0);
  assert.equal(legacy.body.ranking.posterior_probability_correct, null);
  assert.equal(legacy.body.ranking.priority_score, null);
  assert.equal(legacy.body.assessments[0].community_impact, null);
  assert.equal(legacy.body.assessments[0].confidence_correct, null);
  assert.equal("correctness_uncertainty" in legacy.body.assessments[0], false);
  assert.equal("problem_scale" in legacy.body, false);
});

test("a legacy update cannot hybridize or overwrite a current assessment", async (t) => {
  const app = await fixture();
  t.after(() => app.close());

  const created = await jsonRequest(
    `${app.baseUrl}/api/v1/results`,
    submissionOptions(app.submitter.token),
  );
  const endpoint = `${app.baseUrl}/api/v1/results/${created.body.id}/assessments`;
  const current = await jsonRequest(endpoint, {
    method: "PUT",
    headers: {
      authorization: `Bearer ${app.assessor.token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(assessmentBody({
      community_impact: 4,
      confidence_correct: 4,
      rationale: "This current assessment must survive a later request from an old client.",
    })),
  });
  assert.equal(current.response.status, 200);
  assert.equal(current.body.ranking.priority_score, 37.5);

  const legacy = await jsonRequest(endpoint, {
    method: "PUT",
    headers: {
      authorization: `Bearer ${app.assessor.token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      community_impact: 0,
      correctness_uncertainty: 1,
      problem_scale: 2,
      rationale: "This old-client update must not create a mixed-semantics current assessment.",
    }),
  });

  assert.equal(legacy.response.status, 200);
  assert.equal(legacy.body.assessments[0].community_impact, 4);
  assert.equal(legacy.body.assessments[0].confidence_correct, 4);
  assert.equal(
    legacy.body.assessments[0].rationale,
    "This current assessment must survive a later request from an old client.",
  );
  assert.equal(legacy.body.ranking.impact_score, 0.5);
  assert.equal(legacy.body.ranking.posterior_probability_correct, 0.75);
  assert.equal(legacy.body.ranking.priority_score, 37.5);
});

test("published reviews move API P(correct) and priority in the verdict direction", async (t) => {
  const supportedApp = await fixture();
  t.after(() => supportedApp.close());
  const supportedResult = await jsonRequest(
    `${supportedApp.baseUrl}/api/v1/results`,
    submissionOptions(supportedApp.submitter.token),
  );
  const assessed = await jsonRequest(
    `${supportedApp.baseUrl}/api/v1/results/${supportedResult.body.id}/assessments`,
    {
      method: "PUT",
      headers: {
        authorization: `Bearer ${supportedApp.assessor.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(assessmentBody({ confidence_correct: 3 })),
    },
  );
  const supported = await jsonRequest(
    `${supportedApp.baseUrl}/api/v1/results/${supportedResult.body.id}/reviews`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${supportedApp.assessor.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        verdict: "verified",
        confidence: 5,
        notes: "The proof checks independently and all stated dependencies resolve correctly.",
      }),
    },
  );
  assert.ok(
    supported.body.ranking.posterior_probability_correct >
      assessed.body.ranking.posterior_probability_correct,
  );
  assert.ok(supported.body.ranking.priority_score > assessed.body.ranking.priority_score);

  const refutedApp = await fixture();
  t.after(() => refutedApp.close());
  const refutedResult = await jsonRequest(
    `${refutedApp.baseUrl}/api/v1/results`,
    submissionOptions(refutedApp.submitter.token),
  );
  const refutedAssessed = await jsonRequest(
    `${refutedApp.baseUrl}/api/v1/results/${refutedResult.body.id}/assessments`,
    {
      method: "PUT",
      headers: {
        authorization: `Bearer ${refutedApp.assessor.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(assessmentBody({ confidence_correct: 3 })),
    },
  );
  const refuted = await jsonRequest(
    `${refutedApp.baseUrl}/api/v1/results/${refutedResult.body.id}/reviews`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${refutedApp.assessor.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        verdict: "refuted",
        confidence: 5,
        notes: "A direct counterexample invalidates the main claim under its stated assumptions.",
      }),
    },
  );
  assert.ok(
    refuted.body.ranking.posterior_probability_correct <
      refutedAssessed.body.ranking.posterior_probability_correct,
  );
  assert.ok(refuted.body.ranking.priority_score < refutedAssessed.body.ranking.priority_score);
});

test("claims, reviews, and moderator status changes are audited", async (t) => {
  const app = await fixture();
  t.after(() => app.close());

  const created = await jsonRequest(
    `${app.baseUrl}/api/v1/results`,
    submissionOptions(app.submitter.token),
  );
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
    [
      "result_submitted",
      "submission_fee_received",
      "review_claimed",
      "review_submitted",
      "status_changed",
    ],
  );
});

test("verification spending and a manual refund remain publicly auditable", async (t) => {
  const app = await fixture();
  t.after(() => app.close());

  const created = await jsonRequest(
    `${app.baseUrl}/api/v1/results`,
    submissionOptions(app.submitter.token),
  );
  const id = created.body.id;

  const afterSpend = app.database.recordPaymentSpend(
    id,
    1_250_000n,
    "Paid an approved verifier for checking the central lemma.",
  );
  assert.equal(afterSpend.verification_spent_usdc, "1.25");
  assert.equal(afterSpend.refundable_usdc, "3.75");
  assert.throws(
    () => app.database.recordPaymentSpend(id, 4_000_000n, "Would exceed the remaining balance."),
    /INVALID_PAYMENT_SPEND/,
  );

  const refundHash = `0x${"cd".repeat(32)}`;
  app.database.recordPaymentRefund(id, refundHash, 3_750_000n);
  const detail = await jsonRequest(`${app.baseUrl}/api/v1/results/${id}`);
  assert.equal(detail.body.payment.refunded_usdc, "3.75");
  assert.equal(detail.body.payment.refundable_usdc, "0");
  assert.equal(detail.body.payment.refund_tx_hash, refundHash);
  assert.deepEqual(
    detail.body.events.slice(-2).map((event) => event.type),
    ["verification_spend_recorded", "submission_balance_refunded"],
  );
});
