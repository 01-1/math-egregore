export const ASSESSMENT_FIELDS = [
  "community_impact",
  "correctness_uncertainty",
  "verification_tractability",
  "novelty",
  "time_sensitivity",
];

export const RANKING_WEIGHTS = Object.freeze({
  community_impact: 0.35,
  correctness_uncertainty: 0.25,
  verification_tractability: 0.15,
  novelty: 0.15,
  time_sensitivity: 0.10,
});

export function median(values) {
  if (values.length === 0) return null;
  const ordered = [...values].sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2
    ? ordered[middle]
    : (ordered[middle - 1] + ordered[middle]) / 2;
}

export function calculatePriority(assessments, createdAt, now = new Date()) {
  if (assessments.length === 0) {
    return {
      priority_score: 0,
      age_boost: 0,
      assessment_count: 0,
      score_confidence: 0,
      medians: Object.fromEntries(ASSESSMENT_FIELDS.map((field) => [field, null])),
    };
  }

  const medians = Object.fromEntries(
    ASSESSMENT_FIELDS.map((field) => [
      field,
      median(assessments.map((assessment) => assessment[field])),
    ]),
  );

  const weightedValue = ASSESSMENT_FIELDS.reduce(
    (total, field) => total + medians[field] * RANKING_WEIGHTS[field],
    0,
  );
  const ageDays = Math.max(0, (now.getTime() - new Date(createdAt).getTime()) / 86_400_000);
  const ageBoost = Math.min(10, ageDays * 0.25);

  return {
    priority_score: round(weightedValue * 20 + ageBoost),
    age_boost: round(ageBoost),
    assessment_count: assessments.length,
    score_confidence: round(Math.min(1, 0.4 + assessments.length * 0.12)),
    medians,
  };
}

function round(value) {
  return Math.round(value * 100) / 100;
}
