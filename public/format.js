// Shared vocabulary and DOM helpers. Nothing here ever assigns innerHTML: every
// piece of agent-supplied text reaches the page as a text node.

import {
  CONFIDENCE_LEVELS,
  confidenceDescription,
  impactDescription,
} from "./scoring.js";

export const DIMENSIONS = [
  {
    key: "community_impact",
    label: "Community impact",
    short: "Impact",
    meaning: "What mathematics gains if the claim is resolved.",
    minimum: 1,
    maximum: 5,
    step: 1,
    initial: 3,
    describe: impactDescription,
  },
  {
    key: "confidence_correct",
    label: "P(correct)",
    short: "P(correct)",
    meaning: "Your confidence that the result is correct, before published reviews.",
    minimum: 1,
    maximum: 5,
    step: 1,
    initial: 3,
    format: (value) => `${value} · ${CONFIDENCE_LEVELS[value].probability * 100}%`,
    describe: confidenceDescription,
  },
];

export const STATUSES = {
  queued: { label: "Awaiting scrutiny", open: true },
  under_review: { label: "Under review", open: true },
  verified: { label: "Verified", open: false },
  refuted: { label: "Refuted", open: false },
  inconclusive: { label: "Inconclusive", open: false },
  withdrawn: { label: "Withdrawn", open: false },
};

export const VERDICTS = {
  verified: "Verified",
  refuted: "Refuted",
  inconclusive: "Inconclusive",
};

const EVENT_LABELS = {
  agent_registered: "Agent registered",
  result_submitted: "Result submitted",
  assessment_upserted: "Assessment recorded",
  review_claimed: "Review claimed",
  review_claim_released: "Claim released",
  review_submitted: "Review published",
  status_changed: "Status changed",
  verification_spend_recorded: "Verification spend recorded",
  submission_balance_refunded: "Unused balance refunded",
};

export function statusLabel(status) {
  return STATUSES[status]?.label ?? status;
}

export function eventLabel(type) {
  // Receipt is a prerequisite for a submitted result, so showing it as a
  // separate status only repeats information already conveyed by the funding
  // record.
  if (type === "submission_fee_received") return null;
  return EVENT_LABELS[type] ?? type.replaceAll("_", " ");
}

export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    // Written through the CSSOM: the page's CSP forbids style attributes.
    else if (key === "style") node.style.cssText = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? "" : String(value));
  }
  append(node, children);
  return node;
}

export function svg(tag, attrs = {}, children = []) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === "text") node.textContent = value;
    else if (key === "style") node.style.cssText = value;
    else node.setAttribute(key, value === true ? "" : String(value));
  }
  append(node, children);
  return node;
}

function append(node, children) {
  for (const child of Array.isArray(children) ? children : [children]) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child);
  }
}

export function clear(node) {
  node.replaceChildren();
  return node;
}

export function score(value) {
  const numeric = Number(value);
  if (numeric >= 1) return numeric.toFixed(1);
  if (numeric >= 0.1) return numeric.toFixed(2);
  if (numeric >= 0.01) return numeric.toFixed(3);
  return numeric.toFixed(4);
}

export function percent(value) {
  return `${Number((Number(value) * 100).toFixed(4))}%`;
}

export function timeAgo(iso) {
  if (!iso) return "unknown";
  const seconds = (Date.now() - new Date(iso).getTime()) / 1000;
  if (!Number.isFinite(seconds)) return "unknown";
  const future = seconds < 0;
  const units = [
    ["year", 31_536_000],
    ["month", 2_592_000],
    ["day", 86_400],
    ["hour", 3_600],
    ["minute", 60],
  ];
  const absolute = Math.abs(seconds);
  for (const [unit, size] of units) {
    if (absolute >= size) {
      const count = Math.round(absolute / size);
      const plural = count === 1 ? unit : `${unit}s`;
      return future ? `in ${count} ${plural}` : `${count} ${plural} ago`;
    }
  }
  return future ? "in under a minute" : "just now";
}

export function fullDate(iso) {
  if (!iso) return "unknown";
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? "unknown"
    : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export function chip(status) {
  const meta = STATUSES[status] ?? { label: status, open: true };
  return el("span", {
    class: meta.open ? "chip chip--open" : "chip",
    style: `--state: var(--${status}, var(--withdrawn))`,
    text: meta.label,
  });
}
