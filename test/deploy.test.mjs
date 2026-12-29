import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const unitDir = join(root, "deploy", "systemd");
const probeScript = join(root, "scripts", "health-probe.mjs");

function parseUnit(text, label) {
  const sections = {};
  let current = null;
  const lines = text.split(/\r?\n/);
  lines.forEach((rawLine, index) => {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith(";")) return;
    if (line.startsWith("[") && line.endsWith("]")) {
      current = line.slice(1, -1);
      sections[current] ??= [];
      return;
    }
    const equals = line.indexOf("=");
    assert.ok(equals > 0, `${label}:${index + 1}: expected key=value, got ${line}`);
    assert.ok(current, `${label}:${index + 1}: entry outside a section`);
    sections[current].push({ key: line.slice(0, equals).trim(), value: line.slice(equals + 1).trim() });
  });
  return sections;
}

function values(sections, section, key) {
  return (sections[section] ?? []).filter((entry) => entry.key === key).map((entry) => entry.value);
}

function read(relativePath) {
  return readFileSync(join(root, relativePath), "utf8");
}

test("towerrpg.service is a valid systemd user unit with the home-host environment", () => {
  const text = read("deploy/systemd/towerrpg.service");
  assert.ok(!/[^\x00-\x7F]/.test(text), "unit file must be ASCII");
  const unit = parseUnit(text, "towerrpg.service");

  assert.ok(values(unit, "Unit", "Description").length === 1, "Description is set");
  assert.deepEqual(values(unit, "Service", "Type"), ["simple"]);
  assert.deepEqual(values(unit, "Service", "WorkingDirectory"), ["%h/towerrpg"]);

  const environment = values(unit, "Service", "Environment");
  assert.ok(environment.includes("TOWER_RPG_HOST=0.0.0.0"), "TOWER_RPG_HOST=0.0.0.0");
  assert.ok(environment.includes("TOWER_RPG_PORT=8788"), "TOWER_RPG_PORT=8788");
  assert.ok(environment.includes("TOWER_RPG_STATE_DIR=%h/.local/share/towerrpg"), "state dir under ~/.local/share/towerrpg");
  assert.ok(environment.includes("TOWER_RPG_DIST_DIR=%h/towerrpg/dist"), "dist dir under ~/towerrpg/dist");
  assert.ok(
    environment.some((entry) => entry.startsWith("TOWER_RPG_RELEASE=")),
    "TOWER_RPG_RELEASE default is set",
  );
  assert.deepEqual(
    values(unit, "Service", "EnvironmentFile"),
    ["-%h/.config/towerrpg/towerrpg.env"],
    "optional operator override file",
  );

  const execStart = values(unit, "Service", "ExecStart");
  assert.equal(execStart.length, 1);
  assert.match(
    execStart[0],
    /^\/usr\/bin\/env node --import tsx src\/server\/main\.mjs$/,
    "ExecStart runs the built app entry through tsx",
  );
  assert.deepEqual(values(unit, "Service", "Restart"), ["on-failure"]);
  const restartSec = values(unit, "Service", "RestartSec");
  assert.equal(restartSec.length, 1);
  assert.match(restartSec[0], /^\d+$/, "RestartSec is an integer number of seconds");
  assert.ok(Number(restartSec[0]) > 0, "RestartSec delays restart");
  assert.deepEqual(values(unit, "Install", "WantedBy"), ["default.target"]);
});

test("health probe systemd service and timer run scripts/health-probe.mjs every minute", () => {
  const serviceText = read("deploy/systemd/towerrpg-health.service");
  assert.ok(!/[^\x00-\x7F]/.test(serviceText), "health service must be ASCII");
  const service = parseUnit(serviceText, "towerrpg-health.service");
  assert.deepEqual(values(service, "Service", "Type"), ["oneshot"]);
  assert.deepEqual(values(service, "Service", "WorkingDirectory"), ["%h/towerrpg"]);
  const execStart = values(service, "Service", "ExecStart");
  assert.equal(execStart.length, 1);
  assert.match(execStart[0], /^\/usr\/bin\/env node scripts\/health-probe\.mjs /);
  assert.ok(execStart[0].includes("--url http://127.0.0.1:8788/healthz"));
  assert.ok(execStart[0].includes("--state-file %h/.local/share/towerrpg/health-probe.json"));
  assert.ok(execStart[0].includes("--fail-threshold 2"));

  const timerText = read("deploy/systemd/towerrpg-health.timer");
  assert.ok(!/[^\x00-\x7F]/.test(timerText), "health timer must be ASCII");
  const timer = parseUnit(timerText, "towerrpg-health.timer");
  assert.deepEqual(values(timer, "Timer", "OnUnitActiveSec"), ["60s"]);
  assert.deepEqual(values(timer, "Install", "WantedBy"), ["timers.target"]);
});

test("systemd-analyze verify accepts the versioned unit files when available", async (t) => {
  const files = [
    join(unitDir, "towerrpg.service"),
    join(unitDir, "towerrpg-health.service"),
    join(unitDir, "towerrpg-health.timer"),
  ];
  try {
    await execFileAsync("systemd-analyze", ["verify", ...files]);
  } catch (error) {
    if (error && error.code === "ENOENT") {
      t.skip("systemd-analyze is not installed");
      return;
    }
    assert.fail(`systemd-analyze verify failed: ${error.stderr || error.message}`);
  }
});

test("deploy env template documents overrides without committing secrets", () => {
  const text = read("deploy/towerrpg.env.example");
  assert.ok(!/[^\x00-\x7F]/.test(text), "env template must be ASCII");
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    assert.match(trimmed, /^TOWER_RPG_[A-Z_]+=/, `active line must be a TOWER_RPG_* override: ${trimmed}`);
    assert.ok(!/token|secret|password|private key/i.test(trimmed), `no secret value committed: ${trimmed}`);
  }
  for (const key of [
    "TOWER_RPG_RELEASE",
    "TOWER_RPG_HOST",
    "TOWER_RPG_PORT",
    "TOWER_RPG_STATE_DIR",
    "TOWER_RPG_DIST_DIR",
  ]) {
    assert.ok(text.includes(key), `env template documents ${key}`);
  }
});

test("DEPLOY.md and RUNBOOK.md document concrete install, release, rollback, access and recovery steps", () => {
  const deploy = read("docs/DEPLOY.md");
  const runbook = read("docs/RUNBOOK.md");
  assert.ok(!/[^\x00-\x7F]/.test(deploy), "DEPLOY.md is ASCII");
  assert.ok(!/[^\x00-\x7F]/.test(runbook), "RUNBOOK.md is ASCII");

  for (const needle of [
    "deploy/systemd/towerrpg.service",
    "loginctl enable-linger",
    "systemctl --user daemon-reload",
    "systemctl --user enable --now towerrpg.service",
    "systemctl --user enable --now towerrpg-health.timer",
    "systemctl --user restart towerrpg",
    "journalctl --user -u towerrpg",
    "git -C ~/towerrpg checkout",
    "npm ci && npm run build",
    "TOWER_RPG_RELEASE",
    "~/.local/share/towerrpg",
    "curl -fsS http://127.0.0.1:8788/healthz",
    "http://<lan-ip>:8788",
    "tailscale serve --bg http://127.0.0.1:8788",
    "https://<host>.<tailnet>.ts.net",
    "npm run verify:deploy",
    "npm run soak:lan",
    "systemd-analyze verify",
    "docs/RUNBOOK.md",
    "Phase 3 slice 2",
  ]) {
    assert.ok(deploy.includes(needle), `DEPLOY.md missing: ${needle}`);
  }

  for (const needle of [
    "journalctl --user -u towerrpg",
    "journalctl --user -u towerrpg-health",
    "scripts/health-probe.mjs",
    "state.json.corrupt-",
    "Corrupt-store quarantine recovery",
    "/healthz",
    "loginctl enable-linger",
    "tailscale serve",
    "Phase 3 slice 2",
    "backup/restore",
  ]) {
    assert.ok(runbook.includes(needle), `RUNBOOK.md missing: ${needle}`);
  }
});

test("storage decision keeps the durable JSON store with Node 18 rationale and invariants", () => {
  const contract = read("docs/API-CONTRACT.md");
  const persistence = read("notes/SAVE-PERSISTENCE.md");
  const deploy = read("docs/DEPLOY.md");
  for (const text of [contract, persistence, deploy]) {
    assert.match(text, /keep the durable JSON store/i);
  }
  assert.ok(contract.includes("Phase 3 slice 1 storage decision"));
  assert.ok(contract.includes("node:sqlite"));
  assert.ok(contract.includes("Node 18.19.1"));
  assert.ok(persistence.includes("node:sqlite"));
  assert.ok(persistence.includes("Node 18.19.1"));
  for (const invariant of ["SHA-256", "server-issued", "monotonic", "idempotency", "telemetry"]) {
    assert.ok(contract.toLowerCase().includes(invariant.toLowerCase()), `contract decision preserves ${invariant}`);
    assert.ok(persistence.toLowerCase().includes(invariant.toLowerCase()), `persistence decision preserves ${invariant}`);
  }
  assert.ok(persistence.includes("Phase 3 slice 2"), "points backup/restore to gated slice 2");
});

async function runProbe(args) {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [probeScript, ...args], { timeout: 15_000 });
    return { code: 0, stdout, stderr };
  } catch (error) {
    return {
      code: typeof error.code === "number" ? error.code : 1,
      stdout: error.stdout ?? "",
      stderr: error.stderr ?? "",
    };
  }
}

test("health-probe script warns once, alerts after two consecutive failures, and resets on recovery", async () => {
  const dir = mkdtempSync(join(tmpdir(), "towerrpg-health-test-"));
  let mode = "ok";
  const server = createServer((req, res) => {
    const send = (status, body) => {
      const payload = JSON.stringify(body);
      res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(payload) });
      res.end(payload);
    };
    if (req.url === "/slow") {
      setTimeout(() => send(200, { status: "ok", db: "ok", disk_free_mb: 2048 }), 200);
      return;
    }
    if (mode === "ok") {
      send(200, { status: "ok", version: "0.1.0", release: "test", db: "ok", disk_free_mb: 2048 });
    } else if (mode === "degraded") {
      send(503, { status: "degraded", version: "0.1.0", release: "test", db: "ok", disk_free_mb: 2048 });
    } else if (mode === "bad-db") {
      send(503, { status: "degraded", version: "0.1.0", release: "test", db: "error", disk_free_mb: 2048 });
    } else {
      send(200, { status: "ok", version: "0.1.0", release: "test", db: "ok", disk_free_mb: 50 });
    }
  });
  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const port = server.address().port;
  const url = `http://127.0.0.1:${port}/healthz`;
  const stateFile = join(dir, "health-probe.json");
  const args = ["--url", url, "--state-file", stateFile, "--fail-threshold", "2", "--timeout-ms", "1000"];
  try {
    let run = await runProbe(args);
    assert.equal(run.code, 0);
    let result = JSON.parse(run.stdout.trim());
    assert.equal(result.ok, true);
    assert.equal(result.alert, false);
    assert.equal(result.consecutiveFailures, 0);
    assert.equal(result.httpStatus, 200);
    assert.equal(result.health.status, "ok");
    assert.equal(JSON.parse(readFileSync(stateFile, "utf8")).lastOk, true);

    mode = "degraded";
    run = await runProbe(args);
    assert.equal(run.code, 0, "first failure is a warning, not an alert");
    result = JSON.parse(run.stdout.trim());
    assert.equal(result.ok, false);
    assert.equal(result.alert, false);
    assert.equal(result.consecutiveFailures, 1);
    assert.equal(result.httpStatus, 503);
    assert.match(run.stderr, /warning 1\/2 probe failure/);

    run = await runProbe(args);
    assert.equal(run.code, 1, "second consecutive failure alerts");
    result = JSON.parse(run.stdout.trim());
    assert.equal(result.alert, true);
    assert.equal(result.consecutiveFailures, 2);
    assert.match(run.stderr, /ALERT 2 consecutive probe failures/);
    const persisted = JSON.parse(readFileSync(stateFile, "utf8"));
    assert.equal(persisted.consecutiveFailures, 2);
    assert.equal(persisted.alert, true);

    mode = "ok";
    run = await runProbe(args);
    assert.equal(run.code, 0);
    result = JSON.parse(run.stdout.trim());
    assert.equal(result.ok, true);
    assert.equal(result.alert, false);
    assert.equal(result.consecutiveFailures, 0, "healthy probe resets consecutive failures");

    mode = "bad-db";
    run = await runProbe(args);
    assert.equal(run.code, 0);
    result = JSON.parse(run.stdout.trim());
    assert.equal(result.ok, false);
    assert.equal(result.consecutiveFailures, 1);
    assert.match(result.error, /health degraded/);
    mode = "ok";
    run = await runProbe(args);
    assert.equal(run.code, 0);

    mode = "low-disk";
    run = await runProbe(args);
    assert.equal(run.code, 0);
    result = JSON.parse(run.stdout.trim());
    assert.equal(result.ok, false);
    assert.match(result.error, /disk_free_mb 50 below 100/);
    mode = "ok";
    run = await runProbe(args);
    assert.equal(run.code, 0);

    const slow = await runProbe([
      "--url",
      `http://127.0.0.1:${port}/slow`,
      "--timeout-ms",
      "50",
      "--fail-threshold",
      "2",
    ]);
    assert.equal(slow.code, 0);
    const slowResult = JSON.parse(slow.stdout.trim());
    assert.equal(slowResult.ok, false);
    assert.match(slowResult.error, /timeout after 50ms/);
  } finally {
    if (typeof server.closeAllConnections === "function") server.closeAllConnections();
    await new Promise((resolveClose) => server.close(resolveClose));
  }

  try {
    let run = await runProbe(args);
    assert.equal(run.code, 0);
    let result = JSON.parse(run.stdout.trim());
    assert.equal(result.ok, false);
    assert.equal(result.httpStatus, null);
    assert.ok(result.error, "unreachable service reports an error");
    assert.equal(result.consecutiveFailures, 1);

    run = await runProbe(args);
    assert.equal(run.code, 1);
    result = JSON.parse(run.stdout.trim());
    assert.equal(result.alert, true);
    assert.equal(result.consecutiveFailures, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("health-probe script rejects bad arguments with exit code 2", async () => {
  const run = await runProbe(["--fail-threshold", "0"]);
  assert.equal(run.code, 2);
  assert.match(run.stderr, /--fail-threshold must be a positive integer/);
});

test("deploy artifacts referenced by docs exist", () => {
  for (const relative of [
    "deploy/systemd/towerrpg.service",
    "deploy/systemd/towerrpg-health.service",
    "deploy/systemd/towerrpg-health.timer",
    "deploy/towerrpg.env.example",
    "docs/DEPLOY.md",
    "docs/RUNBOOK.md",
    "scripts/health-probe.mjs",
    "scripts/verify-deploy.mjs",
    "scripts/soak-lan.mjs",
  ]) {
    assert.ok(existsSync(join(root, relative)), `${relative} exists`);
  }
});
