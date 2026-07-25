import { ASSESSMENT_FIELDS } from "./ranking.js";

export class ValidationError extends Error {
  constructor(message, details = undefined) {
    super(message);
    this.name = "ValidationError";
    this.details = details;
  }
}

export function validateResult(input) {
  assertObject(input, "request body");
  const result = {
    title: text(input.title, "title", 8, 180),
    summary: text(input.summary, "summary", 20, 1_000),
    claim: text(input.claim, "claim", 20, 20_000),
    field: text(input.field, "field", 2, 100),
    source_url: optionalUrl(input.source_url, "source_url"),
    proof_url: optionalUrl(input.proof_url, "proof_url"),
    model_name: text(input.model_name, "model_name", 1, 120),
    model_version: optionalText(input.model_version, "model_version", 120),
    generated_at: optionalDate(input.generated_at, "generated_at"),
    initial_assessment: validateAssessment(input.initial_assessment),
  };

  if (!result.source_url && !result.proof_url) {
    throw new ValidationError("At least one of source_url or proof_url is required.");
  }
  return result;
}

export function validateAssessment(input) {
  assertObject(input, "assessment");
  const assessment = {};
  for (const field of ASSESSMENT_FIELDS) {
    assessment[field] = integer(input[field], field, 0, 5);
  }
  assessment.rationale = text(input.rationale, "rationale", 20, 2_000);
  return assessment;
}

export function validateReview(input) {
  assertObject(input, "request body");
  const allowed = new Set(["verified", "refuted", "inconclusive"]);
  if (!allowed.has(input.verdict)) {
    throw new ValidationError("verdict must be verified, refuted, or inconclusive.");
  }
  return {
    verdict: input.verdict,
    confidence: integer(input.confidence, "confidence", 0, 5),
    notes: text(input.notes, "notes", 20, 10_000),
    evidence_url: optionalUrl(input.evidence_url, "evidence_url"),
  };
}

export function validateStatus(input) {
  assertObject(input, "request body");
  const allowed = new Set([
    "queued",
    "under_review",
    "verified",
    "refuted",
    "inconclusive",
    "withdrawn",
  ]);
  if (!allowed.has(input.status)) {
    throw new ValidationError(`status must be one of: ${[...allowed].join(", ")}.`);
  }
  return input.status;
}

export function validateClaim(input) {
  assertObject(input, "request body");
  return {
    hours: input.hours === undefined ? 24 : integer(input.hours, "hours", 1, 168),
    note: optionalText(input.note, "note", 500),
  };
}

function assertObject(value, name) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ValidationError(`${name} must be a JSON object.`);
  }
}

function text(value, name, minimum, maximum) {
  if (typeof value !== "string") {
    throw new ValidationError(`${name} must be a string.`);
  }
  const trimmed = value.trim();
  if (trimmed.length < minimum || trimmed.length > maximum) {
    throw new ValidationError(`${name} must be between ${minimum} and ${maximum} characters.`);
  }
  return trimmed;
}

function optionalText(value, name, maximum) {
  if (value === undefined || value === null || value === "") return null;
  return text(value, name, 1, maximum);
}

function integer(value, name, minimum, maximum) {
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new ValidationError(`${name} must be an integer from ${minimum} to ${maximum}.`);
  }
  return value;
}

function optionalUrl(value, name) {
  if (value === undefined || value === null || value === "") return null;
  const raw = text(value, name, 1, 2_000);
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new ValidationError(`${name} must be a valid URL.`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new ValidationError(`${name} must use http or https.`);
  }
  return parsed.toString();
}

function optionalDate(value, name) {
  if (value === undefined || value === null || value === "") return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new ValidationError(`${name} must be a valid ISO-8601 date.`);
  }
  if (parsed.getTime() > Date.now() + 300_000) {
    throw new ValidationError(`${name} cannot be in the future.`);
  }
  return parsed.toISOString();
}
