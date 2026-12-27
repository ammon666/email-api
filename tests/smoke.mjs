import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";

const rootDir = resolve(import.meta.dirname, "..");
const wranglerCli = resolve(rootDir, "node_modules/wrangler/bin/wrangler.js");
const apiKey = "local-smoke-test-key";

async function getFreePort() {
  const server = createServer();
  await new Promise((resolvePromise, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolvePromise);
  });
  const { port } = server.address();
  await new Promise((resolvePromise, reject) => server.close((error) => error ? reject(error) : resolvePromise()));
  return port;
}

const port = await getFreePort();
const base = `http://127.0.0.1:${port}`;
const worker = spawn(process.execPath, [
  wranglerCli, "dev", "--local", "--ip", "127.0.0.1", "--port", String(port),
  "--var", `API_KEY:${apiKey}`,
  "--var", "FROM_EMAIL:sender@example.com",
  "--var", "FROM_NAME:Smoke Test",
  "--log-level", "error",
], { cwd: rootDir, stdio: ["ignore", "pipe", "pipe"] });

let logs = "";
worker.stdout.on("data", (chunk) => { logs += chunk.toString(); });
worker.stderr.on("data", (chunk) => { logs += chunk.toString(); });
let noKeyWorker;
let noKeyLogs = "";

async function request(path, init) {
  return fetch(`${base}${path}`, init);
}

async function testDocsInteractions(html) {
  const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  assert.ok(script, "the docs page should include its inline test UI script");
  const elements = new Map();
  function element(id, initial = {}) {
    if (!elements.has(id)) {
      const listeners = new Map();
      const attributes = new Map();
      elements.set(id, {
        id,
        value: "",
        textContent: "",
        hidden: false,
        disabled: false,
        type: "text",
        listeners,
        attributes,
        addEventListener(name, listener) { listeners.set(name, listener); },
        setAttribute(name, value) { attributes.set(name, value); },
        getAttribute(name) { return attributes.get(name); },
        ...initial,
      });
    }
    return elements.get(id);
  }
  element("send-test-panel");
  element("webhook-test-panel", { hidden: true });
  element("active-test-submit", { disabled: true, textContent: "发送测试邮件" }).setAttribute("form", "send-test-panel");
  element("test-status");
  element("test-result");
  element("send-test-recipient", { type: "password" });
  element("toggle-test-recipient");
  element("webhook-test-content-type", { value: "application/json" });
  element("webhook-test-body", { value: '{"event":"test"}' });
  element("send-test-url", { value: `${base}/send` });
  element("send-test-payload", { value: '{"subject":"test","text":"test"}' });
  element("webhook-test-url", { value: `${base}/webhook` });
  element("test-tab-send");
  element("test-tab-webhook");
  const historyCalls = [];
  const fetchCalls = [];
  const fakeDocument = {
    querySelectorAll() { return []; },
    getElementById(id) { return element(id); },
  };
  const fakeWindow = { location: { href: `${base}/${apiKey}`, origin: base } };
  runInNewContext(script, {
    document: fakeDocument,
    window: fakeWindow,
    history: { replaceState(...args) { historyCalls.push(args); } },
    URL,
    fetch: async (url, init) => {
      fetchCalls.push({ url, init });
      return { ok: true, status: 200, statusText: "OK", text: async () => '{"success":true}' };
    },
    setTimeout,
  });

  const action = element("active-test-submit");
  assert.equal(action.getAttribute("form"), "send-test-panel");
  assert.equal(action.textContent, "发送测试邮件");
  assert.equal(action.disabled, false, "the path key should automatically enable testing");
  assert.equal(historyCalls.length, 1);
  assert.equal(historyCalls[0][2], "/");
  await element("send-test-panel").listeners.get("submit")({ preventDefault() {} });
  assert.equal(fetchCalls[0].url, `${base}/send`);
  assert.equal(fetchCalls[0].init.headers.Authorization, `Bearer ${apiKey}`);

  element("test-tab-webhook").listeners.get("click")();
  assert.equal(element("send-test-panel").hidden, true);
  assert.equal(element("webhook-test-panel").hidden, false);
  assert.equal(action.getAttribute("form"), "webhook-test-panel");
  assert.equal(action.textContent, "发送 Webhook 测试");
  await element("webhook-test-panel").listeners.get("submit")({ preventDefault() {} });
  assert.equal(fetchCalls[1].url, `${base}/webhook`);
  assert.equal(fetchCalls[1].init.headers.Authorization, `Bearer ${apiKey}`);
}

try {
  let ready = false;
  for (let i = 0; i < 80; i++) {
    if (worker.exitCode !== null) throw new Error(`wrangler dev exited early:\n${logs}`);
    try {
      const response = await request("/");
      if (response.ok) { ready = true; break; }
    } catch { /* Wait for the local Worker to start. */ }
    await delay(250);
  }
  assert.ok(ready, `wrangler dev did not become ready:\n${logs}`);

  const root = await request("/");
  assert.equal(root.status, 200);
  assert.deepEqual(await root.json(), { success: true, status: "ok" });
  assert.equal((await request("/health")).status, 404, "/health must no longer be a route");
  console.log("✓ / returns the health response and /health is removed");

  const publicDocsPath = await request("/apikey");
  assert.equal(publicDocsPath.status, 404, "/apikey must not expose the docs page");
  const pathKeyDocs = await request(`/${apiKey}`);
  const html = await pathKeyDocs.text();
  assert.equal(pathKeyDocs.status, 200);
  assert.ok((pathKeyDocs.headers.get("content-type") ?? "").includes("text/html"));
  assert.equal(pathKeyDocs.headers.get("cache-control"), "no-store");
  assert.equal(pathKeyDocs.headers.get("referrer-policy"), "no-referrer");
  assert.ok(html.includes("decodeURIComponent(pageUrl.pathname.slice(1))"));
  assert.ok(html.includes("pageUrl.pathname = \"/\""));
  assert.ok(html.includes("history.replaceState"));
  assert.ok(html.includes('"Authorization":"Bearer " + apiKey'));
  assert.ok(!html.includes('id="test-api-key"'), "the API key field must be removed");
  assert.ok(!html.includes("/health"), "the docs page must not mention the removed health path");
  assert.ok(!html.includes('id="test-health"'));
  const toolbarStart = html.indexOf('class="test-toolbar"');
  const sendTabIndex = html.indexOf('id="test-tab-send"');
  const webhookTabIndex = html.indexOf('id="test-tab-webhook"');
  const submitButtonIndex = html.indexOf('id="active-test-submit"');
  assert.ok(toolbarStart < sendTabIndex && sendTabIndex < webhookTabIndex && webhookTabIndex < submitButtonIndex,
    "the two test tabs must precede the shared submit button in one toolbar");
  assert.ok(html.includes('form="send-test-panel"'));
  assert.ok(html.includes('activeSubmit.setAttribute("form", showWebhook ? "webhook-test-panel"'));
  await testDocsInteractions(html);
  assert.equal((await request("/wrong-key")).status, 404);
  assert.equal((await request("/apike")).status, 404);
  assert.equal((await request("/health")).status, 404);
  assert.equal((await request("/key/extra")).status, 404);
  console.log("✓ only the exact API_KEY path opens docs; UI auto-reads the key and tab actions share one toolbar");

  const noKeyPort = await getFreePort();
  const noKeyBase = `http://127.0.0.1:${noKeyPort}`;
  noKeyWorker = spawn(process.execPath, [
    wranglerCli, "dev", "--local", "--ip", "127.0.0.1", "--port", String(noKeyPort),
    "--var", "FROM_EMAIL:sender@example.com",
    "--var", "FROM_NAME:Smoke Test",
    "--log-level", "error",
  ], { cwd: rootDir, stdio: ["ignore", "pipe", "pipe"] });
  noKeyWorker.stdout.on("data", (chunk) => { noKeyLogs += chunk.toString(); });
  noKeyWorker.stderr.on("data", (chunk) => { noKeyLogs += chunk.toString(); });
  let noKeyReady = false;
  for (let i = 0; i < 80; i++) {
    if (noKeyWorker.exitCode !== null) throw new Error(`wrangler dev without API_KEY exited early:\n${noKeyLogs}`);
    try {
      const response = await fetch(`${noKeyBase}/`);
      if (response.ok) { noKeyReady = true; break; }
    } catch { /* Wait for the local Worker to start. */ }
    await delay(250);
  }
  assert.ok(noKeyReady, `wrangler dev without API_KEY did not become ready:\n${noKeyLogs}`);
  assert.equal((await fetch(`${noKeyBase}/${apiKey}`)).status, 404);
  assert.equal((await fetch(`${noKeyBase}/apikey`)).status, 404);
  console.log("✓ a missing API_KEY fails closed for the docs path");

  const sendNoAuth = await request("/send", { method: "POST" });
  assert.equal(sendNoAuth.status, 401);
  const sendQueryOnly = await request(`/send?key=${apiKey}`, { method: "POST" });
  assert.equal(sendQueryOnly.status, 401);
  const sendWrong = await request("/send", { method: "POST", headers: { Authorization: "Bearer wrong" } });
  assert.equal(sendWrong.status, 401);
  const sendAccepted = await request("/send", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "text/plain" },
  });
  assert.equal(sendAccepted.status, 415, "correct Bearer key should pass auth before content-type validation");
  console.log("✓ /send requires the shared API_KEY as a Bearer token");

  const webhookNoAuth = await request("/webhook", { method: "POST", body: "test" });
  assert.equal(webhookNoAuth.status, 401);
  const webhookTrailingSlash = await request("/webhook/", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "text/plain" },
    body: "test",
  });
  assert.equal(webhookTrailingSlash.status, 503, "correct Bearer key should pass auth; WEBHOOK_TO is intentionally absent");
  assert.equal((await request("/webhook/old-path-token", { method: "POST" })).status, 404);
  console.log("✓ /webhook uses the same API_KEY and no longer accepts a path token");
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  worker.kill("SIGTERM");
  noKeyWorker?.kill("SIGTERM");
  await Promise.all([worker, noKeyWorker].filter(Boolean).map((child) => Promise.race([
    new Promise((resolvePromise) => child.once("exit", resolvePromise)),
    delay(5000),
  ])));
}
