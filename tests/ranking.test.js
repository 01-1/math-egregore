import test from "node:test";
import assert from "node:assert/strict";
import { calculatePriority, median } from "../src/ranking.js";

test("median is robust to a single extreme assessment", () => {
  assert.equal(median([4, 4, 0]), 4);
  assert.equal(median([1, 3, 5, 5]), 4);
  assert.equal(median([]), null);
});

test("unassessed claims expose unknown ranking inputs instead of neutral defaults", () => {
  const ranking = calculatePriority([]);

  assert.equal(ranking.priority_score, null);
  assert.equal(ranking.impact_score, null);
  assert.equal(ranking.correctness_uncertainty, null);
  assert.equal(ranking.posterior_probability_correct, null);
  assert.equal(ranking.posterior, null);
  assert.equal(ranking.problem_scale, null);
});

test("priority is exactly normalized impact times Bayesian uncertainty", () => {
  const ranking = calculatePriority(
    [{ community_impact: 4, correctness_uncertainty: 3, problem_scale: 3 }],
    [],
  );

  assert.equal(
    ranking.priority_score,
    Math.round(ranking.impact_score * ranking.correctness_uncertainty * 100 * 10_000) / 10_000,
  );
  assert.equal(ranking.impact_score, 0.8);
  assert.equal(ranking.posterior_probability_correct, 0.5);
  assert.deepEqual(ranking.medians, {
    community_impact: 4,
    correctness_uncertainty: 3,
    problem_scale: 3,
  });
});

test("reviewer-assessed larger problems begin with wider correctness uncertainty", () => {
  const assessment = { community_impact: 5, correctness_uncertainty: 2 };
  const focused = calculatePriority([{ ...assessment, problem_scale: 1 }]);
  const broad = calculatePriority([{ ...assessment, problem_scale: 5 }]);

  assert.ok(broad.correctness_uncertainty > focused.correctness_uncertainty);
  assert.ok(broad.priority_score > focused.priority_score);
  assert.equal(broad.problem_scale, 5);
});

test("reviews update the posterior and reduce unresolved priority", () => {
  const assessment = { community_impact: 5, correctness_uncertainty: 5, problem_scale: 5 };
  const prior = calculatePriority([assessment]);
  const reviewed = calculatePriority(
    [assessment],
    [{ verdict: "verified", confidence: 5 }],
    5,
  );

  assert.ok(reviewed.posterior_probability_correct > 0.5);
  assert.ok(reviewed.correctness_uncertainty < prior.correctness_uncertainty);
  assert.ok(reviewed.priority_score < prior.priority_score);
  assert.equal(reviewed.review_count, 1);
});
