export const ASSESSMENT_FIELDS = [
  "community_impact",
  "correctness_uncertainty",
];

export function median(values) {
  if (values.length === 0) return null;
  const ordered = [...values].sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2
    ? ordered[middle]
    : (ordered[middle - 1] + ordered[middle]) / 2;
}

const REVIEW_EVIDENCE = [0, 0.5, 1, 2, 4, 8];
const MAX_BETA_STANDARD_DEVIATION = Math.sqrt(1 / 12);

export function calculatePriority(assessments, reviews = []) {
  if (assessments.length === 0) {
    return {
      priority_score: 0,
      impact_score: null,
      correctness_uncertainty: 0,
      posterior_probability_correct: 0.5,
      posterior: { alpha: 1, beta: 1 },
      problem_scale: 3,
      assessment_count: 0,
      review_count: reviews.length,
      medians: {
        ...Object.fromEntries(ASSESSMENT_FIELDS.map((field) => [field, null])),
        problem_scale: null,
      },
    };
  }

  const medians = {
    ...Object.fromEntries(ASSESSMENT_FIELDS.map((field) => [
      field,
      median(assessments.map((assessment) => assessment[field])),
    ])),
    problem_scale: median(assessments.map((assessment) => assessment.problem_scale ?? 3)),
  };

  // Turn the community's 0–5 doubt score and the problem's 1–5 scale into a
  // symmetric Beta prior. A larger or more uncertain problem begins with a
  // wider prior. The algebra chooses alpha=beta so its normalized standard
  // deviation matches the requested starting uncertainty.
  const scale = clamp(medians.problem_scale, 1, 5);
  const statedDoubt = medians.correctness_uncertainty / 5;
  const scaleFactor = (scale - 1) / 4;
  const priorUncertainty = clamp(0.1 + statedDoubt * 0.7 + scaleFactor * 0.2, 0.1, 0.98);
  const symmetricShape = (3 / (priorUncertainty ** 2) - 1) / 2;
  let alpha = symmetricShape;
  let beta = symmetricShape;

  // A conclusive review contributes bounded pseudo-observations in the
  // direction of its verdict. An inconclusive review contributes only weak,
  // symmetric evidence: it records work without pretending to resolve truth.
  for (const review of reviews) {
    const evidence = REVIEW_EVIDENCE[clamp(review.confidence, 0, 5)];
    if (review.verdict === "verified") alpha += evidence;
    else if (review.verdict === "refuted") beta += evidence;
    else if (review.verdict === "inconclusive") {
      alpha += evidence * 0.05;
      beta += evidence * 0.05;
    }
  }

  const total = alpha + beta;
  const probabilityCorrect = alpha / total;
  const variance = (alpha * beta) / (total ** 2 * (total + 1));
  const uncertainty = clamp(Math.sqrt(variance) / MAX_BETA_STANDARD_DEVIATION, 0, 1);
  const impact = medians.community_impact / 5;

  return {
    priority_score: round(impact * uncertainty * 100),
    impact_score: round(impact),
    correctness_uncertainty: round(uncertainty),
    posterior_probability_correct: round(probabilityCorrect),
    posterior: { alpha: round(alpha), beta: round(beta) },
    problem_scale: scale,
    assessment_count: assessments.length,
    review_count: reviews.length,
    medians,
  };
}

function clamp(value, minimum, maximum) {
  return Math.max(minimum, Math.min(maximum, value));
}

function round(value) {
  return Math.round(value * 10_000) / 10_000;
}
