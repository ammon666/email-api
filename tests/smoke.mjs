import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { resolve } from "node:path";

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

try {
  let ready = false;
  for (let i = 0; i < 80; i++) {
    if (worker.exitCode !== null) throw new Error(`wrangler dev exited early:\n${logs}`);
    try {
      const response = await request("/health");
      if (response.ok) { ready = true; break; }
    } catch { /* Wait for the local Worker to start. */ }
    await delay(250);
  }
  assert.ok(ready, `wrangler dev did not become ready:\n${logs}`);

  const health = await request("/health");
  const root = await request("/");
  assert.equal(health.status, 200);
  assert.equal(root.status, health.status);
  assert.equal(await root.text(), await health.clone().text());
  assert.deepEqual(await health.json(), { success: true, status: "ok" });
  console.log("✓ / and /health return identical health responses");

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
  assert.ok(html.includes('"Authorization":"Bearer " + apiKeyInput.value.trim()'));
  assert.equal((await request("/wrong-key")).status, 404);
  assert.equal((await request("/apike")).status, 404);
  assert.equal((await request("/key/extra")).status, 404);
  console.log("✓ only the exact API_KEY path opens docs; /apikey and other paths return 404");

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
      const response = await fetch(`${noKeyBase}/health`);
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
