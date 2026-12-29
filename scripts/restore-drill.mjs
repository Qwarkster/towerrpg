#!/usr/bin/env node
// Timed restore drill for TowerRPG backups.
// Seeded mode (default): boots the real service on a scratch state dir, creates a guest,
// save, boost/claim idempotency records and telemetry, runs the real backup script, restores
// the encrypted archive into a fresh scratch state dir, boots the service on it and verifies
// the restored profiles/sessions/idempotency/telemetry through the HTTP API. Records the
// measured restore/boot/total times. Archive mode (--archive/--latest): runs the same timed
// restore and boot against an existing production-style archive (no bearer token is stored in
// an archive, so archive mode verifies state integrity, counts and /healthz only).
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";

import { parseDurableState, DURABLE_STATE_FILENAME } from "../src/server/store.ts";
import { alertOptionsFromEnv, recordAlert } from "./lib/alerts.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BACKUP_SCRIPT = join(ROOT, "scripts", "backup-state.mjs");
const SERVICE_ENTRY = join(ROOT, "src", "server", "main.mjs");
const DIST_DIR = join(ROOT, "dist");
const ARCHIVE_PREFIX = "towerrpg-state-";
const ARCHIVE_SUFFIX = ".trpgbak";
const DRILL_RELEASE = "restore-drill";

function printHelp() {
  console.log(
    [
      "Usage: node --import tsx scripts/restore-drill.mjs [options]",
      "",
      "Default (seeded) mode creates a scratch fixture through the real service and API, runs the",
      "real backup for the fixture, then times and verifies its restore end to end.",
      "",
      "Options:",
      "  --archive <file>        drill an existing archive instead of the seeded fixture",
      "  --latest               drill the newest archive in --backup-dir",
      "  --key-file <path>       key for --archive/--latest (default env TOWER_RPG_BACKUP_KEY_FILE or ~/.config/towerrpg/backup.key)",
      "  --backup-dir <dir>      primary archive dir for --latest (default env TOWER_RPG_BACKUP_DIR or ~/.local/share/towerrpg-backups)",
      "  --secondary-dir <dir>   second location for seeded mode (default env TOWER_RPG_BACKUP_SECONDARY_DIR or ~/towerrpg-backups-mirror)",
      "  --out <file>            write the result JSON to this file",
      "  --keep-scratch          keep the scratch dirs for inspection",
      "  --alert-dir <dir>       alert JSON dir on failure (default env TOWER_RPG_ALERT_DIR)",
      "  --alert-journal <file>  alert JSONL spool on failure (default env TOWER_RPG_ALERT_JOURNAL)",
      "  --alert-command <cmd>   alert hook command on failure (default env TOWER_RPG_ALERT_COMMAND)",
      "  --help                  show this help",
    ].join("\n"),
  );
}

function parseArgs(argv) {
  const home = homedir();
  const options = {
    help: false,
    archive: null,
    latest: false,
    keyFile: resolve(process.env.TOWER_RPG_BACKUP_KEY_FILE ?? join(home, ".config", "towerrpg", "backup.key")),
    backupDir: resolve(process.env.TOWER_RPG_BACKUP_DIR ?? join(home, ".local", "share", "towerrpg-backups")),
    secondaryDir: resolve(process.env.TOWER_RPG_BACKUP_SECONDARY_DIR ?? join(home, "towerrpg-backups-mirror")),
    out: null,
    keepScratch: false,
    alert: alertOptionsFromEnv(),
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = () => {
      if (index + 1 >= argv.length) throw new Error(`missing value for ${arg}`);
      index += 1;
      return argv[index];
    };
    if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--archive") options.archive = resolve(next());
    else if (arg === "--latest") options.latest = true;
    else if (arg === "--key-file") options.keyFile = resolve(next());
    else if (arg === "--backup-dir") options.backupDir = resolve(next());
    else if (arg === "--secondary-dir") options.secondaryDir = resolve(next());
    else if (arg === "--out") options.out = resolve(next());
    else if (arg === "--keep-scratch") options.keepScratch = true;
    else if (arg === "--alert-dir") options.alert.alertDir = next();
    else if (arg === "--alert-journal") options.alert.alertJournal = next();
    else if (arg === "--alert-command") options.alert.alertCommand = next();
    else throw new Error(`unknown argument: ${arg}`);
  }
  return options;
}

function roundMs(value) {
  return Math.round(value * 100) / 100;
}

function sha256Hex(data) {
  return createHash("sha256").update(data).digest("hex");
}

function assertCheck(checks, condition, message) {
  if (!condition) throw new Error(`check failed: ${message}`);
  checks.push(message);
}

function runBackupScript(args) {
  return new Promise((resolveRun, rejectRun) => {
    execFile(
      process.execPath,
      ["--import", "tsx", BACKUP_SCRIPT, ...args],
      { cwd: ROOT, timeout: 30_000, maxBuffer: 4 * 1024 * 1024, env: { ...process.env } },
      (error, stdout, stderr) => {
        if (error) {
          const detail = [stderr.trim(), stdout.trim()].filter(Boolean).join(" | ");
          rejectRun(new Error(`backup-state ${args[0]} failed: ${detail || error.message}`));
          return;
        }
        try {
          resolveRun(JSON.parse(stdout.trim()));
        } catch {
          rejectRun(new Error(`backup-state ${args[0]} returned non-JSON stdout: ${stdout.slice(0, 400)}`));
        }
      },
    );
  });
}

function startService(stateDir, release) {
  return new Promise((resolveStart, rejectStart) => {
    const child = spawn(process.execPath, ["--import", "tsx", SERVICE_ENTRY], {
      cwd: ROOT,
      env: {
        ...process.env,
        TOWER_RPG_HOST: "127.0.0.1",
        TOWER_RPG_PORT: "0",
        TOWER_RPG_STATE_DIR: stateDir,
        TOWER_RPG_DIST_DIR: DIST_DIR,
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
      if (!settled) rejectStart(new Error(`service exited early (${String(code)}): ${output}`));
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

async function httpJson(url, init) {
  const response = await fetch(url, init);
  const text = await response.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  return { status: response.status, headers: response.headers, body };
}

function authHeaders(token, extra = {}) {
  return { authorization: `Bearer ${token}`, ...extra };
}

function countTelemetry(state) {
  let batches = 0;
  let events = 0;
  for (const entry of state.telemetry) {
    batches += entry.batches.length;
    for (const batch of entry.batches) events += batch.events.length;
  }
  return { batches, events };
}

function stateCounts(state) {
  return {
    profiles: state.profiles.length,
    sessions: state.sessions.length,
    idempotencyEntries: state.idempotency.length,
    ...countTelemetry(state),
  };
}

function latestArchivePath(backupDir) {
  if (!existsSync(backupDir)) throw new Error(`backup dir does not exist: ${backupDir}`);
  const names = readdirSync(backupDir)
    .filter((name) => name.startsWith(ARCHIVE_PREFIX) && name.endsWith(ARCHIVE_SUFFIX))
    .sort()
    .reverse();
  if (names.length === 0) throw new Error(`no ${ARCHIVE_PREFIX}*${ARCHIVE_SUFFIX} archive found in ${backupDir}`);
  return join(backupDir, names[0]);
}

async function seedFixture(seedDir) {
  const service = await startService(seedDir, DRILL_RELEASE);
  try {
    const guest = await httpJson(`${service.url}/api/auth/guest`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName: "DrillKeeper", archetype: "Ember Warden" }),
    });
    if (guest.status !== 201) throw new Error(`seed guest failed: ${guest.status} ${JSON.stringify(guest.body)}`);
    const token = guest.body.session.token;
    const profileId = guest.body.profile.id;

    const save = await httpJson(`${service.url}/api/save`, {
      method: "PUT",
      headers: authHeaders(token, { "content-type": "application/json" }),
      body: JSON.stringify({
        schemaVersion: 1,
        baseSequence: 0,
        progress: { floorCleared: 1 },
        resources: { gold: 500, emberShards: 6, gems: 1 },
        settings: { textScale: 125, colorblind: "deuteranopia", highContrast: true, audio: { master: 0.4, music: 0.3, sfx: 0.5 } },
      }),
    });
    if (save.status !== 200) throw new Error(`seed save failed: ${save.status} ${JSON.stringify(save.body)}`);

    const boost = await httpJson(`${service.url}/api/idle/boost`, {
      method: "POST",
      headers: authHeaders(token, { "content-type": "application/json", "idempotency-key": "drill-boost-1" }),
      body: JSON.stringify({ idempotencyKey: "drill-boost-1" }),
    });
    if (boost.status !== 200) throw new Error(`seed boost failed: ${boost.status} ${JSON.stringify(boost.body)}`);

    const claim = await httpJson(`${service.url}/api/idle/claim`, {
      method: "POST",
      headers: authHeaders(token, { "content-type": "application/json", "idempotency-key": "drill-claim-1" }),
      body: JSON.stringify({ idempotencyKey: "drill-claim-1" }),
    });
    if (claim.status !== 200) throw new Error(`seed claim failed: ${claim.status} ${JSON.stringify(claim.body)}`);

    const telemetry = await httpJson(`${service.url}/api/telemetry`, {
      method: "POST",
      headers: authHeaders(token, { "content-type": "application/json" }),
      body: JSON.stringify({
        schemaVersion: 1,
        events: [
          { name: "app_load", value: 1234 },
          { name: "idle_claim", value: claim.body.claim?.appliedMs ?? 0 },
        ],
      }),
    });
    if (telemetry.status !== 202) {
      throw new Error(`seed telemetry failed: ${telemetry.status} ${JSON.stringify(telemetry.body)}`);
    }

    const saved = await httpJson(`${service.url}/api/save`, { headers: authHeaders(token) });
    if (saved.status !== 200) throw new Error(`seed save read failed: ${saved.status}`);

    return {
      token,
      profileId,
      expectedSave: saved.body.save,
      expectedSequence: saved.body.serverSequence,
      expectedBoostBody: boost.body,
      expectedClaimBody: claim.body,
    };
  } finally {
    const code = await stopService(service);
    if (code !== 0) throw new Error(`seed service exited with code ${String(code)}`);
  }
}

function writeResult(options, result) {
  if (!options.out) return;
  mkdirSync(dirname(options.out), { recursive: true });
  writeFileSync(options.out, `${JSON.stringify(result, null, 2)}\n`);
}

async function runSeededDrill(options) {
  const scratchRoot = mkdtempSync(join(tmpdir(), "towerrpg-restore-drill-"));
  const seedDir = join(scratchRoot, "seed-state");
  const scratchStateDir = join(scratchRoot, "restored-state");
  const backupDir = join(scratchRoot, "backup-primary");
  const secondaryDir = join(scratchRoot, "backup-secondary");
  const keyFile = join(scratchRoot, "backup.key");
  let service = null;
  try {
    await runBackupScript(["init-key", "--key-file", keyFile]);
    const keyCheck = statSync(keyFile).mode & 0o777;
    const checks = [];
    assertCheck(checks, keyCheck === 0o600, "generated backup key file mode is 0600");

    const seed = await seedFixture(seedDir);
    const seedRaw = readFileSync(join(seedDir, DURABLE_STATE_FILENAME), "utf8");
    const seedParsed = parseDurableState(seedRaw);
    if (!seedParsed.ok) throw new Error(`seed state invalid: ${seedParsed.issues.join("; ")}`);
    const expectedCounts = stateCounts(seedParsed.state);
    assertCheck(checks, expectedCounts.profiles >= 1, `fixture profiles created (${expectedCounts.profiles})`);
    assertCheck(checks, expectedCounts.sessions >= 1, `fixture sessions created (${expectedCounts.sessions})`);
    assertCheck(checks, expectedCounts.idempotencyEntries >= 2, `fixture idempotency records created (${expectedCounts.idempotencyEntries})`);
    assertCheck(checks, expectedCounts.batches >= 1 && expectedCounts.events >= 2, `fixture telemetry stored (${expectedCounts.batches} batches, ${expectedCounts.events} events)`);

    const backup = await runBackupScript([
      "backup",
      "--state-dir", seedDir,
      "--key-file", keyFile,
      "--backup-dir", backupDir,
      "--secondary-dir", secondaryDir,
      "--keep", "3",
    ]);
    assertCheck(checks, backup.ok === true && backup.secondaryVerified === true, "encrypted archive written and verified in both locations");
    assertCheck(checks, backup.archiveSha256 === sha256Hex(readFileSync(backup.archivePath)), "primary archive SHA-256 matches backup output");
    const archiveBuffer = readFileSync(backup.archivePath);
    assertCheck(checks, !archiveBuffer.includes(Buffer.from("DrillKeeper")), "archive ciphertext does not expose the profile name");
    assertCheck(checks, !archiveBuffer.includes(Buffer.from("towerrpg.state")), "archive ciphertext does not expose the state JSON");

    const restoreStarted = performance.now();
    const restored = await runBackupScript([
      "restore",
      "--archive", backup.archivePath,
      "--key-file", keyFile,
      "--out", scratchStateDir,
    ]);
    const restoreMs = roundMs(performance.now() - restoreStarted);
    assertCheck(checks, typeof restoreMs === "number" && restoreMs >= 0, "restore duration measured");
    assertCheck(checks, restored.ok === true, "restore command succeeded");
    assertCheck(checks, restored.restoredSha256 === backup.snapshotSha256, "restored state.json matches the backup snapshot SHA-256");
    assertCheck(checks, (statSync(restored.stateFile).mode & 0o777) === 0o600, "restored state.json mode is 0600");

    const restoredRaw = readFileSync(restored.stateFile, "utf8");
    const restoredParsed = parseDurableState(restoredRaw);
    if (!restoredParsed.ok) throw new Error(`restored state invalid: ${restoredParsed.issues.join("; ")}`);
    const restoredCounts = stateCounts(restoredParsed.state);
    assertCheck(checks, restoredCounts.profiles === expectedCounts.profiles, `profiles restored (${restoredCounts.profiles})`);
    assertCheck(checks, restoredCounts.sessions === expectedCounts.sessions, `sessions restored (${restoredCounts.sessions})`);
    assertCheck(checks, restoredCounts.idempotencyEntries === expectedCounts.idempotencyEntries, `idempotency records restored (${restoredCounts.idempotencyEntries})`);
    assertCheck(checks, restoredCounts.batches === expectedCounts.batches && restoredCounts.events === expectedCounts.events, `telemetry restored (${restoredCounts.batches} batches, ${restoredCounts.events} events)`);
    assertCheck(checks, !restoredRaw.includes(seed.token), "restored state stores no raw bearer token");

    service = await startService(scratchStateDir, DRILL_RELEASE);
    const bootStarted = performance.now();
    const health = await httpJson(`${service.url}/healthz`);
    if (health.status !== 200 || health.body?.status !== "ok" || health.body?.db !== "ok") {
      throw new Error(`restored service health check failed: ${health.status} ${JSON.stringify(health.body)}`);
    }
    const bootMs = roundMs(performance.now() - bootStarted);
    assertCheck(checks, health.body.release === DRILL_RELEASE, "service boots on restored state with /healthz 200 ok");

    const verifyStarted = performance.now();
    const session = await httpJson(`${service.url}/api/auth/session`, { headers: authHeaders(seed.token) });
    assertCheck(checks, session.status === 200 && session.body?.profile?.id === seed.profileId, "bearer session authenticated after restore");

    const save = await httpJson(`${service.url}/api/save`, { headers: authHeaders(seed.token) });
    assertCheck(
      checks,
      save.status === 200
        && save.body?.serverSequence === seed.expectedSequence
        && JSON.stringify(save.body?.save) === JSON.stringify(seed.expectedSave),
      "GET /api/save matches the pre-backup save and serverSequence",
    );

    const boostReplay = await httpJson(`${service.url}/api/idle/boost`, {
      method: "POST",
      headers: authHeaders(seed.token, { "content-type": "application/json", "idempotency-key": "drill-boost-1" }),
      body: JSON.stringify({ idempotencyKey: "drill-boost-1" }),
    });
    assertCheck(
      checks,
      boostReplay.status === 200
        && boostReplay.headers.get("idempotency-replayed") === "true"
        && JSON.stringify(boostReplay.body) === JSON.stringify(seed.expectedBoostBody),
      "boost idempotency replay returns the stored response (Idempotency-Replayed: true)",
    );

    const claimReplay = await httpJson(`${service.url}/api/idle/claim`, {
      method: "POST",
      headers: authHeaders(seed.token, { "content-type": "application/json", "idempotency-key": "drill-claim-1" }),
      body: JSON.stringify({ idempotencyKey: "drill-claim-1" }),
    });
    assertCheck(
      checks,
      claimReplay.status === 200
        && claimReplay.headers.get("idempotency-replayed") === "true"
        && JSON.stringify(claimReplay.body) === JSON.stringify(seed.expectedClaimBody),
      "claim idempotency replay returns the stored response (Idempotency-Replayed: true)",
    );

    const corruptFiles = readdirSync(scratchStateDir).filter((name) => name.includes(".corrupt-"));
    assertCheck(checks, corruptFiles.length === 0, "no corrupt quarantine file after boot");
    const verifyMs = roundMs(performance.now() - verifyStarted);
    const totalMs = roundMs(performance.now() - restoreStarted);

    const serviceExit = await stopService(service);
    service = null;
    assertCheck(checks, serviceExit === 0, "service exits 0 on SIGTERM after verification");

    const result = {
      ok: true,
      mode: "seeded",
      measuredAt: new Date().toISOString(),
      environment: { node: process.version, platform: process.platform, arch: process.arch },
      timings: { restoreMs, bootMs, verifyMs, totalMs },
      archive: {
        name: backup.archiveName,
        sha256: backup.archiveSha256,
        bytes: backup.archiveBytes,
        secondaryVerified: backup.secondaryVerified,
      },
      counts: backup.counts,
      checks,
    };
    writeResult(options, result);
    return result;
  } finally {
    if (service) await stopService(service);
    if (!options.keepScratch) rmSync(scratchRoot, { recursive: true, force: true });
  }
}

async function runArchiveDrill(options) {
  const scratchRoot = mkdtempSync(join(tmpdir(), "towerrpg-restore-drill-"));
  const scratchStateDir = join(scratchRoot, "restored-state");
  let service = null;
  try {
    const archivePath = options.archive ?? latestArchivePath(options.backupDir);
    const checks = [];
    const verify = await runBackupScript(["verify", "--archive", archivePath, "--key-file", options.keyFile]);
    assertCheck(checks, verify.ok === true, "archive decrypts and validates (AES-256-GCM + scrypt)");
    const archiveSha256 = sha256Hex(readFileSync(archivePath));
    assertCheck(checks, verify.archiveSha256 === archiveSha256, "archive SHA-256 matches verify output");

    const restoreStarted = performance.now();
    const restored = await runBackupScript([
      "restore",
      "--archive", archivePath,
      "--key-file", options.keyFile,
      "--out", scratchStateDir,
    ]);
    const restoreMs = roundMs(performance.now() - restoreStarted);
    assertCheck(checks, restored.ok === true, "restore command succeeded");
    assertCheck(checks, restored.restoredSha256 === verify.plaintextSha256, "restored state SHA-256 matches the archive payload");
    assertCheck(checks, JSON.stringify(restored.counts) === JSON.stringify(verify.counts), "restored counts match archive metadata");
    assertCheck(checks, (statSync(restored.stateFile).mode & 0o777) === 0o600, "restored state.json mode is 0600");
    const parsed = parseDurableState(readFileSync(restored.stateFile, "utf8"));
    if (!parsed.ok) throw new Error(`restored state invalid: ${parsed.issues.join("; ")}`);

    service = await startService(scratchStateDir, DRILL_RELEASE);
    const bootStarted = performance.now();
    const health = await httpJson(`${service.url}/healthz`);
    const bootMs = roundMs(performance.now() - bootStarted);
    assertCheck(
      checks,
      health.status === 200 && health.body?.status === "ok" && health.body?.db === "ok",
      "service boots on restored state with /healthz 200 ok",
    );
    const corruptFiles = readdirSync(scratchStateDir).filter((name) => name.includes(".corrupt-"));
    assertCheck(checks, corruptFiles.length === 0, "no corrupt quarantine file after boot");
    const totalMs = roundMs(performance.now() - restoreStarted);

    const serviceExit = await stopService(service);
    service = null;
    assertCheck(checks, serviceExit === 0, "service exits 0 on SIGTERM after verification");

    const result = {
      ok: true,
      mode: "archive",
      measuredAt: new Date().toISOString(),
      environment: { node: process.version, platform: process.platform, arch: process.arch },
      timings: { restoreMs, bootMs, verifyMs: bootMs, totalMs },
      archive: {
        name: archivePath.split(/[\\/]/).pop(),
        sha256: archiveSha256,
        bytes: statSync(archivePath).size,
      },
      counts: verify.counts,
      checks,
    };
    writeResult(options, result);
    return result;
  } finally {
    if (service) await stopService(service);
    if (!options.keepScratch) rmSync(scratchRoot, { recursive: true, force: true });
  }
}

async function main() {
  let options = null;
  try {
    options = parseArgs(process.argv.slice(2));
    if (options.help) {
      printHelp();
      return;
    }
    const result = options.archive || options.latest ? await runArchiveDrill(options) : await runSeededDrill(options);
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (options?.alert) {
      const delivery = recordAlert(options.alert, {
        kind: "restore-drill",
        severity: "alert",
        title: "TowerRPG restore drill failed",
        message,
        details: { mode: options.archive || options.latest ? "archive" : "seeded", archive: options.archive ?? null, error: message },
      });
      if (delivery.errors.length > 0) console.error(`[towerrpg:drill] alert delivery error: ${delivery.errors.join("; ")}`);
    }
    console.error(`[towerrpg:drill] ${message}`);
    console.log(JSON.stringify({ ok: false, error: message }, null, 2));
    process.exitCode = 1;
  }
}

main();
