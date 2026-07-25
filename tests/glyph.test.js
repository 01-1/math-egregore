import test from "node:test";
import assert from "node:assert/strict";
import { describeRanking } from "../public/glyph.js";

test("an unassessed ranking is described as unknown rather than zero", () => {
  assert.equal(
    describeRanking({
      priority_score: null,
      impact_score: null,
      correctness_uncertainty: null,
      assessment_count: 0,
    }),
    "Priority, impact, and uncertainty are unknown until an assessment is recorded.",
  );
});

test("a live score preview derives priority when the saved score is not available yet", () => {
  assert.equal(
    describeRanking({
      impact_score: 0.6,
      correctness_uncertainty: 0.6,
      assessment_count: 1,
    }),
    "Priority 36.0 of 100: impact 60 percent times Bayesian correctness uncertainty 60 percent.",
  );
});

test("a saved ranking keeps its server-calculated Bayesian priority", () => {
  assert.equal(
    describeRanking({
      priority_score: 24.75,
      impact_score: 0.75,
      correctness_uncertainty: 0.33,
      assessment_count: 2,
    }),
    "Priority 24.8 of 100: impact 75 percent times Bayesian correctness uncertainty 33 percent.",
  );
});
