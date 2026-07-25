import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  MATHEMATICAL_FIELDS,
  MSC2020_FIELDS,
  fieldLabel,
  isMathematicalField,
} from "../public/fields.js";
import { validateResult } from "../src/validation.js";

const EXPECTED_CODES = [
  "00-XX", "01-XX", "03-XX", "05-XX", "06-XX", "08-XX", "11-XX",
  "12-XX", "13-XX", "14-XX", "15-XX", "16-XX", "17-XX", "18-XX",
  "19-XX", "20-XX", "22-XX", "26-XX", "28-XX", "30-XX", "31-XX",
  "32-XX", "33-XX", "34-XX", "35-XX", "37-XX", "39-XX", "40-XX",
  "41-XX", "42-XX", "43-XX", "44-XX", "45-XX", "46-XX", "47-XX",
  "49-XX", "51-XX", "52-XX", "53-XX", "54-XX", "55-XX", "57-XX",
  "58-XX", "60-XX", "62-XX", "65-XX", "68-XX", "70-XX", "74-XX",
  "76-XX", "78-XX", "80-XX", "81-XX", "82-XX", "83-XX", "85-XX",
  "86-XX", "90-XX", "91-XX", "92-XX", "93-XX", "94-XX", "97-XX",
];

test("vendored MSC2020 has all 63 official top-level classifications", () => {
  assert.equal(MSC2020_FIELDS.length, 63);
  assert.deepEqual(MATHEMATICAL_FIELDS, EXPECTED_CODES);
  assert.deepEqual(MSC2020_FIELDS[0], {
    code: "00-XX",
    name: "General and overarching topics; collections",
  });
  assert.deepEqual(MSC2020_FIELDS.find(({ code }) => code === "19-XX"), {
    code: "19-XX",
    name: "\\(K\\)-theory",
  });
  assert.deepEqual(MSC2020_FIELDS.at(-1), {
    code: "97-XX",
    name: "Mathematics education",
  });
  assert.equal(fieldLabel("05-XX"), "05-XX — Combinatorics");
  assert.equal(fieldLabel("19-XX"), "19-XX — K-theory");
  assert.equal(fieldLabel("Historical Mathematics"), "Historical Mathematics");
});

test("backend submission validation accepts exact MSC codes only", () => {
  const base = {
    title: "A sufficiently descriptive result title",
    summary: "A sufficiently descriptive result summary for validation.",
    claim: "A sufficiently descriptive mathematical claim for validation.",
    source_url: null,
    model_name: null,
    model_version: null,
    generated_at: null,
    payment_tx_hash: `0x${"ab".repeat(32)}`,
    payer_address: "0x1111111111111111111111111111111111111111",
    payer_signature: `0x${"cd".repeat(65)}`,
  };
  for (const field of EXPECTED_CODES) {
    assert.equal(isMathematicalField(field), true);
    assert.equal(validateResult({ ...base, field }).field, field);
  }
  for (const field of ["Combinatorics", "05-xx", "05-XX ", "Other", ""]) {
    assert.equal(isMathematicalField(field), false);
    assert.throws(
      () => validateResult({ ...base, field }),
      /field must be exactly one of/,
    );
  }
});

test("OpenAPI MSC2020 enum matches the vendored canonical source exactly", () => {
  const document = readFileSync(new URL("../openapi.yaml", import.meta.url), "utf8");
  const block = document.match(
    /    MathematicalField:\n([\s\S]*?)\n    AssessmentInput:/,
  )?.[1];
  assert.ok(block);
  const enumValues = [...block.matchAll(/^        - (.+)$/gm)].map((match) => match[1]);
  assert.deepEqual(enumValues, EXPECTED_CODES);
});
