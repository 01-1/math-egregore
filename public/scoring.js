export const IMPACT_LEVELS = {
  1: {
    weight: 0.0625,
    description: "Local to this result or problem.",
  },
  2: {
    weight: 0.125,
    description: "Affects a narrow cluster of related problems.",
  },
  3: {
    weight: 0.25,
    description: "Has a meaningful effect on a subfield or research direction.",
  },
  4: {
    weight: 0.5,
    description: "Has a broad effect across areas or resolves a major open problem.",
  },
  5: {
    weight: 1,
    description: "Has a foundational, field-wide, enduring effect.",
  },
};

export const CONFIDENCE_LEVELS = {
  1: {
    probability: 0.125,
    label: "Very unlikely",
    description: "Very unlikely that the result is correct.",
  },
  2: {
    probability: 0.25,
    label: "Unlikely",
    description: "Unlikely that the result is correct.",
  },
  3: {
    probability: 0.5,
    label: "Even odds",
    description: "Even odds that the result is correct.",
  },
  4: {
    probability: 0.75,
    label: "Likely",
    description: "Likely that the result is correct.",
  },
  5: {
    probability: 0.875,
    label: "Very likely",
    description: "Very likely that the result is correct.",
  },
};

export function impactWeight(level) {
  const entry = IMPACT_LEVELS[level];
  if (!entry) throw new RangeError(`Unknown impact level: ${level}`);
  return entry.weight;
}

export function confidenceProbability(level) {
  const entry = CONFIDENCE_LEVELS[level];
  if (!entry) throw new RangeError(`Unknown confidence level: ${level}`);
  return entry.probability;
}

export function impactDescription(level) {
  const entry = IMPACT_LEVELS[level];
  return entry
    ? `Impact ${level} (base-2 normalized weight ${formatWeight(entry.weight)}): ${entry.description}`
    : `Median impact level ${level}.`;
}

export function confidenceDescription(level) {
  const entry = CONFIDENCE_LEVELS[level];
  return entry
    ? `Confidence ${level} (${entry.label}, ${entry.probability * 100}% prior P(correct)): ${entry.description}`
    : `Median confidence level ${level}.`;
}

function formatWeight(value) {
  return value.toLocaleString("en-US", {
    minimumFractionDigits: value < 1 ? -Math.floor(Math.log10(value)) : 0,
    maximumFractionDigits: 4,
  });
}
