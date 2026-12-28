import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(process.cwd());
const entry = join(root, "src/server/main.mjs");
const stateDir = mkdtempSync(join(tmpdir(), "towerrpg-persistence-"));

function startService() {
  return new Promise((resolveStart, rejectStart) => {
    const child = spawn(process.execPath, ["--import", "tsx", entry], {
      cwd: root,
      env: {
        ...process.env,
        TOWER_RPG_STATE_DIR: stateDir,
        TOWER_RPG_HOST: "127.0.0.1",
        TOWER_RPG_PORT: "0",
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
        resolveStart({ child, url: match[1] });
      }
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", (chunk) => {
      output += chunk.toString("utf8");
    });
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
    if (service.child.exitCode !== null) {
      resolveStop();
      return;
    }
    const timer = setTimeout(() => service.child.kill("SIGKILL"), 3000);
    service.child.once("exit", () => {
      clearTimeout(timer);
      resolveStop();
    });
    service.child.kill("SIGTERM");
  });
}

async function request(baseUrl, method, path, options = {}) {
  const headers = { ...(options.headers ?? {}) };
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  let body;
  if (options.body !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(options.body);
  }
  const response = await fetch(`${baseUrl}${path}`, { method, headers, body });
  const text = await response.text();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = text;
  }
  return { status: response.status, headers: response.headers, body: parsed };
}

function expect(condition, message) {
  if (!condition) throw new Error(`check failed: ${message}`);
}

let service = null;
try {
  // First boot: create guest, save progress/settings, arm boost and store an idempotent claim.
  service = await startService();
  const health1 = await request(service.url, "GET", "/healthz");
  expect(health1.status === 200, `healthz status ${health1.status}`);
  if (existsSync(join(root, "dist", "index.html"))) {
    const index = await request(service.url, "GET", "/");
    expect(index.status === 200 && typeof index.body === "string" && index.body.includes("<title>TowerRPG</title>"), "built dist index should be served from the same origin");
  }

  const guest = await request(service.url, "POST", "/api/auth/guest", {
    body: { displayName: "Kael", archetype: "Ember Warden" },
  });
  expect(guest.status === 201, `guest status ${guest.status}`);
  const token = guest.body.session.token;
  const profileId = guest.body.profile.id;

  const saved = await request(service.url, "PUT", "/api/save", {
    token,
    body: {
      schemaVersion: 1,
      baseSequence: 0,
      progress: { floorCleared: 1 },
      resources: { gold: 250, emberShards: 4, gems: 0 },
      settings: { textScale: 125, colorblind: "deuteranopia", audio: { master: 0.5, music: 0.5, sfx: 0.5 } },
    },
  });
  expect(saved.status === 200, `PUT save status ${saved.status}`);
  expect(saved.body.serverSequence === 1, "save sequence should be 1");

  const boost = await request(service.url, "POST", "/api/idle/boost", {
    token,
    headers: { "idempotency-key": "verify-boost-1" },
    body: { idempotencyKey: "verify-boost-1" },
  });
  expect(boost.status === 200 && boost.body.boosts.armed === true, "boost should arm");

  const claim = await request(service.url, "POST", "/api/idle/claim", {
    token,
    headers: { "idempotency-key": "verify-claim-1" },
    body: { idempotencyKey: "verify-claim-1" },
  });
  expect(claim.status === 200, `claim status ${claim.status}`);
  const claimBody = claim.body;
  const stateFile = join(stateDir, "state.json");
  expect(existsSync(stateFile), "state file should exist after first boot");
  await stopService(service);
  service = null;

  // Restart 1: same token restores profile/save; claim replay returns the stored body; no double credit.
  service = await startService();
  const session = await request(service.url, "GET", "/api/auth/session", { token });
  expect(session.status === 200 && session.body.profile.id === profileId, "session should survive restart");
  const restored = await request(service.url, "GET", "/api/save", { token });
  expect(restored.status === 200, `GET save status ${restored.status}`);
  expect(restored.body.save.progress.floorCleared === claimBody.claim.floorClearedAfter, "floor should survive restart");
  expect(restored.body.save.resources.gold === claimBody.resources.gold, "resources should survive restart");
  expect(restored.body.save.settings.textScale === 125 && restored.body.save.settings.colorblind === "deuteranopia", "settings should survive restart");
  expect(restored.body.serverSequence === claimBody.serverSequence, "server sequence should survive restart");

  const replay = await request(service.url, "POST", "/api/idle/claim", {
    token,
    headers: { "idempotency-key": "verify-claim-1" },
    body: { idempotencyKey: "verify-claim-1" },
  });
  expect(replay.status === 200 && replay.headers.get("idempotency-replayed") === "true", "claim replay header after restart");
  expect(JSON.stringify(replay.body) === JSON.stringify(claimBody), "claim replay body should match stored outcome");
  const afterReplay = await request(service.url, "GET", "/api/save", { token });
  expect(afterReplay.body.serverSequence === claimBody.serverSequence, "replay must not change sequence");
  expect(JSON.stringify(afterReplay.body.save.resources) === JSON.stringify(claimBody.resources), "replay must not double-credit");

  // Advance progress after restart, then restart again and confirm it persists.
  const next = await request(service.url, "PUT", "/api/save", {
    token,
    body: {
      schemaVersion: 1,
      baseSequence: afterReplay.body.serverSequence,
      progress: { floorCleared: 2 },
      resources: { gold: 275, emberShards: 4, gems: 0 },
      settings: { textScale: 145 },
    },
  });
  expect(next.status === 200, `post-restart save status ${next.status}`);
  await stopService(service);
  service = null;

  // Restart 2 (page reload + restart): latest floor/resources/settings persist and guest token still works.
  service = await startService();
  const finalSave = await request(service.url, "GET", "/api/save", { token });
  expect(finalSave.status === 200, `final GET save status ${finalSave.status}`);
  expect(finalSave.body.save.progress.floorCleared === 2, "post-restart floor should persist");
  expect(finalSave.body.save.resources.gold === 275, "post-restart resources should persist");
  expect(finalSave.body.save.settings.textScale === 145 && finalSave.body.save.settings.colorblind === "deuteranopia", "post-restart settings should persist");
  await stopService(service);
  service = null;

  console.log(
    JSON.stringify(
      {
        ok: true,
        check: "state survives reload and service restart",
        stateFile,
        profileId,
        restoredFloorCleared: restored.body.save.progress.floorCleared,
        restoredGold: restored.body.save.resources.gold,
        replayHeader: replay.headers.get("idempotency-replayed"),
        finalFloorCleared: finalSave.body.save.progress.floorCleared,
        finalGold: finalSave.body.save.resources.gold,
        finalServerSequence: finalSave.body.serverSequence,
      },
      null,
      2,
    ),
  );
} finally {
  if (service) await stopService(service);
  rmSync(stateDir, { recursive: true, force: true });
}
