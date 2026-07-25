import {
  confidenceProbability,
  impactWeight,
} from "../public/scoring.js";

export const ASSESSMENT_FIELDS = [
  "community_impact",
  "confidence_correct",
];

// An assessment supplies the prior mean. Four pseudo-observations keep that
// opinion meaningful while allowing a strong independent review to move it.
export const PRIOR_CONCENTRATION = 4;
export const REVIEW_EVIDENCE = [0, 0.5, 1, 2, 4, 8];

export function median(values) {
  if (values.length === 0) return null;
  const ordered = [...values].sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2
    ? ordered[middle]
    : (ordered[middle - 1] + ordered[middle]) / 2;
}

export function calculatePriority(assessments, reviews = []) {
  // Legacy assessments have no confidence_correct value. They remain stored
  // but cannot seed the new model because uncertainty is not a probability.
  const currentAssessments = assessments.filter(
    (assessment) =>
      Number.isFinite(assessment.community_impact) &&
      Number.isFinite(assessment.confidence_correct),
  );

  if (currentAssessments.length === 0) {
    return {
      priority_score: null,
      impact_score: null,
      posterior_probability_correct: null,
      posterior: null,
      assessment_count: 0,
      review_count: reviews.length,
      medians: Object.fromEntries(ASSESSMENT_FIELDS.map((field) => [field, null])),
    };
  }

  const medians = Object.fromEntries(
    ASSESSMENT_FIELDS.map((field) => [
      field,
      median(currentAssessments.map((assessment) => assessment[field])),
    ]),
  );
  // Map every discrete assessment before taking medians. For an even number of
  // assessments, median() averages the two middle mapped values; this is
  // deterministic and avoids inventing a meaning for half-level inputs.
  const priorProbabilityCorrect = median(
    currentAssessments.map((assessment) =>
      confidenceProbability(assessment.confidence_correct),
    ),
  );
  let alpha = priorProbabilityCorrect * PRIOR_CONCENTRATION;
  let beta = (1 - priorProbabilityCorrect) * PRIOR_CONCENTRATION;

  // A conclusive review contributes bounded pseudo-observations in the
  // direction of its verdict. Inconclusive work is recorded but does not
  // pretend to supply evidence for or against correctness.
  for (const review of reviews) {
    const evidence = REVIEW_EVIDENCE[clamp(review.confidence, 0, 5)];
    if (review.verdict === "verified") alpha += evidence;
    else if (review.verdict === "refuted") beta += evidence;
  }

  const probabilityCorrect = alpha / (alpha + beta);
  const impactScore = round(
    median(
      currentAssessments.map((assessment) =>
        impactWeight(assessment.community_impact),
      ),
    ),
  );
  const posteriorProbabilityCorrect = round(probabilityCorrect);

  return {
    priority_score: round(impactScore * posteriorProbabilityCorrect * 100),
    impact_score: impactScore,
    posterior_probability_correct: posteriorProbabilityCorrect,
    posterior: { alpha: round(alpha), beta: round(beta) },
    assessment_count: currentAssessments.length,
    review_count: reviews.length,
    medians,
  };
}

function clamp(value, minimum, maximum) {
  return Math.max(minimum, Math.min(maximum, value));
}

function round(value) {
  return Math.round((value + Number.EPSILON) * 10_000) / 10_000;
}
