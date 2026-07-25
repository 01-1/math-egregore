import test from "node:test";
import assert from "node:assert/strict";
import { eventLabel } from "../public/format.js";
import { fundingRows, trailEntries } from "../public/views/result.js";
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
        correctness_uncertainty: null,
      },
    });

    assert.match(card.textContent, /PriorityUnknown/);
    assert.match(card.textContent, /Awaiting assessment/);
    assert.match(card.textContent, /UnknownImpact/);
    assert.match(card.textContent, /UnknownUncertainty/);
    assert.equal(card.textContent.includes("—"), false);
    assert.equal(findByClass(card, "glyph__equal-area").length, 0);
    assert.equal(findByClass(card, "glyph__unknown").length, 1);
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
  }

  addEventListener() {}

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
