import test from "node:test";
import assert from "node:assert/strict";
import {
  PRIOR_CONCENTRATION,
  calculatePriority,
  median,
} from "../src/ranking.js";

test("median is robust to a single extreme assessment", () => {
  assert.equal(median([4, 4, 1]), 4);
  assert.equal(median([1, 3, 5, 5]), 4);
  assert.equal(median([]), null);
});

test("unassessed and legacy-only claims remain fully unknown", () => {
  for (const assessments of [
    [],
    [{ community_impact: 5, confidence_correct: null }],
    [{ community_impact: 0, confidence_correct: 1 }],
  ]) {
    const ranking = calculatePriority(assessments);
    assert.equal(ranking.priority_score, null);
    assert.equal(ranking.impact_score, null);
    assert.equal(ranking.posterior_probability_correct, null);
    assert.equal(ranking.posterior, null);
    assert.equal(ranking.assessment_count, 0);
    assert.deepEqual(ranking.medians, {
      community_impact: null,
      confidence_correct: null,
    });
    assert.equal("correctness_uncertainty" in ranking, false);
    assert.equal("problem_scale" in ranking, false);
  }
});

test("malformed migrated assessments cannot take ranking reads down", () => {
  const ranking = calculatePriority([
    { community_impact: 0, confidence_correct: 5 },
    { community_impact: 4, confidence_correct: 4 },
  ]);

  assert.equal(ranking.assessment_count, 1);
  assert.equal(ranking.impact_score, 0.5);
  assert.equal(ranking.posterior_probability_correct, 0.75);
  assert.equal(ranking.priority_score, 37.5);
});

test("discrete levels map to logarithmic impact and a fixed-concentration prior", () => {
  const ranking = calculatePriority([
    { community_impact: 4, confidence_correct: 4 },
  ]);

  assert.equal(PRIOR_CONCENTRATION, 4);
  assert.equal(ranking.impact_score, 0.5);
  assert.equal(ranking.posterior_probability_correct, 0.75);
  assert.deepEqual(ranking.posterior, { alpha: 3, beta: 1 });
  assert.deepEqual(ranking.medians, {
    community_impact: 4,
    confidence_correct: 4,
  });
  assert.equal(ranking.priority_score, 37.5);
});

test("fractional confidence endpoints retain exact values without rounding drift", () => {
  const low = calculatePriority([
    { community_impact: 1, confidence_correct: 1 },
  ]);
  const high = calculatePriority([
    { community_impact: 1, confidence_correct: 5 },
  ]);

  assert.equal(low.posterior_probability_correct, 0.125);
  assert.equal(high.posterior_probability_correct, 0.875);
  assert.equal(low.priority_score, 0.7813);
  assert.equal(high.priority_score, 5.4688);
});

test("multiple assessments aggregate mapped values before taking the median", () => {
  const ranking = calculatePriority([
    { community_impact: 2, confidence_correct: 2 },
    { community_impact: 4, confidence_correct: 5 },
  ]);

  assert.deepEqual(ranking.medians, {
    community_impact: 3,
    confidence_correct: 3.5,
  });
  assert.equal(ranking.impact_score, 0.3125);
  assert.equal(ranking.posterior_probability_correct, 0.5625);
  assert.deepEqual(ranking.posterior, { alpha: 2.25, beta: 1.75 });
  assert.equal(ranking.priority_score, 17.5781);
});

test("adjacent low impact levels retain their exact mapped median", () => {
  const ranking = calculatePriority([
    { community_impact: 1, confidence_correct: 3 },
    { community_impact: 2, confidence_correct: 3 },
  ]);

  assert.equal(ranking.impact_score, 0.09375);
  assert.equal(ranking.posterior_probability_correct, 0.5);
  assert.equal(ranking.priority_score, 4.6875);
});

test("priority multiplies raw mapped impact and a non-terminating posterior", () => {
  const ranking = calculatePriority(
    [{ community_impact: 2, confidence_correct: 4 }],
    [{ verdict: "verified", confidence: 1 }],
  );

  assert.equal(ranking.posterior_probability_correct, 0.77777778);
  assert.equal(ranking.priority_score, 9.7222);
  assert.equal(ranking.priority_score, Math.round((0.125 * (3.5 / 4.5) * 100) * 10_000) / 10_000);
});

test("supporting evidence raises P(correct) and priority; refutation lowers both", () => {
  const assessment = { community_impact: 5, confidence_correct: 4 };
  const prior = calculatePriority([assessment]);
  const supported = calculatePriority(
    [assessment],
    [{ verdict: "verified", confidence: 5 }],
  );
  const refuted = calculatePriority(
    [assessment],
    [{ verdict: "refuted", confidence: 5 }],
  );

  assert.ok(supported.posterior_probability_correct > prior.posterior_probability_correct);
  assert.ok(supported.priority_score > prior.priority_score);
  assert.ok(refuted.posterior_probability_correct < prior.posterior_probability_correct);
  assert.ok(refuted.priority_score < prior.priority_score);
  assert.equal(supported.review_count, 1);
  assert.equal(refuted.review_count, 1);
});

test("inconclusive reviews do not change the assessed probability or priority", () => {
  const assessment = { community_impact: 4, confidence_correct: 4 };
  const prior = calculatePriority([assessment]);
  const inconclusive = calculatePriority(
    [assessment],
    [{ verdict: "inconclusive", confidence: 5 }],
  );

  assert.equal(
    inconclusive.posterior_probability_correct,
    prior.posterior_probability_correct,
  );
  assert.equal(inconclusive.priority_score, prior.priority_score);
  assert.equal(inconclusive.review_count, 1);
});
