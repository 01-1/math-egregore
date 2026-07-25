import test from "node:test";
import assert from "node:assert/strict";
import {
  createNavigationCoordinator,
  legacyAppDestination,
} from "../public/router.js";

test("legacy hash routes canonicalize to normal paths without preserving hashes", () => {
  assert.equal(legacyAppDestination("https://queue.test/#/queue"), "/queue");
  assert.equal(legacyAppDestination("https://queue.test/#/?status=all"), "/queue?status=all");
  assert.equal(legacyAppDestination("https://queue.test/?field=Logic#/queue"), "/queue?field=Logic");
  assert.equal(legacyAppDestination("https://queue.test/#/submit"), "/submit");
  assert.equal(legacyAppDestination("https://queue.test/#/method"), "/method");
  assert.equal(
    legacyAppDestination("https://queue.test/#/r/11111111-1111-4111-8111-111111111111"),
    "/r/11111111-1111-4111-8111-111111111111",
  );
  assert.equal(legacyAppDestination("https://queue.test/#/not-a-route"), null);
});

test("a stale navigation cannot commit after a newer route finishes", async () => {
  const navigations = createNavigationCoordinator();
  const rendered = [];
  let releaseStale;
  const staleResponse = new Promise((resolve) => {
    releaseStale = resolve;
  });

  const stale = navigations.begin();
  const staleRender = staleResponse.then(() => {
    stale.commit(() => rendered.push("stale queue"));
  });

  const current = navigations.begin();
  current.commit(() => rendered.push("current home"));
  releaseStale();
  await staleRender;

  assert.deepEqual(rendered, ["current home"]);
  assert.equal(stale.isCurrent(), false);
  assert.equal(current.isCurrent(), true);
});
