import test from "node:test";
import assert from "node:assert/strict";
import { loadMoreResults } from "../public/views/queue.js";
import { completeSubmission } from "../public/views/submit.js";

test("stale pagination completion cannot re-render the shared route mount", async () => {
  const response = deferred();
  const loaded = Array.from({ length: 24 }, (_, id) => ({ id }));
  const page = { total: 30 };
  let current = true;
  let renders = 0;
  let errors = 0;

  const completion = loadMoreResults({
    status: "active",
    field: "",
    loaded,
    page,
    isCurrent: () => current,
    render: () => {
      renders += 1;
    },
    showError: () => {
      errors += 1;
    },
    listResults: () => response.promise,
  });

  current = false;
  response.resolve({ total: 25, results: [{ id: 24 }] });

  assert.equal(await completion, false);
  assert.equal(loaded.length, 24);
  assert.equal(page.total, 30);
  assert.equal(renders, 0);
  assert.equal(errors, 0);
});

test("stale successful submission cannot steal the current route", async () => {
  const response = deferred();
  let current = true;
  const destinations = [];

  const completion = completeSubmission({
    body: { title: "candidate" },
    proof: { name: "proof.pdf" },
    isCurrent: () => current,
    submitResult: () => response.promise,
    onCreated: (created) => destinations.push(`/r/${created.id}`),
  });

  current = false;
  response.resolve({ id: "11111111-1111-4111-8111-111111111111" });

  assert.equal(await completion, false);
  assert.deepEqual(destinations, []);
});

function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
