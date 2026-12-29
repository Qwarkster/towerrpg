import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { createApiHandler } from "../src/server/handler.ts";
import { startHttpServer } from "../src/server/http-server.mjs";
import { createDurableStore, createInMemoryStore, DURABLE_STATE_FILENAME } from "../src/server/store.ts";

const execFileAsync = promisify(execFile);
const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const backupScript = join(root, "scripts", "backup-state.mjs");
const drillScript = join(root, "scripts", "restore-drill.mjs");
const probeScript = join(root, "scripts", "health-probe.mjs");

function sha256Hex(data) {
  return createHash("sha256").update(data).digest("hex");
}

function withTempDir(prefix, fn) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => rmSync(dir, { recursive: true, force: true }));
}

async function runCli(script, args, options = {}) {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, ["--import", "tsx", script, ...args], {
      cwd: root,
      timeout: 30_000,
      maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, ...(options.env ?? {}) },
    });
    return { code: 0, stdout, stderr };
  } catch (error) {
    return {
      code: typeof error.code === "number" ? error.code : 1,
      stdout: error.stdout ?? "",
      stderr: error.stderr ?? "",
    };
  }
}

async function runBackupCli(args, options) {
  const run = await runCli(backupScript, args, options);
  let json = null;
  try {
    json = JSON.parse(run.stdout.trim());
  } catch {
    json = null;
  }
  return { ...run, json };
}

function seedState(stateDir) {
  let now = 1_800_000_000_000;
  const clock = () => now;
  const store = createDurableStore({ stateDir, now: clock });
  const handler = createApiHandler({ store, now: clock });
  const call = (method, path, { token, headers = {}, body } = {}) => {
    const requestHeaders = { ...headers };
    if (token) requestHeaders.authorization = `Bearer ${token}`;
    let payload = body;
    if (body !== undefined) {
      requestHeaders["content-type"] = "application/json";
      payload = JSON.stringify(body);
    }
    return handler.handle({ method, path, headers: requestHeaders, body: payload, remoteAddress: "127.0.0.1" });
  };
  const guest = call("POST", "/api/auth/guest", { body: { displayName: "Kael", archetype: "Ember Warden" } });
  assert.equal(guest.status, 201, JSON.stringify(guest.body));
  const token = guest.body.session.token;
  const save = call("PUT", "/api/save", {
    token,
    body: { schemaVersion: 1, baseSequence: 0, progress: { floorCleared: 1 }, resources: { gold: 250, emberShards: 4, gems: 0 } },
  });
  assert.equal(save.status, 200, JSON.stringify(save.body));
  const boost = call("POST", "/api/idle/boost", {
    token,
    headers: { "idempotency-key": "seed-boost" },
    body: { idempotencyKey: "seed-boost" },
  });
  assert.equal(boost.status, 200, JSON.stringify(boost.body));
  now += 30 * 60 * 1000;
  const claim = call("POST", "/api/idle/claim", {
    token,
    headers: { "idempotency-key": "seed-claim" },
    body: { idempotencyKey: "seed-claim" },
  });
  assert.equal(claim.status, 200, JSON.stringify(claim.body));
  const telemetry = call("POST", "/api/telemetry", {
    token,
    body: { schemaVersion: 1, events: [{ name: "app_load", value: 1234 }, { name: "save_result", tags: { outcome: "success" } }] },
  });
  assert.equal(telemetry.status, 202, JSON.stringify(telemetry.body));
  return { token, profileId: guest.body.profile.id, stateFile: store.stateFile };
}

test("init-key creates a 0600 key outside the repo and refuses overwrite or in-repo keys", async () => {
  await withTempDir("towerrpg-key-test-", async (dir) => {
    const keyFile = join(dir, "config", "backup.key");
    const first = await runBackupCli(["init-key", "--key-file", keyFile]);
    assert.equal(first.code, 0, first.stderr);
    assert.equal(first.json.ok, true);
    assert.equal(first.json.keyFile, keyFile);
    assert.equal(first.json.keyBytes, 32);
    assert.equal(statSync(keyFile).mode & 0o777, 0o600);
    const secret = readFileSync(keyFile, "utf8");
    assert.match(secret, /^[a-f0-9]{64}\n$/);
    assert.ok(!first.stdout.includes(secret.trim()), "init-key must not print the key");

    const again = await runBackupCli(["init-key", "--key-file", keyFile]);
    assert.equal(again.code, 1);
    assert.match(again.stderr, /key file already exists/);

    const forced = await runBackupCli(["init-key", "--key-file", keyFile, "--force"]);
    assert.equal(forced.code, 0, forced.stderr);
    assert.notEqual(readFileSync(keyFile, "utf8"), secret);

    const inRepoKey = join(root, "test", ".tmp-backup-key-test.key");
    try {
      const refused = await runBackupCli(["init-key", "--key-file", inRepoKey]);
      assert.equal(refused.code, 1);
      assert.match(refused.stderr, /must live outside the repo/);
      assert.equal(existsSync(inRepoKey), false);
    } finally {
      rmSync(inRepoKey, { force: true });
    }
  });
});

test("backup encrypts state, copies to a second location, restores, and rejects wrong key/tamper/overwrite", async () => {
  await withTempDir("towerrpg-backup-test-", async (dir) => {
    const stateDir = join(dir, "state");
    const primaryDir = join(dir, "primary");
    const secondaryDir = join(dir, "secondary");
    const keyFile = join(dir, "backup.key");
    seedState(stateDir);
    assert.equal((await runBackupCli(["init-key", "--key-file", keyFile])).code, 0);

    const backup = await runBackupCli([
      "backup",
      "--state-dir", stateDir,
      "--key-file", keyFile,
      "--backup-dir", primaryDir,
      "--secondary-dir", secondaryDir,
      "--keep", "3",
    ]);
    assert.equal(backup.code, 0, backup.stderr);
    assert.equal(backup.json.ok, true);
    assert.equal(backup.json.secondaryVerified, true);
    assert.equal(backup.json.archivePath.startsWith(primaryDir), true);
    assert.equal(backup.json.secondaryPath.startsWith(secondaryDir), true);
    assert.match(backup.json.archiveName, /^towerrpg-state-\d{8}T\d{9}Z\.trpgbak$/);
    assert.deepEqual(backup.json.counts, {
      profiles: 1,
      sessions: 1,
      idempotencyEntries: 2,
      telemetryBatches: 1,
      telemetryEvents: 2,
    });
    const primaryBytes = readFileSync(backup.json.archivePath);
    const secondaryBytes = readFileSync(backup.json.secondaryPath);
    assert.deepEqual(primaryBytes, secondaryBytes);
    assert.equal(sha256Hex(primaryBytes), backup.json.archiveSha256);
    assert.equal(statSync(backup.json.archivePath).mode & 0o777, 0o600);
    assert.equal(statSync(backup.json.secondaryPath).mode & 0o777, 0o600);
    assert.match(primaryBytes.subarray(0, 21).toString("utf8"), /^TOWER_RPG_BACKUP_V1\n/);
    assert.equal(primaryBytes.includes(Buffer.from("Kael")), false, "archive must not expose the profile name");
    assert.equal(primaryBytes.includes(Buffer.from("towerrpg.state")), false, "archive must not expose plaintext state");
    assert.equal(primaryBytes.includes(Buffer.from("\"profiles\"")), false, "archive must be encrypted");

    const restoreDir = join(dir, "restored");
    const restored = await runBackupCli([
      "restore",
      "--archive", backup.json.archivePath,
      "--key-file", keyFile,
      "--out", restoreDir,
    ]);
    assert.equal(restored.code, 0, restored.stderr);
    assert.equal(restored.json.ok, true);
    assert.equal(restored.json.restoredSha256, backup.json.snapshotSha256);
    const restoredFile = join(restoreDir, DURABLE_STATE_FILENAME);
    assert.equal(statSync(restoredFile).mode & 0o777, 0o600);
    assert.deepEqual(readFileSync(restoredFile), readFileSync(join(stateDir, DURABLE_STATE_FILENAME)));

    const verified = await runBackupCli(["verify", "--archive", backup.json.archivePath, "--key-file", keyFile]);
    assert.equal(verified.code, 0, verified.stderr);
    assert.equal(verified.json.ok, true);
    assert.deepEqual(verified.json.counts, backup.json.counts);

    const wrongKey = join(dir, "wrong.key");
    assert.equal((await runBackupCli(["init-key", "--key-file", wrongKey])).code, 0);
    const wrongKeyRestore = await runBackupCli([
      "restore",
      "--archive", backup.json.archivePath,
      "--key-file", wrongKey,
      "--out", join(dir, "restore-wrong-key"),
    ]);
    assert.equal(wrongKeyRestore.code, 1);
    assert.match(wrongKeyRestore.stderr, /wrong key or corrupt archive/);
    assert.equal(existsSync(join(dir, "restore-wrong-key", DURABLE_STATE_FILENAME)), false);

    const tampered = join(dir, backup.json.archiveName);
    const tamperedBytes = Buffer.from(primaryBytes);
    tamperedBytes[tamperedBytes.length - 1] ^= 0xff;
    writeFileSync(tampered, tamperedBytes);
    const tamperedRestore = await runBackupCli(["restore", "--archive", tampered, "--key-file", keyFile, "--out", join(dir, "restore-tampered")]);
    assert.equal(tamperedRestore.code, 1);
    assert.match(tamperedRestore.stderr, /wrong key or corrupt archive/);

    const overwriteRefused = await runBackupCli([
      "restore",
      "--archive", backup.json.archivePath,
      "--key-file", keyFile,
      "--out", restoreDir,
    ]);
    assert.equal(overwriteRefused.code, 1);
    assert.match(overwriteRefused.stderr, /refusing to overwrite existing state file/);

    const overwriteForced = await runBackupCli([
      "restore",
      "--archive", backup.json.archivePath,
      "--key-file", keyFile,
      "--out", restoreDir,
      "--force",
    ]);
    assert.equal(overwriteForced.code, 0, overwriteForced.stderr);
    assert.ok(overwriteForced.json.preservedPrevious);
    assert.equal(existsSync(overwriteForced.json.preservedPrevious), true);
    assert.equal(overwriteForced.json.preservedPrevious.startsWith(`${restoredFile}.pre-restore-`), true);

    const alertDir = join(dir, "alerts");
    const alertJournal = join(dir, "alerts.jsonl");
    const alertHook = join(dir, "hook.json");
    const missingState = await runBackupCli([
      "backup",
      "--state-dir", join(dir, "missing-state"),
      "--key-file", keyFile,
      "--backup-dir", join(dir, "missing-primary"),
      "--secondary-dir", join(dir, "missing-secondary"),
      "--alert-dir", alertDir,
      "--alert-journal", alertJournal,
      "--alert-command", `cat > '${alertHook}'`,
    ]);
    assert.equal(missingState.code, 1);
    assert.equal(missingState.json.ok, false);
    assert.match(missingState.stderr, /state file not found/);
    assert.equal(existsSync(alertJournal), true);
    const journalRecords = readFileSync(alertJournal, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    assert.equal(journalRecords.length, 1);
    assert.equal(journalRecords[0].kind, "backup");
    assert.equal(journalRecords[0].severity, "alert");
    assert.match(journalRecords[0].message, /state file not found/);
    const alertFiles = readdirSync(alertDir).filter((name) => name.endsWith(".json"));
    assert.equal(alertFiles.length, 1);
    assert.deepEqual(JSON.parse(readFileSync(join(alertDir, alertFiles[0]), "utf8")), journalRecords[0]);
    assert.deepEqual(JSON.parse(readFileSync(alertHook, "utf8")), journalRecords[0]);
  });
});

test("backup retention prunes only dated archives in both locations and preserves unrelated files", async () => {
  await withTempDir("towerrpg-retention-test-", async (dir) => {
    const stateDir = join(dir, "state");
    const primaryDir = join(dir, "primary");
    const secondaryDir = join(dir, "secondary");
    const keyFile = join(dir, "backup.key");
    seedState(stateDir);
    assert.equal((await runBackupCli(["init-key", "--key-file", keyFile])).code, 0);
    mkdirSync(primaryDir, { recursive: true });
    mkdirSync(secondaryDir, { recursive: true });
    for (const name of ["towerrpg-state-20260101T000000000Z.trpgbak", "towerrpg-state-20260102T000000000Z.trpgbak"]) {
      writeFileSync(join(primaryDir, name), "old");
      writeFileSync(join(secondaryDir, name), "old");
    }
    writeFileSync(join(primaryDir, "keep-me.txt"), "not an archive");
    writeFileSync(join(secondaryDir, "keep-me.txt"), "not an archive");

    const backup = await runBackupCli([
      "backup",
      "--state-dir", stateDir,
      "--key-file", keyFile,
      "--backup-dir", primaryDir,
      "--secondary-dir", secondaryDir,
      "--keep", "2",
    ]);
    assert.equal(backup.code, 0, backup.stderr);
    for (const target of [primaryDir, secondaryDir]) {
      const names = readdirSync(target).sort();
      assert.deepEqual(
        names,
        [backup.json.archiveName, "keep-me.txt", "towerrpg-state-20260102T000000000Z.trpgbak"].sort(),
      );
    }
    assert.deepEqual(backup.json.pruned.primary, ["towerrpg-state-20260101T000000000Z.trpgbak"]);
    assert.deepEqual(backup.json.pruned.secondary, ["towerrpg-state-20260101T000000000Z.trpgbak"]);

    const blockedSecondary = join(dir, "not-a-dir");
    writeFileSync(blockedSecondary, "file blocks dir creation");
    const failed = await runBackupCli([
      "backup",
      "--state-dir", stateDir,
      "--key-file", keyFile,
      "--backup-dir", join(dir, "blocked-primary"),
      "--secondary-dir", blockedSecondary,
    ]);
    assert.equal(failed.code, 1);
    assert.equal(failed.json.ok, false);
  });
});

test("rekey re-encrypts archives in both locations to a new key and is idempotent", async () => {
  await withTempDir("towerrpg-rekey-test-", async (dir) => {
    const stateDir = join(dir, "state");
    const primaryDir = join(dir, "primary");
    const secondaryDir = join(dir, "secondary");
    const key1 = join(dir, "key1");
    const key2 = join(dir, "key2");
    seedState(stateDir);
    assert.equal((await runBackupCli(["init-key", "--key-file", key1])).code, 0);
    assert.equal((await runBackupCli(["init-key", "--key-file", key2])).code, 0);
    const backup = await runBackupCli([
      "backup",
      "--state-dir", stateDir,
      "--key-file", key1,
      "--backup-dir", primaryDir,
      "--secondary-dir", secondaryDir,
    ]);
    assert.equal(backup.code, 0, backup.stderr);

    const rekeyed = await runBackupCli([
      "rekey",
      "--old-key-file", key1,
      "--new-key-file", key2,
      "--backup-dir", primaryDir,
      "--secondary-dir", secondaryDir,
    ]);
    assert.equal(rekeyed.code, 0, rekeyed.stderr);
    assert.equal(rekeyed.json.ok, true);
    assert.deepEqual(rekeyed.json.dirs, [primaryDir, secondaryDir]);
    assert.deepEqual(rekeyed.json.rekeyed, [backup.json.archiveName]);
    assert.deepEqual(rekeyed.json.skipped, []);

    const verifyNew = await runBackupCli(["verify", "--archive", backup.json.archivePath, "--key-file", key2]);
    assert.equal(verifyNew.code, 0, verifyNew.stderr);
    assert.equal(verifyNew.json.counts.profiles, 1);
    const verifyOld = await runBackupCli(["verify", "--archive", backup.json.archivePath, "--key-file", key1]);
    assert.equal(verifyOld.code, 1);
    assert.match(verifyOld.stderr, /wrong key or corrupt archive/);
    assert.equal(
      sha256Hex(readFileSync(join(primaryDir, backup.json.archiveName))),
      sha256Hex(readFileSync(join(secondaryDir, backup.json.archiveName))),
      "rekeyed copies stay identical across locations",
    );

    const restore = await runBackupCli([
      "restore",
      "--archive", backup.json.archivePath,
      "--key-file", key2,
      "--out", join(dir, "restored"),
    ]);
    assert.equal(restore.code, 0, restore.stderr);
    assert.equal(restore.json.restoredSha256, backup.json.snapshotSha256);

    const again = await runBackupCli([
      "rekey",
      "--old-key-file", key1,
      "--new-key-file", key2,
      "--backup-dir", primaryDir,
      "--secondary-dir", secondaryDir,
    ]);
    assert.equal(again.code, 0, again.stderr);
    assert.deepEqual(again.json.rekeyed, []);
    assert.deepEqual(again.json.skipped, [backup.json.archiveName]);
  });
});

test("seeded restore drill restores, boots the service and verifies profiles/sessions/idempotency/telemetry", async () => {
  await withTempDir("towerrpg-drill-test-", async (dir) => {
    const resultFile = join(dir, "drill-result.json");
    const run = await runCli(drillScript, ["--out", resultFile]);
    assert.equal(run.code, 0, `${run.stderr}\n${run.stdout}`);
    const result = JSON.parse(run.stdout.trim());
    assert.equal(result.ok, true);
    assert.equal(result.mode, "seeded");
    assert.equal(typeof result.measuredAt, "string");
    assert.equal(result.counts.profiles, 1);
    assert.equal(result.counts.sessions, 1);
    assert.equal(result.counts.idempotencyEntries, 2);
    assert.equal(result.counts.telemetryBatches, 1);
    assert.equal(result.counts.telemetryEvents, 2);
    for (const key of ["restoreMs", "bootMs", "verifyMs", "totalMs"]) {
      assert.equal(typeof result.timings[key], "number", `${key} is measured`);
      assert.ok(result.timings[key] >= 0, `${key} is non-negative`);
    }
    assert.ok(result.timings.totalMs >= result.timings.restoreMs, "total includes restore");
    assert.equal(result.archive.secondaryVerified, true);
    const checks = result.checks.join("\n");
    for (const needle of [
      "archive ciphertext does not expose the profile name",
      "restored state.json matches the backup snapshot SHA-256",
      "profiles restored (1)",
      "sessions restored (1)",
      "idempotency records restored (2)",
      "telemetry restored (1 batches, 2 events)",
      "service boots on restored state with /healthz 200 ok",
      "bearer session authenticated after restore",
      "GET /api/save matches the pre-backup save and serverSequence",
      "boost idempotency replay returns the stored response",
      "claim idempotency replay returns the stored response",
      "no corrupt quarantine file after boot",
    ]) {
      assert.ok(checks.includes(needle), `drill check present: ${needle}`);
    }
    assert.ok(!run.stdout.includes("\"token\""), "drill result records no bearer token");
    assert.ok(!run.stdout.includes("DrillKeeper"), "drill result records no profile name");
    assert.deepEqual(JSON.parse(readFileSync(resultFile, "utf8")), result);
  });
});

test("archive restore drill verifies and boots the newest existing archive without a token", async () => {
  await withTempDir("towerrpg-drill-archive-test-", async (dir) => {
    const stateDir = join(dir, "state");
    const primaryDir = join(dir, "primary");
    const secondaryDir = join(dir, "secondary");
    const keyFile = join(dir, "backup.key");
    seedState(stateDir);
    assert.equal((await runBackupCli(["init-key", "--key-file", keyFile])).code, 0);
    const backup = await runBackupCli([
      "backup",
      "--state-dir", stateDir,
      "--key-file", keyFile,
      "--backup-dir", primaryDir,
      "--secondary-dir", secondaryDir,
    ]);
    assert.equal(backup.code, 0, backup.stderr);

    const resultFile = join(dir, "drill-archive-result.json");
    const run = await runCli(drillScript, [
      "--latest",
      "--backup-dir", primaryDir,
      "--key-file", keyFile,
      "--out", resultFile,
    ]);
    assert.equal(run.code, 0, `${run.stderr}\n${run.stdout}`);
    const result = JSON.parse(run.stdout.trim());
    assert.equal(result.ok, true);
    assert.equal(result.mode, "archive");
    assert.equal(result.archive.sha256, backup.json.archiveSha256);
    assert.equal(result.counts.profiles, 1);
    assert.equal(result.counts.sessions, 1);
    assert.equal(result.counts.idempotencyEntries, 2);
    assert.equal(result.counts.telemetryBatches, 1);
    for (const key of ["restoreMs", "bootMs", "totalMs"]) {
      assert.ok(typeof result.timings[key] === "number" && result.timings[key] >= 0, `${key} measured`);
    }
    const checks = result.checks.join("\n");
    assert.ok(checks.includes("archive decrypts and validates"));
    assert.ok(checks.includes("restored state SHA-256 matches the archive payload"));
    assert.ok(checks.includes("restored counts match archive metadata"));
    assert.ok(checks.includes("service boots on restored state with /healthz 200 ok"));
    assert.ok(checks.includes("no corrupt quarantine file after boot"));
    assert.deepEqual(JSON.parse(readFileSync(resultFile, "utf8")), result);
  });
});

test("health probe alert hook fires on a degraded real /healthz and writes alert dir, journal spool and hook stdin", async () => {
  await withTempDir("towerrpg-alert-test-", async (dir) => {
    let lowDisk = false;
    const server = await startHttpServer({
      store: createInMemoryStore(),
      health: () => ({ db: "ok", diskFreeMb: lowDisk ? 50 : 2048 }),
      service: { version: "0.1.0", release: "alert-test" },
    });
    const url = `${server.url}/healthz`;
    const stateFile = join(dir, "health-probe.json");
    const alertDir = join(dir, "alerts");
    const alertJournal = join(dir, "alerts.jsonl");
    const hookFile = join(dir, "hook.json");
    const args = [
      "--url", url,
      "--state-file", stateFile,
      "--fail-threshold", "2",
      "--timeout-ms", "1000",
      "--alert-dir", alertDir,
      "--alert-journal", alertJournal,
      "--alert-command", `cat > '${hookFile}'`,
    ];
    try {
      const healthy = await runCli(probeScript, args);
      assert.equal(healthy.code, 0, healthy.stderr);
      let result = JSON.parse(healthy.stdout.trim());
      assert.equal(result.ok, true);
      assert.equal(result.alert, false);
      assert.equal(result.alertDelivery, null);
      assert.equal(existsSync(alertJournal), false);
      assert.equal(existsSync(alertDir), false);
      assert.equal(existsSync(hookFile), false);

      lowDisk = true;
      const firstFailure = await runCli(probeScript, args);
      assert.equal(firstFailure.code, 0, "first failure is only a warning");
      result = JSON.parse(firstFailure.stdout.trim());
      assert.equal(result.ok, false);
      assert.equal(result.alert, false);
      assert.equal(result.consecutiveFailures, 1);
      assert.equal(result.alertDelivery, null);
      assert.equal(existsSync(alertJournal), false);

      const secondFailure = await runCli(probeScript, args);
      assert.equal(secondFailure.code, 1, "second consecutive failure alerts");
      result = JSON.parse(secondFailure.stdout.trim());
      assert.equal(result.ok, false);
      assert.equal(result.alert, true);
      assert.equal(result.consecutiveFailures, 2);
      assert.equal(result.httpStatus, 503);
      assert.equal(result.health.status, "degraded");
      assert.equal(result.health.disk_free_mb, 50);
      assert.match(result.error, /health degraded/);
      assert.match(secondFailure.stderr, /ALERT 2 consecutive probe failures/);

      const alertFiles = readdirSync(alertDir).filter((name) => name.endsWith(".json"));
      assert.equal(alertFiles.length, 1);
      const fileRecord = JSON.parse(readFileSync(join(alertDir, alertFiles[0]), "utf8"));
      assert.equal(fileRecord.kind, "health");
      assert.equal(fileRecord.severity, "alert");
      assert.equal(fileRecord.title, "TowerRPG /healthz alert");
      assert.equal(fileRecord.details.httpStatus, 503);
      assert.equal(fileRecord.details.health.status, "degraded");
      assert.equal(fileRecord.details.health.disk_free_mb, 50);
      assert.equal(result.alertDelivery.dir, join(alertDir, alertFiles[0]));
      assert.equal(statSync(join(alertDir, alertFiles[0])).mode & 0o777, 0o600);

      const journalLines = readFileSync(alertJournal, "utf8").trim().split("\n").map((line) => JSON.parse(line));
      assert.equal(journalLines.length, 1);
      assert.deepEqual(journalLines[0], fileRecord);
      assert.equal(result.alertDelivery.journal, alertJournal);
      assert.equal(result.alertDelivery.command.exitCode, 0);
      assert.deepEqual(JSON.parse(readFileSync(hookFile, "utf8")), fileRecord);

      const persisted = JSON.parse(readFileSync(stateFile, "utf8"));
      assert.equal(persisted.consecutiveFailures, 2);
      assert.equal(persisted.alert, true);
      assert.equal(typeof persisted.lastAlertAtMs, "number");

      lowDisk = false;
      const recovered = await runCli(probeScript, args);
      assert.equal(recovered.code, 0, recovered.stderr);
      result = JSON.parse(recovered.stdout.trim());
      assert.equal(result.ok, true);
      assert.equal(result.alert, false);
      assert.equal(result.consecutiveFailures, 0);
      assert.equal(result.alertDelivery, null);
      assert.equal(readdirSync(alertDir).filter((name) => name.endsWith(".json")).length, 1);
    } finally {
      await server.close();
    }
  });
});
