import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const soakScript = join(root, "scripts", "soak-lan.mjs");

test("bounded LAN/Tailscale soak: concurrent clients keep saves, claims and replay safe across restart", { timeout: 30_000 }, async () => {
  const { stdout, stderr } = await execFileAsync(
    process.execPath,
    [soakScript, "--clients", "5", "--duration-ms", "1200"],
    { cwd: root, timeout: 25_000, maxBuffer: 2 * 1024 * 1024 },
  );
  const summary = JSON.parse(stdout.trim());
  assert.equal(summary.ok, true, stderr);
  assert.equal(summary.clients, 5);
  assert.equal(summary.persistenceAfterRestart, true);
  assert.deepEqual(summary.errors, []);
  assert.equal(summary.stats.guestCreates, 5);
  assert.equal(summary.stats.saveRaceWins, 5);
  assert.equal(summary.stats.saveConflicts, 5, "one stale 409 per save race");
  assert.ok(summary.stats.savesAccepted >= 5, "at least the race save per client");
  assert.equal(summary.stats.boostReplays, 5);
  assert.equal(summary.stats.claimsAccepted, 5);
  assert.equal(summary.stats.claimReplays, 5);
  assert.equal(summary.state.mode, "600");
  assert.equal(summary.state.profiles, 5);
  assert.equal(summary.state.sessions, 5);
  assert.equal(summary.state.tokensHashedOnly, true);
  assert.ok(summary.state.idempotencyRecords >= 10, "boost and claim records persisted");
});

test("soak script rejects out-of-range client counts", async () => {
  let error = null;
  try {
    await execFileAsync(process.execPath, [soakScript, "--clients", "11"], { cwd: root });
  } catch (caught) {
    error = caught;
  }
  assert.ok(error, "invalid client count exits non-zero");
  assert.equal(error.code, 2);
  assert.match(error.stderr, /--clients must be an integer in \[1, 10\]/);
});
