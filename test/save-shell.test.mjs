import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createSaveApiClient,
  createSaveSyncClient,
  bootstrapGuestSave,
  loadGuestSession,
  saveGuestSession,
  clearGuestSession,
  GUEST_SESSION_KEY,
} from "../src/app/save-api.ts";
import { createSettingsStore, createShellController, defaultSettings } from "../src/app/settings-store.ts";
import { createDurableStore } from "../src/server/store.ts";
import { startHttpServer } from "../src/server/http-server.mjs";

class MemoryStorage {
  constructor(initial = {}) {
    this.map = new Map(Object.entries(initial));
  }
  getItem(key) {
    return this.map.has(key) ? this.map.get(key) : null;
  }
  setItem(key, value) {
    this.map.set(key, String(value));
  }
  removeItem(key) {
    this.map.delete(key);
  }
  snapshot() {
    return Object.fromEntries(this.map.entries());
  }
}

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

async function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), "towerrpg-shell-"));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function startDurableServer(stateDir, clock) {
  const store = createDurableStore({ stateDir, now: clock.now });
  const server = await startHttpServer({ now: clock.now, store });
  return { server, store };
}

const validSession = (overrides = {}) => ({
  token: "a".repeat(64),
  profileId: "p_0123456789abcdef0123456789abcdef",
  displayName: "Kael",
  archetype: "Ember Warden",
  createdAtMs: 1_800_000_000_000,
  expiresAtMs: 1_802_592_000_000,
  ...overrides,
});

const tick = () => new Promise((resolve) => setImmediate(resolve));

test("guest session descriptor validates, round-trips and survives storage failures", () => {
  const storage = new MemoryStorage();
  assert.equal(loadGuestSession(null), null);
  assert.equal(loadGuestSession(storage), null);
  saveGuestSession(storage, validSession());
  assert.deepEqual(loadGuestSession(storage), validSession());
  assert.equal(storage.getItem(GUEST_SESSION_KEY).includes(validSession().token), true);

  storage.setItem(GUEST_SESSION_KEY, "{not-json");
  assert.equal(loadGuestSession(storage), null);
  storage.setItem(GUEST_SESSION_KEY, JSON.stringify(validSession({ token: "short" })));
  assert.equal(loadGuestSession(storage), null);
  storage.setItem(GUEST_SESSION_KEY, JSON.stringify(validSession({ expiresAtMs: "never" })));
  assert.equal(loadGuestSession(storage), null);

  const throwing = {
    getItem: () => { throw new Error("denied"); },
    setItem: () => { throw new Error("denied"); },
    removeItem: () => { throw new Error("denied"); },
  };
  assert.equal(loadGuestSession(throwing), null);
  assert.doesNotThrow(() => saveGuestSession(throwing, validSession()));
  assert.doesNotThrow(() => clearGuestSession(throwing));
});

test("shell save sync persists session, settings and progress across reload and service restart", async () => {
  await withTempDir(async (stateDir) => {
    const clock = createClock();
    let { server } = await startDurableServer(stateDir, clock);
    const storage1 = new MemoryStorage();
    const profile = { displayName: "Kael", archetype: "Ember Warden" };
    let client = createSaveSyncClient({ storage: storage1, baseUrl: server.url, profile });
    let token;
    let profileId;
    try {
      const boot = await client.bootstrap();
      assert.equal(boot.online, true);
      assert.equal(boot.created, true);
      assert.ok(boot.session);
      token = boot.session.token;
      profileId = boot.session.profileId;
      assert.match(token, /^[a-f0-9]{64}$/);
      assert.equal(boot.save.player.name, "Kael");
      assert.equal(boot.save.progress.floorCleared, 0);
      assert.deepEqual(loadGuestSession(storage1), boot.session);

      const settings = { ...defaultSettings(), textScale: 125, colorblind: "deuteranopia", audio: { master: 0.5, music: 0.5, sfx: 0.5 } };
      const savedSettings = await client.putSettings(settings);
      assert.equal(savedSettings.ok, true, JSON.stringify(savedSettings));
      assert.equal(savedSettings.save.settings.textScale, 125);
      assert.equal(savedSettings.save.settings.colorblind, "deuteranopia");

      const savedProgress = await client.putProgress({ floorCleared: 3, resources: { gold: 250, emberShards: 4, gems: 0 } });
      assert.equal(savedProgress.ok, true, JSON.stringify(savedProgress));
      assert.equal(savedProgress.save.progress.floorCleared, 3);
      assert.deepEqual(savedProgress.save.resources, { gold: 250, emberShards: 4, gems: 0 });
    } finally {
      client.dispose();
      await server.close();
    }

    // Browser reload + service restart: copy the persisted localStorage and reopen the state dir.
    const storage2 = new MemoryStorage(storage1.snapshot());
    ({ server } = await startDurableServer(stateDir, clock));
    client = createSaveSyncClient({ storage: storage2, baseUrl: server.url, profile });
    let sequenceAfterRestore;
    try {
      const boot = await client.bootstrap();
      assert.equal(boot.online, true);
      assert.equal(boot.created, false, "stored guest token restored instead of creating a new guest");
      assert.ok(boot.session);
      assert.equal(boot.session.token, token);
      assert.equal(boot.session.profileId, profileId);
      assert.equal(boot.save.settings.textScale, 125);
      assert.equal(boot.save.settings.colorblind, "deuteranopia");
      assert.deepEqual(boot.save.settings.audio, { master: 0.5, music: 0.5, sfx: 0.5 });
      assert.equal(boot.save.progress.floorCleared, 3);
      assert.deepEqual(boot.save.resources, { gold: 250, emberShards: 4, gems: 0 });
      sequenceAfterRestore = boot.serverSequence;

      const more = await client.putProgress({ resources: { gold: 275, emberShards: 4, gems: 0 } });
      assert.equal(more.ok, true, JSON.stringify(more));
      assert.deepEqual(more.save.resources, { gold: 275, emberShards: 4, gems: 0 });
      assert.equal(more.save.progress.floorCleared, 3);
    } finally {
      client.dispose();
      await server.close();
    }

    // A second reload/restart restores the post-restart progress and continues the sequence.
    const storage3 = new MemoryStorage(storage2.snapshot());
    ({ server } = await startDurableServer(stateDir, clock));
    client = createSaveSyncClient({ storage: storage3, baseUrl: server.url, profile });
    try {
      const boot = await client.bootstrap();
      assert.equal(boot.created, false);
      assert.equal(boot.session.token, token);
      assert.equal(boot.save.progress.floorCleared, 3);
      assert.deepEqual(boot.save.resources, { gold: 275, emberShards: 4, gems: 0 });
      assert.equal(boot.save.settings.textScale, 125);
      assert.equal(boot.serverSequence, sequenceAfterRestore + 1);
    } finally {
      client.dispose();
      await server.close();
    }
  });
});

test("bootstrap recovers from an expired session token and preserves the stored one when offline", async () => {
  const stale = validSession({ token: "b".repeat(64), profileId: "p_stale" });
  const storage = new MemoryStorage({ [GUEST_SESSION_KEY]: JSON.stringify(stale) });
  const calls = [];
  const newToken = "c".repeat(64);
  const fetchMock = async (url, init) => {
    calls.push({ url, method: init?.method ?? "GET", auth: init?.headers?.authorization ?? null });
    if (url === "/api/save" && calls.filter((c) => c.url === "/api/save").length === 1) {
      return { ok: false, status: 401, json: async () => ({ error: { code: "unauthorized", message: "expired" } }) };
    }
    if (url === "/api/auth/guest") {
      assert.equal(init.method, "POST");
      return {
        ok: true,
        status: 201,
        json: async () => ({
          ok: true,
          serverTimeMs: 1_800_000_000_000,
          serverSequence: 0,
          profile: { id: "p_new", displayName: "Kael", archetype: "Ember Warden" },
          session: { token: newToken, createdAtMs: 1_800_000_000_000, expiresAtMs: 1_802_592_000_000 },
        }),
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        serverSequence: 0,
        save: {
          schemaVersion: 1,
          player: { name: "Kael", archetype: "Ember Warden" },
          progress: { floorCleared: 0, floorCount: 10, idleProgressMs: 0, lastIdleAtMs: 1_800_000_000_000 },
          resources: { gold: 0, emberShards: 0, gems: 0 },
          boosts: { available: 1, armed: false },
          settings: defaultSettings(),
          settingsMeta: {},
          updatedAtMs: 1_800_000_000_000,
        },
      }),
    };
  };
  const result = await bootstrapGuestSave({ storage, fetch: fetchMock, profile: { displayName: "Kael", archetype: "Ember Warden" } });
  assert.equal(result.online, true);
  assert.equal(result.created, true);
  assert.equal(result.session.token, newToken);
  assert.equal(calls[0].url, "/api/save");
  assert.equal(calls[0].auth, `Bearer ${stale.token}`);
  assert.equal(calls[1].url, "/api/auth/guest");
  assert.equal(loadGuestSession(storage).token, newToken);

  // Offline: keep the stored session so the next reload can retry; never throw.
  const offlineStorage = new MemoryStorage({ [GUEST_SESSION_KEY]: JSON.stringify(validSession()) });
  const offline = await bootstrapGuestSave({
    storage: offlineStorage,
    fetch: async () => { throw new Error("connection refused"); },
  });
  assert.equal(offline.online, false);
  assert.equal(offline.created, false);
  assert.equal(offline.session.token, validSession().token);
  assert.equal(loadGuestSession(offlineStorage).token, validSession().token);
  assert.equal(offline.save, null);
});

test("save API client sends the bearer token and relays claim/boost responses without changing HUD events", async () => {
  await withTempDir(async (stateDir) => {
    const clock = createClock();
    const { server } = await startDurableServer(stateDir, clock);
    try {
      const boot = await bootstrapGuestSave({
        storage: new MemoryStorage(),
        baseUrl: server.url,
        profile: { displayName: "Kael", archetype: "Ember Warden" },
      });
      assert.equal(boot.online, true);
      clock.advance(30 * 60 * 1000);

      const events = [];
      const responses = [];
      const client = createSaveApiClient(
        { now: () => clock.now() },
        {
          emit: (event) => events.push(event),
          onResponse: (command, response) => responses.push({ command, ...response }),
        },
        { baseUrl: server.url, getAuthToken: () => boot.session.token },
      );
      const claimOutcome = await client.claimIdle({ idempotencyKey: "shell-claim-1" });
      assert.deepEqual(claimOutcome, { ok: true });
      assert.deepEqual(events, [{ type: "session:claim-result", ok: true }]);
      assert.equal(responses.length, 1);
      assert.equal(responses[0].command, "claimIdle");
      assert.equal(responses[0].status, 200);
      assert.ok(responses[0].body.claim.rewards.gold > 0);
      assert.equal(responses[0].body.claim.idempotencyKey, "shell-claim-1");

      const boostOutcome = await client.useBoost({ idempotencyKey: "shell-boost-1" });
      assert.deepEqual(boostOutcome, { ok: true });
      assert.deepEqual(events.at(-1), { type: "session:boost-result", ok: true });
      assert.equal(responses.at(-1).command, "useBoost");
      assert.equal(responses.at(-1).body.boost.boostArmed, true);
      client.dispose();

      const unauthorized = createSaveApiClient(
        { now: () => 0 },
        { emit: (event) => events.push(event) },
        { baseUrl: server.url, getAuthToken: () => null },
      );
      assert.deepEqual(await unauthorized.claimIdle({ idempotencyKey: "unauth-claim" }), { ok: false, error: "request failed (401)" });
      unauthorized.dispose();
    } finally {
      await server.close();
    }
  });
});

test("shell controller restores saved floor/resources, reports progress changes and applies claim rewards", async () => {
  const settings = createSettingsStore({ initial: defaultSettings() });
  const progressCalls = [];
  const events = [];
  const requests = [];
  let resolveClaim = null;
  const fetchMock = (url, init) => {
    requests.push({ url, init });
    return new Promise((resolve) => {
      resolveClaim = resolve;
    });
  };
  const token = "d".repeat(64);
  const controller = createShellController({
    settings,
    initialScene: { context: "ok", paused: false, quality: "mid" },
    now: () => 100,
    schedule: (flush) => {
      flush();
      return () => {};
    },
    initialProgress: {
      floorCleared: 2,
      floorCount: 10,
      resources: { gold: 120, emberShards: 3, gems: 1 },
      playerName: "Kael",
      archetype: "Ember Warden",
    },
    getAuthToken: () => token,
    onProgress: (progress) => progressCalls.push(progress),
    fetch: fetchMock,
    seed: 1,
  });
  controller.events((event) => events.push(event));
  const restored = controller.snapshot();
  assert.equal(restored.combat.floor.current, 3, "floorCleared 2 resumes on floor 3");
  assert.equal(restored.combat.resources.gold, 120);
  assert.equal(restored.combat.resources.emberShards, 3);
  assert.equal(restored.combat.resources.gems, 1);
  assert.equal(restored.combat.player.name, "Kael");
  assert.equal(progressCalls.length, 0, "restore itself does not trigger a save");

  controller.commands.ascendFloor();
  assert.equal(controller.snapshot().combat.floor.current, 4);
  assert.ok(progressCalls.length >= 1);
  assert.equal(progressCalls.at(-1).floorCleared, 3);
  assert.equal(progressCalls.at(-1).floorCount, 10);

  controller.commands.claimIdle({ idempotencyKey: "shell-claim-1" });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "/api/idle/claim");
  assert.equal(requests[0].init.headers.authorization, `Bearer ${token}`);
  assert.equal(requests[0].init.headers["idempotency-key"], "shell-claim-1");
  resolveClaim({
    ok: true,
    status: 200,
    json: async () => ({
      ok: true,
      serverTimeMs: 1_800_000_000_000,
      serverSequence: 3,
      claim: { idempotencyKey: "shell-claim-1", floorClearedAfter: 4, progressMs: 500 },
      resources: { gold: 999, emberShards: 8, gems: 1 },
      boosts: { available: 0, armed: true },
    }),
  });
  await tick();
  const afterClaim = controller.snapshot();
  assert.equal(afterClaim.combat.resources.gold, 999);
  assert.equal(afterClaim.combat.resources.emberShards, 8);
  assert.equal(afterClaim.combat.floor.current, 5, "claim floorClearedAfter 4 advances to floor 5");
  assert.deepEqual(
    events.filter((event) => event.type === "session:claim-result"),
    [{ type: "session:claim-result", ok: true }],
  );
  assert.equal(progressCalls.at(-1).floorCleared, 4);
  assert.equal(progressCalls.at(-1).resources.gold, 999);
  controller.dispose();
});
