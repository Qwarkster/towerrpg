#!/usr/bin/env node
// Smoke check for the systemd-unit environment: starts src/server/main.mjs with the unit's
// five TOWER_RPG_* variables (ephemeral port, temp state dir, built dist/ and a release
// marker), asserts /healthz 200, built dist/ serving, SHA-256-only state, graceful SIGTERM.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const entry = join(root, "src/server/main.mjs");
const distDir = join(root, "dist");
const release = "verify-deploy";
const checks = [];

function assert(condition, message) {
  if (!condition) throw new Error(message);
  checks.push(message);
}

function startService(stateDir) {
  return new Promise((resolveStart, rejectStart) => {
    const child = spawn(process.execPath, ["--import", "tsx", entry], {
      cwd: root,
      env: {
        ...process.env,
        TOWER_RPG_HOST: "0.0.0.0",
        TOWER_RPG_PORT: "0",
        TOWER_RPG_STATE_DIR: stateDir,
        TOWER_RPG_DIST_DIR: distDir,
        TOWER_RPG_RELEASE: release,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    let settled = false;
    const onData = (chunk) => {
      output += chunk.toString("utf8");
      const match = /listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(output);
      if (!settled && match) {
        settled = true;
        resolveStart({ child, url: match[1], output: () => output });
      }
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.once("exit", (code) => {
      if (!settled) rejectStart(new Error(`service exited early (${code}): ${output}`));
    });
    child.once("error", (error) => {
      if (!settled) rejectStart(error);
    });
  });
}

function stopService(service) {
  return new Promise((resolveStop) => {
    if (!service || service.child.exitCode !== null) {
      resolveStop(service?.child.exitCode ?? 0);
      return;
    }
    const timer = setTimeout(() => service.child.kill("SIGKILL"), 5000);
    service.child.once("exit", (code) => {
      clearTimeout(timer);
      resolveStop(code);
    });
    service.child.kill("SIGTERM");
  });
}

async function main() {
  assert(existsSync(join(distDir, "index.html")), "dist/index.html exists (run npm run build first)");
  assert(existsSync(join(distDir, "sw.js")), "dist/sw.js exists (npm run build runs inject-sw)");

  const stateDir = mkdtempSync(join(tmpdir(), "towerrpg-deploy-"));
  let service = null;
  let result = null;
  try {
    service = await startService(stateDir);

    const healthResponse = await fetch(`${service.url}/healthz`);
    const health = await healthResponse.json();
    assert(healthResponse.status === 200, "/healthz returns 200");
    assert(health.status === "ok" && health.db === "ok", "/healthz reports status ok and db ok");
    assert(health.release === release, "/healthz reports the TOWER_RPG_RELEASE marker");
    assert(typeof health.disk_free_mb === "number" && health.disk_free_mb >= 100, "/healthz reports disk_free_mb >= 100");
    assert(typeof health.version === "string" && health.version.length > 0, "/healthz reports a service version");

    const indexResponse = await fetch(`${service.url}/`);
    const indexHtml = await indexResponse.text();
    assert(indexResponse.status === 200, "GET / returns 200");
    assert(typeof indexHtml === "string" && indexHtml.includes("<title>TowerRPG</title>"), "GET / serves the built dist/ index.html");
    assert((indexResponse.headers.get("content-type") ?? "").startsWith("text/html"), "GET / content-type is text/html");

    const swResponse = await fetch(`${service.url}/sw.js`);
    await swResponse.arrayBuffer();
    assert(swResponse.status === 200, "GET /sw.js returns 200 from the built dist/");

    const guestResponse = await fetch(`${service.url}/api/auth/guest`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName: "DeploySmoke" }),
    });
    const guest = await guestResponse.json();
    assert(guestResponse.status === 201, "POST /api/auth/guest returns 201");
    const token = guest.session.token;
    assert(/^[a-f0-9]{64}$/.test(token), "guest token is 64 lowercase hex characters");

    const stateFile = join(stateDir, "state.json");
    assert(existsSync(stateFile), "state.json is created in TOWER_RPG_STATE_DIR");
    const stateRaw = readFileSync(stateFile, "utf8");
    const state = JSON.parse(stateRaw);
    const mode = statSync(stateFile).mode & 0o777;
    assert(mode === 0o600, "state.json is written with mode 0600");
    const tokenHash = createHash("sha256").update(token).digest("hex");
    assert(!stateRaw.includes(token), "state.json stores no raw bearer token");
    assert(state.sessions.some((session) => session.tokenHash === tokenHash), "state.json stores the SHA-256 token hash");

    const exitCode = await stopService(service);
    service = null;
    assert(exitCode === 0, "service exits 0 on SIGTERM");

    result = { ok: true, check: "deploy smoke (/healthz + dist + state)", release, checks, health, stateFileMode: "600" };
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.log(JSON.stringify({ ok: false, check: "deploy smoke (/healthz + dist + state)", checks, error: message }, null, 2));
    process.exitCode = 1;
  } finally {
    if (service) await stopService(service);
    rmSync(stateDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(`[verify-deploy] ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  process.exitCode = 1;
});
