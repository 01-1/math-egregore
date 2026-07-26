import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { percent, score } from "../public/format.js";
import {
  CONFIDENCE_LEVELS,
  IMPACT_LEVELS,
  confidenceDescription,
  confidenceProbability,
  impactDescription,
  impactWeight,
} from "../public/scoring.js";

test("all five base-2 logarithmic impact levels and descriptions are exact", () => {
  const expected = [
    [1, 0.0625, "Local to this result or problem."],
    [2, 0.125, "Affects a narrow cluster of related problems."],
    [3, 0.25, "Has a meaningful effect on a subfield or research direction."],
    [4, 0.5, "Has a broad effect across areas or resolves a major open problem."],
    [5, 1, "Has a foundational, field-wide, enduring effect."],
  ];

  assert.equal(Object.keys(IMPACT_LEVELS).length, 5);
  for (const [level, weight, description] of expected) {
    assert.equal(impactWeight(level), weight);
    assert.equal(IMPACT_LEVELS[level].description, description);
    assert.match(impactDescription(level), /base-2 normalized weight/);
    assert.match(impactDescription(level), new RegExp(String(weight).replace(".", "\\.")));
    assert.match(impactDescription(level), new RegExp(description.replace(/[.]/g, "\\.")));
  }
});

test("README and OpenAPI publish the exact base-2 impact mapping", () => {
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  const openapi = readFileSync(new URL("../openapi.yaml", import.meta.url), "utf8");
  const expected = [
    [1, "0.0625"],
    [2, "0.125"],
    [3, "0.25"],
    [4, "0.5"],
    [5, "1"],
  ];

  assert.match(readme, /base-2 logarithmic community-impact/);
  assert.match(readme, /Each impact level doubles/);
  for (const [level, weight] of expected) {
    assert.match(readme, new RegExp(`\\| ${level} \\| ${weight.replace(".", "\\.")} \\|`));
  }
  assert.match(
    openapi,
    /Base-2 logarithmic level; each level doubles: 1=0\.0625, 2=0\.125, 3=0\.25, 4=0\.5, 5=1/,
  );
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

test("UI formatting preserves fractional probabilities and base-2 impact", () => {
  assert.equal(percent(0.125), "12.5%");
  assert.equal(percent(0.875), "87.5%");
  assert.equal(percent(0.0625), "6.25%");
  assert.equal(score(0.78125), "0.78");
});
