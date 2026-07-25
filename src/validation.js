import { isMathematicalField, MATHEMATICAL_FIELDS } from "../public/fields.js";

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
    field: mathematicalField(input.field),
    source_url: optionalUrl(input.source_url, "source_url"),
    model_name: optionalText(input.model_name, "model_name", 120),
    model_version: optionalText(input.model_version, "model_version", 120),
    generated_at: optionalDate(input.generated_at, "generated_at"),
    payment_tx_hash: transactionHash(input.payment_tx_hash),
    payer_address: evmAddress(input.payer_address, "payer_address"),
    payer_signature: walletSignature(input.payer_signature, "payer_signature"),
  };
  return result;
}

export function validatePaymentAuthorization(input) {
  assertObject(input, "request body");
  return {
    payment_tx_hash: transactionHash(input.payment_tx_hash),
    payer_address: evmAddress(input.payer_address, "payer_address"),
  };
}

export function validateRegistration(input) {
  assertObject(input, "request body");
  const name = text(input.name, "name", 2, 80);
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/.test(name)) {
    throw new ValidationError(
      "name may contain letters, numbers, dots, underscores, and hyphens, and must start and end with a letter or number.",
    );
  }
  return { name };
}

export function validateAssessment(input) {
  assertObject(input, "assessment");
  const isLegacy =
    input.confidence_correct === undefined &&
    input.correctness_uncertainty !== undefined;
  const assessment = {
    community_impact: integer(
      input.community_impact,
      "community_impact",
      isLegacy ? 0 : 1,
      5,
    ),
    rationale: text(input.rationale, "rationale", 20, 2_000),
  };
  if (input.confidence_correct !== undefined) {
    assessment.confidence_correct = integer(
      input.confidence_correct,
      "confidence_correct",
      1,
      5,
    );
  } else if (isLegacy) {
    // Compatibility only: preserve the old score when an upgraded database has
    // its legacy column, but never reinterpret it as a probability.
    assessment.confidence_correct = null;
    assessment.legacy_correctness_uncertainty = integer(
      input.correctness_uncertainty,
      "correctness_uncertainty",
      0,
      5,
    );
    if (input.problem_scale !== undefined) {
      assessment.legacy_problem_scale = integer(input.problem_scale, "problem_scale", 1, 5);
    }
  } else {
    throw new ValidationError("confidence_correct must be a whole level from 1 to 5.");
  }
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

function mathematicalField(value) {
  if (!isMathematicalField(value)) {
    throw new ValidationError(
      `field must be exactly one of: ${MATHEMATICAL_FIELDS.join(", ")}.`,
    );
  }
  return value;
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

function transactionHash(value) {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(value)) {
    throw new ValidationError("payment_tx_hash must be a 32-byte 0x-prefixed transaction hash.");
  }
  return value.toLowerCase();
}

function evmAddress(value, name = "refund_address") {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(value)) {
    throw new ValidationError(`${name} must be a 20-byte 0x-prefixed EVM address.`);
  }
  return value.toLowerCase();
}

function walletSignature(value, name) {
  if (typeof value !== "string" || !/^0x(?:[0-9a-fA-F]{2}){32,2048}$/.test(value)) {
    throw new ValidationError(`${name} must be a hex-encoded wallet signature.`);
  }
  return value.toLowerCase();
}
