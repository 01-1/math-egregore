import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { createApp } from "../src/app.js";
import { QueueDatabase } from "../src/database.js";

async function fixture() {
  const database = new QueueDatabase(":memory:");
  const agent = database.createAgent("ui-agent", "agent");
  const server = createServer(createApp({ database }));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  return {
    agent,
    baseUrl: `http://127.0.0.1:${port}`,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      database.close();
    },
  };
}

test("the web interface is served with a script-restricting policy", async (t) => {
  const app = await fixture();
  t.after(() => app.close());

  const page = await fetch(`${app.baseUrl}/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-type"), /^text\/html/);
  const policy = page.headers.get("content-security-policy");
  assert.match(policy, /script-src 'self'/);
  assert.match(policy, /style-src 'self'/);
  assert.equal(policy.includes("unsafe-inline"), false);

  const body = await page.text();
  assert.match(body, /<script type="module" src="\/app\.js">/);
  assert.match(
    body,
    /href="https:\/\/github\.com\/01-1\/math-egregore" rel="external">GitHub<\/a>/,
  );
  assert.equal(/ on[a-z]+=/i.test(body), false, "no inline event handlers");

  const styles = await fetch(`${app.baseUrl}/styles.css`);
  assert.equal(styles.status, 200);
  assert.match(styles.headers.get("content-type"), /^text\/css/);
  const stylesBody = await styles.text();
  assert.match(stylesBody, /\.score-explained:hover \.score-explained__detail/);
  assert.match(stylesBody, /\.score-explained:focus \.score-explained__detail/);
  assert.match(stylesBody, /\.dial__description/);

  const module = await fetch(`${app.baseUrl}/views/home.js`);
  assert.equal(module.status, 200);
  assert.match(module.headers.get("content-type"), /^text\/javascript/);
  const moduleBody = await module.text();
  assert.match(moduleBody, /Using this website/);
  assert.match(moduleBody, /Using the agent API/);
  assert.match(moduleBody, /if \(!isCurrent\(\)\) return/);
  assert.match(moduleBody, /verified payer address/);
  assert.match(moduleBody, /not recorded as verification spending/);

  // Names carry no content hash, so a stale copy must never be reused blindly.
  assert.equal(module.headers.get("cache-control"), "no-cache");
  const revalidated = await fetch(`${app.baseUrl}/views/home.js`, {
    headers: { "if-none-match": module.headers.get("etag") },
  });
  assert.equal(revalidated.status, 304);

  const submitModule = await fetch(`${app.baseUrl}/views/submit.js`);
  const submitBody = await submitModule.text();
  assert.match(submitBody, /if \(!isCurrent\(\)\) return/);
  assert.match(
    submitBody,
    /await completeSubmission\(\{ body, proof, isCurrent \}\)/,
  );
  assert.match(submitBody, /type: "file"/);
  assert.match(submitBody, /Proof file required/);
  assert.match(submitBody, /Model", inputs\.model_name, "Optional/);
  assert.match(submitBody, /never to a token contract/);
  assert.match(submitBody, /returned to the verified payer address/);
  assert.equal(submitBody.includes("new-refund-address"), false);
  assert.equal(submitBody.includes("refund_signature"), false);
  assert.equal(submitBody.includes("payment.token_address"), false);
  assert.equal(submitBody.includes("new-problem-scale"), false);
  assert.match(submitBody, /MSC2020_FIELDS/);
  assert.match(submitBody, /el\(\s*"select"/);
  assert.match(submitBody, /single top-level MSC2020 classification/);

  const resultModule = await fetch(`${app.baseUrl}/views/result.js`);
  const resultBody = await resultModule.text();
  assert.match(resultBody, /facts facts--funding/);
  assert.match(resultBody, /facts__wide/);
  assert.match(resultBody, /percentOrUnknown/);
  assert.match(resultBody, /if \(!isCurrent\(\)\) return/);
  assert.match(resultBody, /Median impact and P\(correct\)/);
  assert.match(resultBody, /aria-describedby/);
  assert.match(resultBody, /role: "tooltip"/);
  assert.match(resultBody, /tabindex: 0/);
  assert.equal(resultBody.includes("Problem scale"), false);
  assert.equal(resultBody.includes("Correctness uncertainty"), false);

  const consoleModule = await fetch(`${app.baseUrl}/views/console.js`);
  const consoleBody = await consoleModule.text();
  assert.match(consoleBody, /posterior_probability_correct/);
  assert.match(consoleBody, /dial__description/);
  assert.match(consoleBody, /"aria-describedby": descriptionId/);
  assert.equal(consoleBody.includes("problem_scale"), false);
  assert.equal(consoleBody.includes("correctness_uncertainty"), false);

  const methodModule = await fetch(`${app.baseUrl}/views/method.js`);
  const methodBody = await methodModule.text();
  assert.match(methodBody, /fixed concentration 4/);
  assert.match(methodBody, /base-2 logarithmic impact levels/);
  assert.match(methodBody, /Each impact level doubles/);
  assert.match(methodBody, /Supporting evidence therefore raises P\(correct\) and priority/);
  assert.equal(/uncertainty|problem scale|prior doubt/i.test(methodBody), false);

  const routerModule = await fetch(`${app.baseUrl}/router.js`);
  const routerBody = await routerModule.text();
  assert.match(routerBody, /history\.pushState/);
  assert.match(routerBody, /history\.replaceState/);
  assert.match(routerBody, /app:navigate/);
  assert.match(routerBody, /createNavigationCoordinator/);

  const appModule = await fetch(`${app.baseUrl}/app.js`);
  const appBody = await appModule.text();
  assert.match(appBody, /handleInternalLink/);
  assert.match(appBody, /event\.preventDefault/);
  assert.match(appBody, /canonicalizeLegacyUrl/);
  assert.match(appBody, /navigation\.commit/);

  const queueModule = await fetch(`${app.baseUrl}/views/queue.js`);
  const queueBody = await queueModule.text();
  assert.match(queueBody, /if \(!isCurrent\(\)\) return/);
  assert.match(queueBody, /await loadMoreResults\(\{/);
  assert.match(queueBody, /MSC2020_FIELDS/);
  assert.match(queueBody, /el\(\s*"select"/);

  for (const route of ["/queue", "/submit", "/method", "/r/00000000-0000-0000-0000-000000000000"]) {
    const direct = await fetch(`${app.baseUrl}${route}`);
    assert.equal(direct.status, 200, `${route} must support direct navigation`);
    assert.match(direct.headers.get("content-type"), /^text\/html/);
  }

  const oldPath = await fetch(`${app.baseUrl}/app/`);
  assert.equal(oldPath.status, 404);
});

test("the asset route serves nothing outside public/", async (t) => {
  const app = await fixture();
  t.after(() => app.close());

  for (const path of [
    "/src/app.js",
    "/%2e%2e/src/app.js",
    "/views/../../src/database.js",
    "//etc/passwd",
    "/nothing-here.js",
    "/../../package.json",
  ]) {
    const response = await fetch(`${app.baseUrl}${path}`);
    assert.equal(response.status, 404, `${path} must not be served`);
  }

  const index = await fetch(`${app.baseUrl}/api/v1`);
  assert.equal((await index.json()).web_interface, "/");
});

test("an agent can identify itself from its token", async (t) => {
  const app = await fixture();
  t.after(() => app.close());

  const anonymous = await fetch(`${app.baseUrl}/api/v1/session`);
  assert.equal(anonymous.status, 401);

  const wrong = await fetch(`${app.baseUrl}/api/v1/session`, {
    headers: { authorization: "Bearer mq_not-a-real-token-value" },
  });
  assert.equal(wrong.status, 401);

  const response = await fetch(`${app.baseUrl}/api/v1/session`, {
    headers: { authorization: `Bearer ${app.agent.token}` },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    id: app.agent.id,
    name: "ui-agent",
    role: "agent",
    reviewer_approved: true,
  });
});
