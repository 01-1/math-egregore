import test from "node:test";
import assert from "node:assert/strict";
import { percent, score } from "../public/format.js";
import {
  CONFIDENCE_LEVELS,
  IMPACT_LEVELS,
  confidenceDescription,
  confidenceProbability,
  impactDescription,
  impactWeight,
} from "../public/scoring.js";

test("all five logarithmic impact levels and descriptions are exact", () => {
  const expected = [
    [1, 0.0001, "Local to this result or problem."],
    [2, 0.001, "Affects a narrow cluster of related problems."],
    [3, 0.01, "Has a meaningful effect on a subfield or research direction."],
    [4, 0.1, "Has a broad effect across areas or resolves a major open problem."],
    [5, 1, "Has a foundational, field-wide, enduring effect."],
  ];

  assert.equal(Object.keys(IMPACT_LEVELS).length, 5);
  for (const [level, weight, description] of expected) {
    assert.equal(impactWeight(level), weight);
    assert.equal(IMPACT_LEVELS[level].description, description);
    assert.match(impactDescription(level), new RegExp(description.replace(/[.]/g, "\\.")));
  }
});

test("all five confidence levels map to exact P(correct) values and descriptions", () => {
  const expected = [
    [1, 0.125, "Very unlikely that the result is correct."],
    [2, 0.25, "Unlikely that the result is correct."],
    [3, 0.5, "Even odds that the result is correct."],
    [4, 0.75, "Likely that the result is correct."],
    [5, 0.875, "Very likely that the result is correct."],
  ];

  assert.equal(Object.keys(CONFIDENCE_LEVELS).length, 5);
  for (const [level, probability, description] of expected) {
    assert.equal(confidenceProbability(level), probability);
    assert.equal(CONFIDENCE_LEVELS[level].description, description);
    assert.match(confidenceDescription(level), new RegExp(`${probability * 100}% prior P`));
  }
});

test("UI formatting preserves fractional probabilities and tiny logarithmic priorities", () => {
  assert.equal(percent(0.125), "12.5%");
  assert.equal(percent(0.875), "87.5%");
  assert.equal(percent(0.0001), "0.01%");
  assert.equal(score(0.005), "0.0050");
});
