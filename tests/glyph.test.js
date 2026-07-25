import test from "node:test";
import assert from "node:assert/strict";
import { describeRanking } from "../public/glyph.js";

test("an unassessed ranking is described as unknown rather than zero", () => {
  assert.equal(
    describeRanking({
      priority_score: null,
      impact_score: null,
      posterior_probability_correct: null,
      assessment_count: 0,
    }),
    "Priority, impact, and Bayesian P(correct) are unknown until an assessment is recorded.",
  );
});

test("a live score preview derives priority when the saved score is not available yet", () => {
  assert.equal(
    describeRanking({
      impact_score: 0.6,
      posterior_probability_correct: 0.6,
      assessment_count: 1,
    }),
    "Priority 36.0 of 100: impact 60.00 percent times Bayesian P(correct) 60.0 percent.",
  );
});

test("a saved ranking keeps its server-calculated Bayesian priority", () => {
  assert.equal(
    describeRanking({
      priority_score: 24.75,
      impact_score: 0.75,
      posterior_probability_correct: 0.33,
      assessment_count: 2,
    }),
    "Priority 24.8 of 100: impact 75.00 percent times Bayesian P(correct) 33.0 percent.",
  );
});

test("logarithmic low-impact priorities remain distinguishable from zero", () => {
  assert.equal(
    describeRanking({
      priority_score: 0.005,
      impact_score: 0.0001,
      posterior_probability_correct: 0.5,
      assessment_count: 1,
    }),
    "Priority 0.0050 of 100: impact 0.01 percent times Bayesian P(correct) 50.0 percent.",
  );
});
