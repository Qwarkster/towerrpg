import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createApiHandler } from "../src/server/handler.ts";
import { startHttpServer } from "../src/server/http-server.mjs";
import {
  createDurableStore,
  parseDurableState,
  serializeDurableState,
  validateDurableState,
  DURABLE_STATE_FILENAME,
} from "../src/server/store.ts";
import { DEFAULT_SETTINGS } from "../src/server/contract.ts";

function createClock(start = 1_800_000_000_000) {
  let current = start;
  return {
    now: () => current,
    current: () => current,
    advance: (ms) => {
      current += ms;
    },
  };
}

function apiCall(handler, method, path, options = {}) {
  const headers = { ...(options.headers ?? {}) };
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  let body = options.body;
  if (body !== undefined) {
    if (options.contentType !== null) headers["content-type"] = options.contentType ?? "application/json";
    if (typeof body !== "string") body = JSON.stringify(body);
  }
  return handler.handle({ method, path, headers, body, remoteAddress: options.remoteAddress ?? "127.0.0.1" });
}

function createGuest(handler, body = { displayName: "Kael", archetype: "Ember Warden" }) {
  const response = apiCall(handler, "POST", "/api/auth/guest", { body });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  return { token: response.body.session.token, profileId: response.body.profile.id, response };
}

async function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), "towerrpg-state-"));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function startDurableServer(stateDir, clock, extra = {}) {
  const store = createDurableStore({ stateDir, now: clock.now, ...(extra.storeOptions ?? {}) });
  const server = await startHttpServer({ now: clock.now, store, ...extra.serverOptions });
  return { server, store };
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

const authHeaders = (token, extra = {}) => ({ authorization: `Bearer ${token}`, ...extra });

test("durable store round-trips profiles, sessions, idempotency and telemetry with strict validation", async () => {
  await withTempDir(async (stateDir) => {
    const clock = createClock();
    const store = createDurableStore({ stateDir, now: clock.now });
    const handler = createApiHandler({ store, now: clock.now });

    const guest = createGuest(handler);
    const save = apiCall(handler, "PUT", "/api/save", {
      token: guest.token,
      body: {
        schemaVersion: 1,
        baseSequence: 0,
        player: { name: "Kael", archetype: "Ember Warden" },
        progress: { floorCleared: 1 },
        resources: { gold: 250, emberShards: 4, gems: 0 },
        settings: { textScale: 125, colorblind: "deuteranopia", audio: { master: 0.5, music: 0.5, sfx: 0.5 } },
      },
    });
    assert.equal(save.status, 200, JSON.stringify(save.body));
    assert.equal(save.body.serverSequence, 1);

    const boosted = apiCall(handler, "POST", "/api/idle/boost", {
      token: guest.token,
      headers: { "idempotency-key": "roundtrip-boost" },
      body: { idempotencyKey: "roundtrip-boost" },
    });
    assert.equal(boosted.status, 200, JSON.stringify(boosted.body));

    clock.advance(30 * 60 * 1000);
    const claimed = apiCall(handler, "POST", "/api/idle/claim", {
      token: guest.token,
      headers: { "idempotency-key": "roundtrip-claim" },
      body: { idempotencyKey: "roundtrip-claim" },
    });
    assert.equal(claimed.status, 200, JSON.stringify(claimed.body));
    assert.equal(claimed.body.claim.boostApplied, true);

    const telemetry = apiCall(handler, "POST", "/api/telemetry", {
      token: guest.token,
      body: { schemaVersion: 1, events: [{ name: "app_load", value: 1234 }, { name: "save_result", tags: { outcome: "success" } }] },
    });
    assert.equal(telemetry.status, 202, JSON.stringify(telemetry.body));

    const raw = readFileSync(join(stateDir, DURABLE_STATE_FILENAME), "utf8");
    const parsed = parseDurableState(raw);
    assert.equal(parsed.ok, true, parsed.ok ? "" : JSON.stringify(parsed.issues));
    assert.equal(parsed.state.profiles.length, 1);
    assert.equal(parsed.state.sessions.length, 1);
    assert.equal(parsed.state.idempotency.length, 2);
    assert.equal(parsed.state.telemetry.length, 1);
    assert.equal(parsed.state.telemetry[0].batches[0].events.length, 2);
    assert.equal(raw.includes(guest.token), false, "raw bearer token must not be persisted");
    assert.equal(JSON.stringify(parsed.state).includes(guest.token), false);

    const stateValue = JSON.parse(raw);
    assert.equal(validateDurableState(stateValue).ok, true);
    assert.equal(validateDurableState({ ...stateValue, schemaVersion: 2 }).ok, false);
    assert.equal(validateDurableState({ ...stateValue, extra: true }).ok, false);
    assert.equal(validateDurableState({ ...stateValue, profiles: "not-an-array" }).ok, false);
    const badSettings = JSON.parse(raw);
    badSettings.profiles[0].settings.textScale = 999;
    assert.equal(validateDurableState(badSettings).ok, false);
    const badResource = JSON.parse(raw);
    badResource.profiles[0].resources.gold = -1;
    assert.equal(validateDurableState(badResource).ok, false);
    const badSession = JSON.parse(raw);
    badSession.sessions[0].profileId = "p_missing";
    assert.equal(validateDurableState(badSession).ok, false);
    const badIdempotency = JSON.parse(raw);
    badIdempotency.idempotency[0].record.key = "mismatched";
    assert.equal(validateDurableState(badIdempotency).ok, false);
    assert.equal(validateDurableState(JSON.parse(serializeDurableState(store, clock.now()))).ok, true);

    const reloaded = createDurableStore({ stateDir, now: clock.now });
    assert.equal(reloaded.loadReport.loaded, true);
    assert.equal(reloaded.loadReport.quarantinedPath, null);
    assert.deepEqual(Array.from(reloaded.profiles.entries()), Array.from(store.profiles.entries()));
    assert.deepEqual(Array.from(reloaded.sessions.entries()), Array.from(store.sessions.entries()));
    assert.deepEqual(Array.from(reloaded.idempotency.entries()), Array.from(store.idempotency.entries()));
    assert.deepEqual(Array.from(reloaded.telemetry.entries()), Array.from(store.telemetry.entries()));
    assert.deepEqual(reloaded.profiles.get(guest.profileId), store.profiles.get(guest.profileId));
    assert.deepEqual(reloaded.sessions.get(Array.from(store.sessions.keys())[0]), store.sessions.get(Array.from(store.sessions.keys())[0]));
  });
});

test("progress, settings, boosts and telemetry survive page reload and service restart", async () => {
  await withTempDir(async (stateDir) => {
    const clock = createClock();
    let { server, store } = await startDurableServer(stateDir, clock);
    let token;
    let profileId;
    let claimedBody;
    try {
      const guest = await httpJson(`${server.url}/api/auth/guest`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ displayName: "Kael", archetype: "Ember Warden" }),
      });
      assert.equal(guest.status, 201, JSON.stringify(guest.body));
      token = guest.body.session.token;
      profileId = guest.body.profile.id;
      assert.equal(store.loadReport.loaded, false);

      const saved = await httpJson(`${server.url}/api/save`, {
        method: "PUT",
        headers: authHeaders(token, { "content-type": "application/json" }),
        body: JSON.stringify({
          schemaVersion: 1,
          baseSequence: 0,
          progress: { floorCleared: 1 },
          resources: { gold: 250, emberShards: 4, gems: 0 },
          settings: { textScale: 125, colorblind: "deuteranopia", highContrast: true, audio: { master: 0.5, music: 0.5, sfx: 0.5 } },
        }),
      });
      assert.equal(saved.status, 200, JSON.stringify(saved.body));
      assert.equal(saved.body.serverSequence, 1);

      const boost = await httpJson(`${server.url}/api/idle/boost`, {
        method: "POST",
        headers: authHeaders(token, { "content-type": "application/json", "idempotency-key": "restart-boost-1" }),
        body: JSON.stringify({ idempotencyKey: "restart-boost-1" }),
      });
      assert.equal(boost.status, 200, JSON.stringify(boost.body));
      assert.equal(boost.body.boosts.armed, true);
      assert.equal(boost.body.serverSequence, 2);

      clock.advance(45 * 60 * 1000);
      const claim = await httpJson(`${server.url}/api/idle/claim`, {
        method: "POST",
        headers: authHeaders(token, { "content-type": "application/json", "idempotency-key": "restart-claim-1" }),
        body: JSON.stringify({ idempotencyKey: "restart-claim-1" }),
      });
      assert.equal(claim.status, 200, JSON.stringify(claim.body));
      assert.equal(claim.body.claim.boostApplied, true);
      assert.ok(claim.body.claim.rewards.gold > 0);
      claimedBody = claim.body;

      const telemetry = await httpJson(`${server.url}/api/telemetry`, {
        method: "POST",
        headers: authHeaders(token, { "content-type": "application/json" }),
        body: JSON.stringify({ schemaVersion: 1, events: [{ name: "idle_claim", value: claim.body.claim.appliedMs }] }),
      });
      assert.equal(telemetry.status, 202, JSON.stringify(telemetry.body));
    } finally {
      await server.close();
    }

    // Service restart: a fresh store + handler reads the same state directory.
    ({ server, store } = await startDurableServer(stateDir, clock));
    try {
      assert.equal(store.loadReport.loaded, true);
      const session = await httpJson(`${server.url}/api/auth/session`, { headers: authHeaders(token) });
      assert.equal(session.status, 200, JSON.stringify(session.body));
      assert.equal(session.body.profile.id, profileId);
      assert.equal(session.body.profile.displayName, "Kael");
      assert.equal(session.body.serverSequence, claimedBody.serverSequence);

      const save = await httpJson(`${server.url}/api/save`, { headers: authHeaders(token) });
      assert.equal(save.status, 200, JSON.stringify(save.body));
      assert.equal(save.body.save.progress.floorCleared, claimedBody.claim.floorClearedAfter);
      assert.deepEqual(save.body.save.resources, claimedBody.resources);
      assert.equal(save.body.save.settings.textScale, 125);
      assert.equal(save.body.save.settings.colorblind, "deuteranopia");
      assert.equal(save.body.save.settings.highContrast, true);
      assert.deepEqual(save.body.save.settings.audio, { master: 0.5, music: 0.5, sfx: 0.5 });
      assert.deepEqual(save.body.save.boosts, claimedBody.boosts);
      assert.equal(save.body.save.boosts.armed, false, "positive claim consumed the armed boost");
      assert.equal(save.body.serverSequence, claimedBody.serverSequence);

      const progress = await httpJson(`${server.url}/api/progress`, { headers: authHeaders(token) });
      assert.equal(progress.status, 200, JSON.stringify(progress.body));
      assert.equal(progress.body.progress.appliedMs, 0, "lastIdleAtMs was restored from the claim");
      assert.equal(progress.body.resources.gold, claimedBody.resources.gold);

      // A later write after restart continues the same monotonic sequence.
      const updated = await httpJson(`${server.url}/api/save`, {
        method: "PUT",
        headers: authHeaders(token, { "content-type": "application/json" }),
        body: JSON.stringify({ schemaVersion: 1, baseSequence: save.body.serverSequence, settings: { textScale: 145 } }),
      });
      assert.equal(updated.status, 200, JSON.stringify(updated.body));
      assert.equal(updated.body.save.settings.textScale, 145);
      assert.equal(updated.body.save.settings.colorblind, "deuteranopia");
    } finally {
      await server.close();
    }
  });
});

test("idempotent claim and boost replay their stored outcomes after service restart", async () => {
  await withTempDir(async (stateDir) => {
    const clock = createClock();
    let { server } = await startDurableServer(stateDir, clock);
    let token;
    let profileId;
    let claimBody;
    let boostBody;
    try {
      const guest = await httpJson(`${server.url}/api/auth/guest`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      });
      assert.equal(guest.status, 201, JSON.stringify(guest.body));
      token = guest.body.session.token;
      profileId = guest.body.profile.id;

      const boost = await httpJson(`${server.url}/api/idle/boost`, {
        method: "POST",
        headers: authHeaders(token, { "content-type": "application/json", "idempotency-key": "replay-boost-1" }),
        body: JSON.stringify({ idempotencyKey: "replay-boost-1" }),
      });
      assert.equal(boost.status, 200, JSON.stringify(boost.body));
      boostBody = boost.body;

      clock.advance(30 * 60 * 1000);
      const claim = await httpJson(`${server.url}/api/idle/claim`, {
        method: "POST",
        headers: authHeaders(token, { "content-type": "application/json", "idempotency-key": "replay-claim-1" }),
        body: JSON.stringify({ idempotencyKey: "replay-claim-1" }),
      });
      assert.equal(claim.status, 200, JSON.stringify(claim.body));
      claimBody = claim.body;
    } finally {
      await server.close();
    }

    ({ server } = await startDurableServer(stateDir, clock));
    try {
      const before = await httpJson(`${server.url}/api/save`, { headers: authHeaders(token) });
      assert.equal(before.status, 200);

      const boostReplay = await httpJson(`${server.url}/api/idle/boost`, {
        method: "POST",
        headers: authHeaders(token, { "content-type": "application/json", "idempotency-key": "replay-boost-1" }),
        body: JSON.stringify({ idempotencyKey: "replay-boost-1" }),
      });
      assert.equal(boostReplay.status, 200, JSON.stringify(boostReplay.body));
      assert.equal(boostReplay.headers.get("idempotency-replayed"), "true");
      assert.deepEqual(boostReplay.body, boostBody);

      const claimReplay = await httpJson(`${server.url}/api/idle/claim`, {
        method: "POST",
        headers: authHeaders(token, { "content-type": "application/json", "idempotency-key": "replay-claim-1" }),
        body: JSON.stringify({ idempotencyKey: "replay-claim-1" }),
      });
      assert.equal(claimReplay.status, 200, JSON.stringify(claimReplay.body));
      assert.equal(claimReplay.headers.get("idempotency-replayed"), "true");
      assert.deepEqual(claimReplay.body, claimBody, "stored response body is replayed byte-for-byte");

      const afterReplay = await httpJson(`${server.url}/api/save`, { headers: authHeaders(token) });
      assert.deepEqual(afterReplay.body.save.resources, before.body.save.resources);
      assert.equal(afterReplay.body.serverSequence, before.body.serverSequence);
      assert.equal(afterReplay.body.save.boosts.available, before.body.save.boosts.available);

      // A different key right after a claim credits nothing again (single credit).
      const secondClaim = await httpJson(`${server.url}/api/idle/claim`, {
        method: "POST",
        headers: authHeaders(token, { "content-type": "application/json", "idempotency-key": "replay-claim-2" }),
        body: JSON.stringify({ idempotencyKey: "replay-claim-2" }),
      });
      assert.equal(secondClaim.status, 200, JSON.stringify(secondClaim.body));
      assert.equal(secondClaim.headers.get("idempotency-replayed"), null);
      assert.equal(secondClaim.body.claim.appliedMs, 0);
      assert.deepEqual(secondClaim.body.claim.rewards, { gold: 0, emberShards: 0 });
      assert.deepEqual(secondClaim.body.resources, before.body.save.resources);
      assert.equal(secondClaim.body.serverSequence, before.body.serverSequence + 1);

      const finalSave = await httpJson(`${server.url}/api/save`, { headers: authHeaders(token) });
      assert.equal(finalSave.body.serverSequence, before.body.serverSequence + 1);
      assert.deepEqual(finalSave.body.save.resources, before.body.save.resources);
    } finally {
      await server.close();
    }
  });
});

test("corrupt or invalid state files are quarantined and the store starts clean without crashing", async () => {
  await withTempDir(async (stateDir) => {
    const stateFile = join(stateDir, DURABLE_STATE_FILENAME);
    const clock = createClock();
    const garbage = "{ this is not valid JSON";
    writeFileSync(stateFile, garbage, "utf8");
    const logs = [];
    const store = createDurableStore({ stateDir, now: clock.now, logger: (message) => logs.push(message) });
    assert.equal(store.loadReport.loaded, false);
    assert.equal(store.loadReport.quarantinedPath !== null, true);
    assert.ok(existsSync(store.loadReport.quarantinedPath));
    assert.equal(readFileSync(store.loadReport.quarantinedPath, "utf8"), garbage);
    assert.equal(store.loadReport.error !== null, true);
    assert.equal(store.profiles.size, 0);
    assert.equal(logs.length, 1);
    assert.equal(existsSync(stateFile), false, "quarantined file was moved, not left to be overwritten");

    const handler = createApiHandler({ store, now: clock.now });
    const guest = createGuest(handler);
    assert.equal(store.profiles.has(guest.profileId), true);
    const recovered = parseDurableState(readFileSync(stateFile, "utf8"));
    assert.equal(recovered.ok, true, recovered.ok ? "" : JSON.stringify(recovered.issues));

    // Valid JSON with an invalid shape is quarantined the same way.
    const schemaBroken = JSON.stringify({
      format: "towerrpg.state",
      schemaVersion: 1,
      savedAtMs: clock.now(),
      profiles: [{ id: "p_bad", displayName: "" }],
      sessions: [],
      idempotency: [],
      telemetry: [],
    });
    writeFileSync(stateFile, schemaBroken, "utf8");
    const second = createDurableStore({ stateDir, now: clock.now });
    assert.equal(second.loadReport.loaded, false);
    assert.ok(second.loadReport.quarantinedPath);
    assert.equal(readFileSync(second.loadReport.quarantinedPath, "utf8"), schemaBroken);
    assert.equal(second.profiles.size, 0);
    assert.notEqual(second.loadReport.quarantinedPath, store.loadReport.quarantinedPath);
    const quarantined = readdirSync(stateDir).filter((name) => name.startsWith(`${DURABLE_STATE_FILENAME}.corrupt-`));
    assert.equal(quarantined.length, 2);
  });
});

test("HTTP server can serve the built static app and API from one local origin", async () => {
  await withTempDir(async (stateDir) => {
    const clock = createClock();
    const distDir = join(stateDir, "dist");
    mkdirSync(join(distDir, "assets"), { recursive: true });
    writeFileSync(join(distDir, "index.html"), "<!doctype html><title>TowerRPG</title>", "utf8");
    writeFileSync(join(distDir, "assets", "main.js"), "console.log('ok');", "utf8");
    const { server } = await startDurableServer(stateDir, clock, { serverOptions: { staticDir: distDir } });
    try {
      const index = await fetch(`${server.url}/`);
      assert.equal(index.status, 200);
      assert.match(index.headers.get("content-type") ?? "", /^text\/html/);
      assert.equal(await index.text(), "<!doctype html><title>TowerRPG</title>");

      const asset = await fetch(`${server.url}/assets/main.js`);
      assert.equal(asset.status, 200);
      assert.match(asset.headers.get("content-type") ?? "", /^text\/javascript/);
      assert.equal(await asset.text(), "console.log('ok');");

      const traversal = await fetch(`${server.url}/..%2f..%2fpackage.json`);
      assert.equal(traversal.status, 403);

      const health = await httpJson(`${server.url}/healthz`);
      assert.equal(health.status, 200);
      assert.equal(health.body.status, "ok");
    } finally {
      await server.close();
    }
  });
});

test("durable store state matches default settings and rejects a non-object root", async () => {
  await withTempDir(async (stateDir) => {
    const clock = createClock();
    const store = createDurableStore({ stateDir, now: clock.now });
    const handler = createApiHandler({ store, now: clock.now });
    const guest = createGuest(handler);
    assert.deepEqual(store.profiles.get(guest.profileId).settings, DEFAULT_SETTINGS);
    writeFileSync(join(stateDir, DURABLE_STATE_FILENAME), "[]", "utf8");
    const recovered = createDurableStore({ stateDir, now: clock.now });
    assert.equal(recovered.loadReport.loaded, false);
    assert.ok(recovered.loadReport.quarantinedPath);
    assert.equal(recovered.profiles.size, 0);
  });
});
