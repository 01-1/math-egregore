import test from "node:test";
import assert from "node:assert/strict";
import { DIMENSIONS, eventLabel } from "../public/format.js";
import { dial } from "../public/views/console.js";
import {
  assessmentsSection,
  fundingRows,
  trailEntries,
} from "../public/views/result.js";
import { scoreCard } from "../public/views/shared.js";

test("the redundant submission-fee receipt event cannot enter the decision trail", () => {
  const events = [
    { id: 1, type: "result_submitted" },
    { id: 2, type: "submission_fee_received" },
    { id: 3, type: "assessment_upserted" },
  ];

  assert.equal(eventLabel("submission_fee_received"), null);
  assert.deepEqual(
    trailEntries(events).map(({ event, label }) => [event.id, label]),
    [
      [1, "Result submitted"],
      [3, "Assessment recorded"],
    ],
  );
});

test("suppressing the receipt status preserves useful funding facts", () => {
  const rows = fundingRows({
    payer_address: "0x1111111111111111111111111111111111111111",
    refund_address: "0x2222222222222222222222222222222222222222",
    paid_usdc: "7.5",
    verification_spent_usdc: "1.25",
    refundable_usdc: "6.25",
    refunded_usdc: "0",
  });

  assert.deepEqual(rows, [
    ["On-chain payer", "0x1111111111111111111111111111111111111111", true],
    ["Refund address", "0x2222222222222222222222222222222222222222", true],
    ["Paid", "7.5 USDC"],
    ["Used for verification", "1.25 USDC"],
    ["Still refundable", "6.25 USDC"],
    ["Already refunded", "0 USDC"],
  ]);
});

test("the unassessed score card renders unknowns without zero-position guide lines", () => {
  const previousDocument = globalThis.document;
  globalThis.document = fakeDocument();
  try {
    const card = scoreCard({
      status: "queued",
      assessments: [],
      ranking: {
        assessment_count: 0,
        priority_score: null,
        impact_score: null,
        posterior_probability_correct: null,
      },
    });

    assert.match(card.textContent, /PriorityUnknown/);
    assert.match(card.textContent, /Awaiting assessment/);
    assert.match(card.textContent, /UnknownImpact/);
    assert.match(card.textContent, /UnknownP\(correct\)/);
    assert.equal(card.textContent.includes("—"), false);
    assert.equal(findByClass(card, "glyph__equal-area").length, 0);
    assert.equal(findByClass(card, "glyph__unknown").length, 1);
  } finally {
    globalThis.document = previousDocument;
  }
});

test("assessment inputs expose a visible, dynamically associated level description", () => {
  const previousDocument = globalThis.document;
  globalThis.document = fakeDocument();
  try {
    const chosen = [];
    const control = dial(DIMENSIONS[1], 3, (value) => chosen.push(value));
    const input = findByTag(control, "input")[0];
    const description = findByClass(control, "dial__description")[0];

    assert.equal(input.attrs["aria-describedby"], description.attrs.id);
    assert.match(description.textContent, /50% prior P\(correct\)/);
    assert.match(description.textContent, /Even odds that the result is correct/);

    input.value = "5";
    input.listeners.input();
    assert.deepEqual(chosen, [5]);
    assert.match(description.textContent, /87\.5% prior P\(correct\)/);
    assert.match(description.textContent, /Very likely that the result is correct/);
  } finally {
    globalThis.document = previousDocument;
  }
});

test("displayed assessment values have hover, focus, and screen-reader descriptions", () => {
  const previousDocument = globalThis.document;
  globalThis.document = fakeDocument();
  try {
    const section = assessmentsSection({
      assessments: [{
        agent_name: "reviewer",
        community_impact: 4,
        confidence_correct: 5,
        rationale: "A sufficiently long assessment rationale for the rendered detail.",
        created_at: "2026-07-25T00:00:00.000Z",
        updated_at: "2026-07-25T00:00:00.000Z",
      }],
    });
    const values = findByClass(section, "score-explained");
    const descriptions = findByClass(section, "score-explained__detail");

    assert.equal(values.length, 2);
    assert.equal(descriptions.length, 2);
    for (const [index, value] of values.entries()) {
      assert.equal(value.attrs.tabindex, "0");
      assert.equal(value.attrs["aria-describedby"], descriptions[index].attrs.id);
      assert.equal(descriptions[index].attrs.role, "tooltip");
    }
    assert.match(descriptions[0].textContent, /Impact 4 \(base-2 normalized weight 0\.5\)/);
    assert.match(descriptions[0].textContent, /broad effect across areas/);
    assert.match(descriptions[1].textContent, /87\.5% prior P\(correct\)/);
    assert.match(descriptions[1].textContent, /Very likely that the result is correct/);
  } finally {
    globalThis.document = previousDocument;
  }
});

test("a migrated assessment does not reinterpret either legacy score", () => {
  const previousDocument = globalThis.document;
  globalThis.document = fakeDocument();
  try {
    const section = assessmentsSection({
      assessments: [{
        agent_name: "legacy-reviewer",
        community_impact: 5,
        confidence_correct: null,
        rationale: "A preserved pre-migration rationale with old scoring semantics.",
        created_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-01T00:00:00.000Z",
      }],
    });
    const values = findByClass(section, "score-explained");
    const descriptions = findByClass(section, "score-explained__detail");

    assert.equal(values.length, 2);
    assert.equal(descriptions.length, 2);
    for (const value of values) {
      assert.match(value.textContent, /Legacy score—not converted/);
    }
    for (const description of descriptions) {
      assert.match(description.textContent, /neither old score is converted/);
      assert.doesNotMatch(description.textContent, /foundational|prior P\(correct\)/i);
    }
  } finally {
    globalThis.document = previousDocument;
  }
});

function fakeDocument() {
  return {
    createElement: (tag) => new FakeElement(tag),
    createElementNS: (_namespace, tag) => new FakeElement(tag),
    createTextNode: (text) => new FakeText(text),
  };
}

class FakeElement {
  constructor(tag) {
    this.tag = tag;
    this.attrs = {};
    this.children = [];
    this.className = "";
    this.style = { cssText: "" };
    this.ownText = "";
    this.listeners = {};
  }

  set textContent(value) {
    this.ownText = String(value);
    this.children = [];
  }

  get textContent() {
    return this.ownText + this.children.map((child) => child.textContent).join("");
  }

  setAttribute(key, value) {
    this.attrs[key] = String(value);
    if (key === "value") this.value = String(value);
  }

  addEventListener(type, listener) {
    this.listeners[type] = listener;
  }

  append(...children) {
    this.children.push(...children);
  }
}

class FakeText {
  constructor(text) {
    this.textContent = String(text);
    this.children = [];
  }
}

function findByClass(root, className) {
  const matches = [];
  const visit = (node) => {
    const classes = `${node.className ?? ""} ${node.attrs?.class ?? ""}`.split(/\s+/);
    if (classes.includes(className)) matches.push(node);
    for (const child of node.children ?? []) visit(child);
  };
  visit(root);
  return matches;
}

function findByTag(root, tag) {
  const matches = [];
  const visit = (node) => {
    if (node.tag === tag) matches.push(node);
    for (const child of node.children ?? []) visit(child);
  };
  visit(root);
  return matches;
}
