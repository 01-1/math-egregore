import test from "node:test";
import assert from "node:assert/strict";
import { calculatePriority, median } from "../src/ranking.js";

test("median is robust to a single extreme assessment", () => {
  assert.equal(median([4, 4, 0]), 4);
  assert.equal(median([1, 3, 5, 5]), 4);
  assert.equal(median([]), null);
});

test("priority is the documented weighted score with a capped age boost", () => {
  const assessment = {
    community_impact: 5,
    correctness_uncertainty: 4,
    verification_tractability: 3,
    novelty: 2,
    time_sensitivity: 1,
  };
  const ranking = calculatePriority(
    [assessment],
    "2026-01-01T00:00:00.000Z",
    new Date("2026-01-05T00:00:00.000Z"),
  );

  assert.equal(ranking.priority_score, 73);
  assert.equal(ranking.age_boost, 1);
  assert.equal(ranking.assessment_count, 1);
  assert.equal(ranking.score_confidence, 0.52);
  assert.deepEqual(ranking.medians, assessment);
});

test("age boost cannot dominate assessment quality", () => {
  const low = {
    community_impact: 0,
    correctness_uncertainty: 0,
    verification_tractability: 0,
    novelty: 0,
    time_sensitivity: 0,
  };
  const ranking = calculatePriority(
    [low],
    "2020-01-01T00:00:00.000Z",
    new Date("2026-01-01T00:00:00.000Z"),
  );
  assert.equal(ranking.priority_score, 10);
  assert.equal(ranking.age_boost, 10);
});
