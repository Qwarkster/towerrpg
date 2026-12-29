#!/usr/bin/env node
// Bounded local concurrency/soak check for the home-host LAN/Tailscale service.
// Spawns src/server/main.mjs against a temporary state directory, runs N concurrent
// clients (guest create, racing saves, boost/claim with idempotency keys), then restarts
// the service and proves state persisted intact with no lost updates or double credit.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const entry = join(root, "src/server/main.mjs");
const distDir = join(root, "dist");
const MAX_CLIENTS = 10; // guestCreate rate limit is 10/min per socket address (loopback)

function parseArgs(argv) {
  const options = {
    clients: 6,
    durationMs: 2000,
    claimWaitMs: 0,
    keepState: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`missing value for ${arg}`);
      i += 1;
      return argv[i];
    };
    if (arg === "--clients") options.clients = Number.parseInt(next(), 10);
    else if (arg === "--duration-ms") options.durationMs = Number.parseInt(next(), 10);
    else if (arg === "--claim-wait-ms") options.claimWaitMs = Number.parseInt(next(), 10);
    else if (arg === "--keep-state") options.keepState = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  if (!Number.isInteger(options.clients) || options.clients < 1 || options.clients > MAX_CLIENTS) {
    throw new Error(`--clients must be an integer in [1, ${MAX_CLIENTS}]`);
  }
  if (!Number.isInteger(options.durationMs) || options.durationMs < 100 || options.durationMs > 60000) {
    throw new Error("--duration-ms must be an integer in [100, 60000]");
  }
  if (!Number.isInteger(options.claimWaitMs) || options.claimWaitMs < 0 || options.claimWaitMs > 60000) {
    throw new Error("--claim-wait-ms must be an integer in [0, 60000]");
  }
  return options;
}

function sleep(ms) {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function sha256Hex(value) {
  return createHash("sha256").update(value).digest("hex");
}

function startService(stateDir) {
  return new Promise((resolveStart, rejectStart) => {
    const child = spawn(process.execPath, ["--import", "tsx", entry], {
      cwd: root,
      env: {
        ...process.env,
        TOWER_RPG_STATE_DIR: stateDir,
        TOWER_RPG_HOST: "127.0.0.1",
        TOWER_RPG_PORT: "0",
        TOWER_RPG_DIST_DIR: distDir,
        TOWER_RPG_RELEASE: "soak-local",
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
  const headers = { accept: "application/json", ...(options.headers ?? {}) };
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  let payload;
  if (options.body !== undefined) {
    headers["content-type"] = "application/json";
    payload = JSON.stringify(options.body);
  }
  const startedAt = performance.now();
  const response = await fetch(`${baseUrl}${path}`, { method, headers, body: payload });
  const text = await response.text();
  let body = text;
  try {
    body = JSON.parse(text);
  } catch {
    // keep raw text for diagnostics
  }
  return {
    status: response.status,
    headers: response.headers,
    body,
    latencyMs: performance.now() - startedAt,
  };
}

function readSaveView(response) {
  const view = response.body?.save ?? response.body?.conflict?.save;
  assert(view && typeof view === "object", `response missing save view: ${JSON.stringify(response.body)}`);
  return {
    sequence: typeof response.body.serverSequence === "number" ? response.body.serverSequence : view.serverSequence,
    floorCleared: view.progress.floorCleared,
    gold: view.resources.gold,
    textScale: view.settings.textScale,
  };
}

async function runClient(index, baseUrl, deadline, options, stats) {
  const guest = await request(baseUrl, "POST", "/api/auth/guest", {
    body: { displayName: `Soak${index}`, archetype: "Vanguard" },
  });
  assert(guest.status === 201, `client ${index}: guest status ${guest.status}: ${JSON.stringify(guest.body)}`);
  stats.guestCreates += 1;
  const token = guest.body.session.token;
  const profileId = guest.body.profile.id;
  const keyPrefix = `soak-${process.pid}-c${index}`;
  let state = { sequence: guest.body.serverSequence, floorCleared: 0, gold: 0, textScale: 100 };
  let savesAccepted = 0;

  const settingsCycle = [115, 125, 145, 100];
  const targetSaves = 5;

  // First save round: two concurrent PUTs race on the same baseSequence. Exactly one may
  // win (the loser gets 409 save_conflict) so a stale write can never be lost or applied.
  {
    const floorTarget = Math.min(1, 10);
    const raceBody = (goldGain, textScale) => ({
      schemaVersion: 1,
      baseSequence: state.sequence,
      progress: { floorCleared: floorTarget },
      resources: { gold: state.gold + goldGain },
      settings: { textScale },
    });
    const [first, second] = await Promise.all([
      request(baseUrl, "PUT", "/api/save", { token, body: raceBody(5, 115) }),
      request(baseUrl, "PUT", "/api/save", { token, body: raceBody(2, 125) }),
    ]);
    stats.saveRequests += 2;
    const accepted = [first, second].filter((response) => response.status === 200);
    const conflicted = [first, second].filter((response) => response.status === 409);
    assert(
      accepted.length === 1 && conflicted.length === 1,
      `client ${index}: save race expected one 200 and one 409, got ${first.status}/${second.status}: ${JSON.stringify([first.body, second.body])}`,
    );
    assert(
      conflicted[0].body?.error?.code === "save_conflict" && conflicted[0].body?.conflict?.reason === "stale",
      `client ${index}: save race conflict shape unexpected: ${JSON.stringify(conflicted[0].body)}`,
    );
    const winner = readSaveView(accepted[0]);
    const loser = readSaveView(conflicted[0]);
    assert(winner.sequence === state.sequence + 1, `client ${index}: race winner sequence ${winner.sequence}`);
    assert(loser.sequence === winner.sequence && loser.gold === winner.gold, `client ${index}: race loser state diverged`);
    assert(winner.gold === state.gold + 5 || winner.gold === state.gold + 2, `client ${index}: lost update in race gold ${winner.gold}`);
    assert(winner.textScale === 115 || winner.textScale === 125, `client ${index}: race winner settings unexpected`);
    state = winner;
    savesAccepted += 1;
    stats.savesAccepted += 1;
    stats.saveRaceWins += 1;
    stats.saveConflicts += 1;
  }

  // Remaining saves are paced across the bounded duration to keep clients overlapping.
  const spacing = Math.max(25, Math.floor(options.durationMs / (targetSaves + 1)));
  while (savesAccepted < targetSaves) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await sleep(Math.min(spacing, remaining));
    if (Date.now() >= deadline) break;
    const response = await request(baseUrl, "PUT", "/api/save", {
      token,
      body: {
        schemaVersion: 1,
        baseSequence: state.sequence,
        resources: { gold: state.gold + 1 },
        settings: { textScale: settingsCycle[savesAccepted % settingsCycle.length] },
      },
    });
    stats.saveRequests += 1;
    assert(response.status === 200, `client ${index}: save status ${response.status}: ${JSON.stringify(response.body)}`);
    const next = readSaveView(response);
    assert(next.sequence === state.sequence + 1, `client ${index}: save sequence did not advance monotonically`);
    assert(
      next.gold === Math.min(1_000_000_000_000, state.gold + 1) && next.floorCleared === state.floorCleared,
      `client ${index}: save did not apply the requested delta (${next.gold} vs ${state.gold + 1})`,
    );
    state = next;
    savesAccepted += 1;
    stats.savesAccepted += 1;
  }

  // Boost once with an idempotency key, then replay the same key: same body, no extra sequence.
  const boostKey = `${keyPrefix}-boost-1`;
  const boost = await request(baseUrl, "POST", "/api/idle/boost", {
    token,
    headers: { "idempotency-key": boostKey },
    body: { idempotencyKey: boostKey },
  });
  stats.boostRequests += 1;
  assert(boost.status === 200 && boost.body.boosts?.armed === true, `client ${index}: boost status ${boost.status}: ${JSON.stringify(boost.body)}`);
  assert(boost.body.serverSequence === state.sequence + 1, `client ${index}: boost did not advance sequence by 1`);
  const boostReplay = await request(baseUrl, "POST", "/api/idle/boost", {
    token,
    headers: { "idempotency-key": boostKey },
    body: { idempotencyKey: boostKey },
  });
  stats.boostRequests += 1;
  assert(boostReplay.status === 200 && boostReplay.headers.get("idempotency-replayed") === "true", `client ${index}: boost replay header missing`);
  assert(JSON.stringify(boostReplay.body) === JSON.stringify(boost.body), `client ${index}: boost replay body changed`);
  assert(boostReplay.body.serverSequence === boost.body.serverSequence, `client ${index}: boost replay advanced sequence`);
  state.sequence = boost.body.serverSequence;
  stats.boostReplays += 1;

  if (options.claimWaitMs > 0) await sleep(options.claimWaitMs);

  // Claim twice concurrently with the same key: one first-time outcome, the other either a
  // stored replay or 409 idempotency_in_flight; never two credits.
  const claimKey = `${keyPrefix}-claim-1`;
  const claimBodyRequest = { token, headers: { "idempotency-key": claimKey }, body: { idempotencyKey: claimKey } };
  const claimResponses = await Promise.all([
    request(baseUrl, "POST", "/api/idle/claim", claimBodyRequest),
    request(baseUrl, "POST", "/api/idle/claim", claimBodyRequest),
  ]);
  stats.claimRequests += 2;
  for (const response of claimResponses) {
    assert(
      response.status === 200 || (response.status === 409 && response.body?.error?.code === "idempotency_in_flight"),
      `client ${index}: claim status ${response.status}: ${JSON.stringify(response.body)}`,
    );
  }
  let firstClaim = claimResponses.find((response) => response.status === 200 && response.headers.get("idempotency-replayed") !== "true");
  if (!firstClaim) {
    // Both raced into the in-flight window; retry the same key until the stored outcome replays.
    for (let attempt = 0; attempt < 10 && !firstClaim; attempt += 1) {
      const retry = await request(baseUrl, "POST", "/api/idle/claim", claimBodyRequest);
      stats.claimRequests += 1;
      assert(
        retry.status === 200 || (retry.status === 409 && retry.body?.error?.code === "idempotency_in_flight"),
        `client ${index}: claim retry status ${retry.status}: ${JSON.stringify(retry.body)}`,
      );
      if (retry.status === 200) firstClaim = retry;
    }
  }
  assert(firstClaim, `client ${index}: no first-time claim response`);
  const storedClaimBody = JSON.stringify(firstClaim.body);
  for (const response of claimResponses) {
    if (response.status !== 200) continue;
    assert(JSON.stringify(response.body) === storedClaimBody, `client ${index}: concurrent claim body diverged`);
  }
  assert(firstClaim.body.serverSequence === state.sequence + 1, `client ${index}: claim did not advance sequence by 1`);
  if (options.claimWaitMs >= 20_000) {
    assert(firstClaim.body.claim.rewards.gold > 0, `client ${index}: claim after ${options.claimWaitMs}ms had no gold reward`);
  }
  state = {
    sequence: firstClaim.body.serverSequence,
    floorCleared: firstClaim.body.claim.floorClearedAfter,
    gold: firstClaim.body.resources.gold,
    textScale: state.textScale,
  };
  stats.claimsAccepted += 1;

  const claimReplay = await request(baseUrl, "POST", "/api/idle/claim", claimBodyRequest);
  stats.claimRequests += 1;
  assert(claimReplay.status === 200 && claimReplay.headers.get("idempotency-replayed") === "true", `client ${index}: claim replay header missing`);
  assert(JSON.stringify(claimReplay.body) === storedClaimBody, `client ${index}: claim replay body changed`);
  stats.claimReplays += 1;

  const afterReplay = await request(baseUrl, "GET", "/api/save", { token });
  assert(afterReplay.status === 200, `client ${index}: GET save after replay status ${afterReplay.status}`);
  assert(
    afterReplay.body.serverSequence === state.sequence &&
      afterReplay.body.save.progress.floorCleared === state.floorCleared &&
      afterReplay.body.save.resources.gold === state.gold,
    `client ${index}: replay mutated state: ${JSON.stringify({
      got: { sequence: afterReplay.body.serverSequence, floor: afterReplay.body.save.progress.floorCleared, gold: afterReplay.body.save.resources.gold },
      expected: state,
    })}`,
  );

  // One last accepted save proves sequence continuation after the claim round.
  const finalSave = await request(baseUrl, "PUT", "/api/save", {
    token,
    body: {
      schemaVersion: 1,
      baseSequence: state.sequence,
      resources: { gold: state.gold + 1 },
      settings: { textScale: 145 },
    },
  });
  stats.saveRequests += 1;
  assert(finalSave.status === 200, `client ${index}: post-claim save status ${finalSave.status}: ${JSON.stringify(finalSave.body)}`);
  const finalView = readSaveView(finalSave);
  assert(finalView.sequence === state.sequence + 1, `client ${index}: post-claim save sequence mismatch`);
  state = finalView;
  stats.savesAccepted += 1;

  return {
    index,
    token,
    profileId,
    claimKey,
    storedClaimBody,
    expected: state,
  };
}

async function verifyClient(baseUrl, record, label) {
  const save = await request(baseUrl, "GET", "/api/save", { token: record.token });
  assert(save.status === 200, `${label} client ${record.index}: GET save status ${save.status}`);
  assert(
    save.body.serverSequence === record.expected.sequence &&
      save.body.save.progress.floorCleared === record.expected.floorCleared &&
      save.body.save.resources.gold === record.expected.gold &&
      save.body.save.settings.textScale === record.expected.textScale,
    `${label} client ${record.index}: persisted state mismatch: ${JSON.stringify({
      got: {
        sequence: save.body.serverSequence,
        floor: save.body.save.progress.floorCleared,
        gold: save.body.save.resources.gold,
        textScale: save.body.save.settings.textScale,
      },
      expected: record.expected,
    })}`,
  );
  const replay = await request(baseUrl, "POST", "/api/idle/claim", {
    token: record.token,
    headers: { "idempotency-key": record.claimKey },
    body: { idempotencyKey: record.claimKey },
  });
  assert(replay.status === 200 && replay.headers.get("idempotency-replayed") === "true", `${label} client ${record.index}: claim replay failed (${replay.status})`);
  assert(JSON.stringify(replay.body) === record.storedClaimBody, `${label} client ${record.index}: claim replay body changed`);
  const after = await request(baseUrl, "GET", "/api/save", { token: record.token });
  assert(
    after.body.serverSequence === record.expected.sequence && after.body.save.resources.gold === record.expected.gold,
    `${label} client ${record.index}: replay after restart mutated state`,
  );
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`[soak-lan] ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 2;
    return;
  }
  if (options.help) {
    console.log("Usage: node scripts/soak-lan.mjs [--clients N] [--duration-ms MS] [--claim-wait-ms MS] [--keep-state]");
    return;
  }

  const startedAt = Date.now();
  const stateDir = mkdtempSync(join(tmpdir(), "towerrpg-soak-"));
  const stats = {
    guestCreates: 0,
    saveRequests: 0,
    savesAccepted: 0,
    saveConflicts: 0,
    saveRaceWins: 0,
    boostRequests: 0,
    boostReplays: 0,
    claimRequests: 0,
    claimsAccepted: 0,
    claimReplays: 0,
  };
  let service = null;
  let stateFile = null;
  let summary = null;
  try {
    service = await startService(stateDir);
    const deadline = Date.now() + options.durationMs;
    const results = await Promise.allSettled(
      Array.from({ length: options.clients }, (_, index) =>
        runClient(index, service.url, deadline, options, stats),
      ),
    );
    const errors = results
      .filter((result) => result.status === "rejected")
      .map((result) => String(result.reason instanceof Error ? result.reason.message : result.reason));
    assert(errors.length === 0, `client errors: ${errors.join("; ")}`);
    const records = results.map((result) => result.value);

    for (const record of records) await verifyClient(service.url, record, "before-restart");

    stateFile = join(stateDir, "state.json");
    assert(existsSync(stateFile), "state.json was not written");
    const stateRaw = readFileSync(stateFile, "utf8");
    const state = JSON.parse(stateRaw);
    const mode = statSync(stateFile).mode & 0o777;
    assert(mode === 0o600, `state.json mode ${mode.toString(8)} is not 600`);
    assert(state.format === "towerrpg.state" && state.schemaVersion === 1, "state file format/schema unexpected");
    assert(state.profiles.length === options.clients, `state profiles ${state.profiles.length} != ${options.clients}`);
    for (const record of records) {
      assert(!stateRaw.includes(record.token), `raw bearer token for client ${record.index} persisted in state.json`);
      assert(
        state.sessions.some((session) => session.tokenHash === sha256Hex(record.token)),
        `missing SHA-256 token hash for client ${record.index}`,
      );
    }
    assert(
      state.idempotency.every((entry) => entry.record?.status === "completed"),
      "state contains incomplete idempotency records",
    );
    assert(
      state.idempotency.some((entry) => entry.record?.scope === "claim" && entry.record?.status === "completed"),
      "no completed claim idempotency record persisted",
    );

    await stopService(service);
    service = null;
    service = await startService(stateDir);
    for (const record of records) await verifyClient(service.url, record, "after-restart");

    summary = {
      ok: true,
      check: "bounded LAN/Tailscale concurrency + persistence soak",
      clients: options.clients,
      durationMs: options.durationMs,
      claimWaitMs: options.claimWaitMs,
      elapsedMs: Date.now() - startedAt,
      stats,
      state: {
        file: stateFile,
        mode: "600",
        profiles: state.profiles.length,
        sessions: state.sessions.length,
        idempotencyRecords: state.idempotency.length,
        tokensHashedOnly: true,
      },
      persistenceAfterRestart: true,
      errors: [],
    };
    console.log(JSON.stringify(summary, null, 2));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    summary = {
      ok: false,
      clients: options.clients,
      durationMs: options.durationMs,
      elapsedMs: Date.now() - startedAt,
      stats,
      error: message,
    };
    console.log(JSON.stringify(summary, null, 2));
    process.exitCode = 1;
  } finally {
    if (service) await stopService(service);
    if (!options.keepState) rmSync(stateDir, { recursive: true, force: true });
    else console.error(`[soak-lan] kept state dir ${stateDir}`);
  }
}

main().catch((error) => {
  console.error(`[soak-lan] ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  process.exitCode = 1;
});
