import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import { createApiHandler } from "../src/server/handler.ts";
import { startHttpServer } from "../src/server/http-server.mjs";
import { createInMemoryStore, countTelemetryEvents } from "../src/server/store.ts";
import { sha256Hex } from "../src/server/sha256.ts";
import { DEFAULT_SETTINGS } from "../src/server/contract.ts";
import { TIER1_BALANCE_CONFIG, TIER1_CONFIG_VERSION } from "../src/game/balance/config.ts";
import { defaultSettings } from "../src/app/settings-store.ts";

const CAP_MS = 8 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const SETTINGS_KEYS = Object.keys(DEFAULT_SETTINGS);

function createClock(start = 1_800_000_000_000) {
  let current = start;
  return {
    now: () => current,
    current: () => current,
    advance: (ms) => {
      current += ms;
    },
    set: (value) => {
      current = value;
    },
  };
}

function makeHandler(options = {}) {
  const clock = createClock();
  const handler = createApiHandler({ ...options, now: clock.now });
  return { handler, clock };
}

function call(handler, method, path, options = {}) {
  const headers = { ...(options.headers ?? {}) };
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  let body = options.body;
  if (body !== undefined) {
    if (options.contentType !== null) headers["content-type"] = options.contentType ?? "application/json";
    if (typeof body !== "string") body = JSON.stringify(body);
  }
  return handler.handle({
    method,
    path,
    headers,
    body,
    remoteAddress: options.remoteAddress ?? "127.0.0.1",
  });
}

function createGuest(handler, options = {}) {
  const response = call(handler, "POST", "/api/auth/guest", {
    body: options.body ?? {},
    remoteAddress: options.remoteAddress,
  });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  return {
    token: response.body.session.token,
    profileId: response.body.profile.id,
    profile: response.body.profile,
    session: response.body.session,
    response,
  };
}

function assertError(response, status, code) {
  assert.equal(response.status, status, JSON.stringify(response.body));
  assert.ok(response.body && typeof response.body === "object");
  assert.equal(typeof response.body.error, "object");
  assert.equal(response.body.error.code, code);
  assert.equal(typeof response.body.error.message, "string");
  assert.ok(response.body.error.message.length > 0);
  assert.equal(typeof response.body.serverTimeMs, "number");
}

function expectValidationError(response, path) {
  assertError(response, 400, "validation_error");
  const issues = response.body.error.details?.issues;
  assert.ok(Array.isArray(issues) && issues.length > 0, "expected validation issues");
  if (path !== undefined) {
    assert.ok(
      issues.some((issue) => issue.path === path),
      `expected issue at ${path}, got ${JSON.stringify(issues)}`,
    );
  }
}

function postIdempotent(handler, path, token, key, options = {}) {
  const headers = { ...(options.headers ?? {}) };
  if (!options.omitHeader) headers["idempotency-key"] = options.headerKey ?? key;
  const body = options.body ?? { idempotencyKey: key };
  return call(handler, "POST", path, { token, headers, body, contentType: options.contentType });
}

function claim(handler, token, key, options = {}) {
  return postIdempotent(handler, "/api/idle/claim", token, key, options);
}

function boost(handler, token, key, options = {}) {
  return postIdempotent(handler, "/api/idle/boost", token, key, options);
}

const clone = (value) => JSON.parse(JSON.stringify(value));

test("shared HUD settings defaults and SHA-256 hashing stay aligned with the app", () => {
  assert.deepEqual(DEFAULT_SETTINGS, defaultSettings());
  assert.deepEqual(Object.keys(DEFAULT_SETTINGS), SETTINGS_KEYS);
  for (const sample of ["", "abc", "token-123", "x".repeat(777)]) {
    const expected = createHash("sha256").update(sample).digest("hex");
    assert.equal(sha256Hex(sample), expected);
  }
});

test("GET /healthz returns the documented unauthenticated shape and degrades to 503", () => {
  let health = { db: "ok", diskFreeMb: 2048 };
  const { handler } = makeHandler({
    service: { version: "1.2.3", release: "release-abc" },
    health: () => health,
  });

  const ok = call(handler, "GET", "/healthz");
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body, {
    status: "ok",
    version: "1.2.3",
    release: "release-abc",
    db: "ok",
    disk_free_mb: 2048,
  });
  assert.match(ok.headers["content-type"], /^application\/json/);
  assert.equal(ok.headers["cache-control"], "no-store");

  health = { db: "error", diskFreeMb: 2048 };
  const dbFail = call(handler, "GET", "/healthz");
  assert.equal(dbFail.status, 503);
  assert.deepEqual(dbFail.body, {
    status: "degraded",
    version: "1.2.3",
    release: "release-abc",
    db: "error",
    disk_free_mb: 2048,
  });

  health = { db: "ok", diskFreeMb: 99 };
  const diskFail = call(handler, "GET", "/healthz");
  assert.equal(diskFail.status, 503);
  assert.equal(diskFail.body.status, "degraded");
  assert.equal(diskFail.body.db, "ok");
  assert.equal(diskFail.body.disk_free_mb, 99);

  const wrongMethod = call(handler, "POST", "/healthz");
  assertError(wrongMethod, 405, "method_not_allowed");
  assert.equal(wrongMethod.headers.allow, "GET");
});

test("guest auth issues an opaque bearer session, validates requests, and revokes on logout", () => {
  const { handler, clock } = makeHandler();
  const guest = createGuest(handler, { body: { displayName: " Kael ", archetype: "Ember Warden" } });
  assert.equal(guest.profile.displayName, "Kael");
  assert.equal(guest.profile.archetype, "Ember Warden");
  assert.equal(guest.response.body.serverTimeMs, clock.current());
  assert.match(guest.token, /^[a-f0-9]{64}$/);
  assert.equal(guest.session.createdAtMs, clock.current());
  assert.equal(guest.session.expiresAtMs - guest.session.createdAtMs, 30 * 24 * 60 * 60 * 1000);
  assert.equal(guest.response.body.serverSequence, 0);

  assert.equal(handler.store.sessions.has(guest.token), false, "token must be stored hashed, not raw");
  assert.equal(handler.store.sessions.has(sha256Hex(guest.token)), true);

  const session = call(handler, "GET", "/api/auth/session", { token: guest.token });
  assert.equal(session.status, 200);
  assert.equal(session.body.profile.id, guest.profileId);
  assert.equal(session.body.profile.displayName, "Kael");
  assert.equal(session.body.serverSequence, 0);
  assert.equal(JSON.stringify(session.body).includes(guest.token), false);
  assert.equal(session.body.session.expiresAtMs, guest.session.expiresAtMs);

  const missing = call(handler, "GET", "/api/progress");
  assertError(missing, 401, "unauthorized");
  assert.equal(missing.body.error.details.reason, "missing_token");

  const invalid = call(handler, "GET", "/api/progress", { token: "0".repeat(64) });
  assertError(invalid, 401, "unauthorized");
  assert.equal(invalid.body.error.details.reason, "invalid_token");

  const malformed = call(handler, "GET", "/api/progress", { headers: { authorization: "Basic abc" } });
  assertError(malformed, 401, "unauthorized");

  expectValidationError(
    call(handler, "POST", "/api/auth/guest", { body: { displayName: "   " } }),
    "displayName",
  );
  expectValidationError(
    call(handler, "POST", "/api/auth/guest", { body: { displayName: "Kael", extra: true } }),
    "extra",
  );
  expectValidationError(
    call(handler, "POST", "/api/auth/guest", { body: { displayName: "x".repeat(25) } }),
    "displayName",
  );
  expectValidationError(
    call(handler, "POST", "/api/auth/guest", { body: { archetype: "1bad" } }),
    "archetype",
  );
  const noContentType = call(handler, "POST", "/api/auth/guest", { body: {}, contentType: null });
  assertError(noContentType, 415, "unsupported_media_type");

  const logout = call(handler, "POST", "/api/auth/logout", { token: guest.token });
  assert.equal(logout.status, 200);
  assert.equal(logout.body.ok, true);
  assert.equal(logout.body.revokedAtMs, clock.current());
  assertError(call(handler, "GET", "/api/auth/session", { token: guest.token }), 401, "unauthorized");

  const expiring = makeHandler({ sessionTtlMs: 1000 });
  const shortGuest = createGuest(expiring.handler);
  expiring.clock.advance(1001);
  const expired = call(expiring.handler, "GET", "/api/auth/session", { token: shortGuest.token });
  assertError(expired, 401, "unauthorized");
  assert.equal(expired.body.error.details.reason, "session_expired");
});

test("server timestamps are authoritative and monotonic even if the clock moves backwards", () => {
  const { handler, clock } = makeHandler();
  const guest = createGuest(handler);
  assert.equal(guest.response.body.serverTimeMs, clock.current());

  clock.advance(1234);
  const first = call(handler, "GET", "/api/progress", {
    token: guest.token,
    headers: { date: "Wed, 01 Jan 2031 00:00:00 GMT", "x-client-time": "9999999999999" },
  });
  assert.equal(first.status, 200);
  assert.equal(first.body.serverTimeMs, clock.current());
  assert.equal(first.body.progress.appliedMs, 1234);
  const firstTimestamp = first.body.serverTimeMs;

  clock.advance(500);
  const second = call(handler, "GET", "/api/progress", { token: guest.token });
  assert.ok(second.body.serverTimeMs > firstTimestamp);
  const secondTimestamp = second.body.serverTimeMs;
  assert.equal(second.body.progress.appliedMs, 1734);

  clock.set(clock.current() - 10_000);
  const backwards = call(handler, "GET", "/api/progress", { token: guest.token });
  assert.equal(backwards.status, 200);
  assert.equal(backwards.body.serverTimeMs, secondTimestamp, "timestamp must be clamped non-decreasing");
  assert.equal(backwards.body.progress.appliedMs, 1734, "elapsed time must not go backwards");

  clock.advance(10_000);
  const stillClamped = call(handler, "GET", "/api/progress", { token: guest.token });
  assert.equal(stillClamped.body.serverTimeMs, secondTimestamp);
  assert.equal(stillClamped.body.progress.appliedMs, 1734);

  clock.set(secondTimestamp + 10);
  const after = call(handler, "GET", "/api/progress", { token: guest.token });
  assert.equal(after.body.serverTimeMs, secondTimestamp + 10);
  assert.equal(after.body.progress.appliedMs, 1744);
});

test("progress computes idle progression read-only and stops before the elite gate", () => {
  const { handler, clock } = makeHandler();
  const guest = createGuest(handler);

  const initial = call(handler, "GET", "/api/progress", { token: guest.token });
  assert.equal(initial.status, 200);
  assert.equal(initial.body.serverSequence, 0);
  assert.equal(initial.body.progress.awayMs, 0);
  assert.equal(initial.body.progress.appliedMs, 0);
  assert.equal(initial.body.progress.capMs, CAP_MS);
  assert.equal(initial.body.progress.capped, false);
  assert.equal(initial.body.progress.floorClearedBefore, 0);
  assert.equal(initial.body.progress.floorClearedAfter, 0);
  assert.equal(initial.body.progress.floorCount, 10);
  assert.equal(initial.body.progress.stoppedAtGate, null);
  assert.deepEqual(initial.body.progress.rewards, { gold: 0, emberShards: 0 });
  assert.deepEqual(initial.body.resources, { gold: 0, emberShards: 0, gems: 0 });

  clock.advance(30 * 60 * 1000);
  const progress = call(handler, "GET", "/api/progress", { token: guest.token });
  assert.equal(progress.status, 200);
  assert.equal(progress.body.serverSequence, 0, "GET progress must not mutate sequence");
  assert.equal(progress.body.progress.awayMs, 1_800_000);
  assert.equal(progress.body.progress.appliedMs, 1_800_000);
  assert.equal(progress.body.progress.capped, false);
  assert.equal(progress.body.progress.remainingCapMs, CAP_MS - 1_800_000);
  assert.equal(progress.body.progress.floorClearedAfter, 4);
  assert.equal(progress.body.progress.stoppedAtGate, 5);
  assert.equal(progress.body.progress.stoppedAtTierGate, false);
  assert.ok(progress.body.progress.clears.total > 0);
  assert.equal(progress.body.progress.clears.byFloor.length, 10);
  assert.ok(progress.body.progress.rewards.gold > 0);
  assert.deepEqual(progress.body.resources, { gold: 0, emberShards: 0, gems: 0 });

  const repeated = call(handler, "GET", "/api/progress?now=9999999999999", { token: guest.token });
  assert.deepEqual(repeated.body, progress.body, "repeated GET progress with an ignored query time is identical");
  assert.deepEqual(handler.store.profiles.get(guest.profileId).resources, { gold: 0, emberShards: 0, gems: 0 });
  assert.equal(handler.store.profiles.get(guest.profileId).serverSequence, 0);
});

test("idle cap is 8h and claim commits the preview rewards exactly once", () => {
  const { handler, clock } = makeHandler();
  const guest = createGuest(handler);
  clock.advance(12 * HOUR_MS);

  const preview = call(handler, "GET", "/api/progress", { token: guest.token });
  assert.equal(preview.status, 200);
  assert.equal(preview.body.progress.capMs, CAP_MS);
  assert.equal(preview.body.progress.awayMs, 12 * HOUR_MS);
  assert.equal(preview.body.progress.appliedMs, CAP_MS);
  assert.equal(preview.body.progress.capped, true);
  assert.equal(preview.body.progress.remainingCapMs, 0);
  assert.equal(preview.body.progress.floorClearedAfter, 4);
  assert.equal(preview.body.progress.stoppedAtGate, 5);
  assert.ok(preview.body.progress.rewards.gold > 0);

  const first = claim(handler, guest.token, "claim-cap-1");
  assert.equal(first.status, 200);
  assert.equal(first.body.serverTimeMs, clock.current());
  assert.equal(first.body.serverSequence, 1);
  assert.equal(first.body.claim.idempotencyKey, "claim-cap-1");
  assert.equal(first.body.claim.awayMs, 12 * HOUR_MS);
  assert.equal(first.body.claim.appliedMs, CAP_MS);
  assert.equal(first.body.claim.capped, true);
  assert.deepEqual(first.body.claim.rewards, preview.body.progress.rewards);
  assert.deepEqual(first.body.claim.baseRewards, preview.body.progress.baseRewards);
  assert.equal(first.body.claim.boostApplied, false);
  assert.equal(first.body.claim.boostMultiplier, 1);
  assert.equal(first.body.claim.floorClearedBefore, 0);
  assert.equal(first.body.claim.floorClearedAfter, 4);
  assert.equal(first.body.claim.progressMs, preview.body.progress.progressMs);
  assert.equal(first.body.claim.stoppedAtGate, 5);
  assert.equal(first.body.claim.stoppedAtTierGate, false);
  assert.deepEqual(first.body.resources, {
    gold: preview.body.progress.rewards.gold,
    emberShards: preview.body.progress.rewards.emberShards,
    gems: 0,
  });
  assert.deepEqual(first.body.boosts, { available: 1, armed: false });

  const second = claim(handler, guest.token, "claim-cap-2");
  assert.equal(second.status, 200);
  assert.equal(second.body.serverSequence, 2);
  assert.equal(second.body.claim.appliedMs, 0);
  assert.equal(second.body.claim.capped, false);
  assert.deepEqual(second.body.claim.rewards, { gold: 0, emberShards: 0 });
  assert.deepEqual(second.body.resources, first.body.resources, "a second claim with a new key must not double-credit");
});

test("idle progression reaches floor 10 and reports the tier gate stop", () => {
  const { handler, clock } = makeHandler();
  const guest = createGuest(handler);

  for (let floor = 0; floor < 10; floor += 1) {
    const save = call(handler, "PUT", "/api/save", {
      token: guest.token,
      body: { schemaVersion: 1, baseSequence: floor, progress: { floorCleared: floor + 1 } },
    });
    assert.equal(save.status, 200, JSON.stringify(save.body));
    assert.equal(save.body.serverSequence, floor + 1);
  }

  clock.advance(2 * HOUR_MS);
  const progress = call(handler, "GET", "/api/progress", { token: guest.token });
  assert.equal(progress.status, 200);
  assert.equal(progress.body.progress.floorClearedBefore, 10);
  assert.equal(progress.body.progress.floorClearedAfter, 10);
  assert.equal(progress.body.progress.floorCount, 10);
  assert.equal(progress.body.progress.stoppedAtTierGate, true);
  assert.equal(progress.body.progress.stoppedAtGate, null);
  assert.equal(progress.body.progress.clears.total, 0, "the Tier 1 boss floor is idle-unwinnable: idle stalls at the tier gate");
  assert.deepEqual(progress.body.progress.rewards, { gold: 0, emberShards: 0 });
});

test("idle claim is idempotent by key, never double-credits, and is scoped per profile", () => {
  const { handler, clock } = makeHandler();
  const guest = createGuest(handler);
  clock.advance(HOUR_MS);

  const preview = call(handler, "GET", "/api/progress", { token: guest.token });
  const first = claim(handler, guest.token, "claim-key-1");
  assert.equal(first.status, 200);
  assert.equal(first.body.claim.idempotencyKey, "claim-key-1");
  assert.deepEqual(first.body.claim.rewards, preview.body.progress.rewards);
  assert.equal(first.body.resources.gold, preview.body.progress.rewards.gold);
  assert.equal(first.headers["idempotency-replayed"], undefined);

  const replay = claim(handler, guest.token, "claim-key-1");
  assert.equal(replay.status, 200);
  assert.deepEqual(replay.body, first.body, "replay must return the identical outcome");
  assert.equal(replay.headers["idempotency-replayed"], "true");
  assert.deepEqual(handler.store.profiles.get(guest.profileId).resources, first.body.resources);
  assert.equal(handler.store.profiles.get(guest.profileId).serverSequence, first.body.serverSequence);

  const immediate = claim(handler, guest.token, "claim-key-2");
  assert.equal(immediate.status, 200);
  assert.equal(immediate.body.claim.appliedMs, 0);
  assert.deepEqual(immediate.body.claim.rewards, { gold: 0, emberShards: 0 });
  assert.deepEqual(immediate.body.resources, first.body.resources);

  const mismatch = postIdempotent(handler, "/api/idle/claim", guest.token, "claim-key-3", {
    headerKey: "different-key",
    body: { idempotencyKey: "claim-key-3" },
  });
  assertError(mismatch, 400, "idempotency_key_mismatch");

  const missingKey = claim(handler, guest.token, undefined, { body: {} });
  assertError(missingKey, 400, "missing_idempotency_key");

  const badKey = claim(handler, guest.token, "bad key!");
  expectValidationError(badKey, "idempotencyKey");

  const secondGuest = createGuest(handler);
  clock.advance(HOUR_MS);
  const otherProfile = claim(handler, secondGuest.token, "claim-key-1");
  assert.equal(otherProfile.status, 200);
  assert.ok(otherProfile.body.claim.rewards.gold > 0);
  assert.equal(otherProfile.body.claim.idempotencyKey, "claim-key-1");
  assert.deepEqual(handler.store.profiles.get(guest.profileId).resources, first.body.resources);
});

test("idempotency is scoped per operation and reports one in-flight request per key", () => {
  const store = createInMemoryStore();
  const { handler, clock } = makeHandler({ store });
  const guest = createGuest(handler);
  clock.advance(HOUR_MS);

  const inFlightKey = "inflight-claim";
  store.idempotency.set(`${guest.profileId}:claim:${inFlightKey}`, {
    scope: "claim",
    key: inFlightKey,
    status: "in_flight",
    createdAtMs: clock.current(),
  });
  const inFlight = claim(handler, guest.token, inFlightKey);
  assertError(inFlight, 409, "idempotency_in_flight");
  assert.equal(inFlight.headers["retry-after"], "1");
  assert.deepEqual(inFlight.body.error.details, { scope: "claim", key: inFlightKey });
  assert.deepEqual(handler.store.profiles.get(guest.profileId).resources, { gold: 0, emberShards: 0, gems: 0 });
  assert.equal(handler.store.profiles.get(guest.profileId).serverSequence, 0);

  const sharedKey = "shared-key";
  const boostResponse = boost(handler, guest.token, sharedKey);
  assert.equal(boostResponse.status, 200);
  const claimResponse = claim(handler, guest.token, sharedKey);
  assert.equal(claimResponse.status, 200, "claim and boost idempotency scopes are independent");
  assert.equal(claimResponse.body.claim.boostApplied, true);
  assert.ok(claimResponse.body.claim.rewards.gold > 0);
});

test("idle boost is idempotent, consumes one boost, and arms x2 for the next claim", () => {
  const { handler, clock } = makeHandler();
  const guest = createGuest(handler);
  clock.advance(HOUR_MS);

  const before = call(handler, "GET", "/api/progress", { token: guest.token });
  const baseGold = before.body.progress.baseRewards.gold;
  assert.ok(baseGold > 0);

  const first = boost(handler, guest.token, "boost-1");
  assert.equal(first.status, 200);
  assert.equal(first.body.serverSequence, 1);
  assert.equal(first.body.serverTimeMs, clock.current());
  assert.deepEqual(first.body.boost, {
    idempotencyKey: "boost-1",
    appliesTo: "next_idle_claim",
    boostMultiplier: 2,
    boostArmed: true,
    boostsAvailable: 0,
  });
  assert.deepEqual(first.body.boosts, { available: 0, armed: true });

  const replay = boost(handler, guest.token, "boost-1");
  assert.equal(replay.status, 200);
  assert.deepEqual(replay.body, first.body);
  assert.equal(replay.headers["idempotency-replayed"], "true");
  assert.equal(handler.store.profiles.get(guest.profileId).boostsAvailable, 0);
  assert.equal(handler.store.profiles.get(guest.profileId).boostArmed, true);
  assert.equal(handler.store.profiles.get(guest.profileId).serverSequence, 1);

  const unavailable = boost(handler, guest.token, "boost-2");
  assertError(unavailable, 409, "boost_unavailable");
  const unavailableReplay = boost(handler, guest.token, "boost-2");
  assert.equal(unavailableReplay.status, 409);
  assert.deepEqual(unavailableReplay.body, unavailable.body);
  assert.equal(unavailableReplay.headers["idempotency-replayed"], "true");
  assert.equal(handler.store.profiles.get(guest.profileId).serverSequence, 1);

  const boostedPreview = call(handler, "GET", "/api/progress", { token: guest.token });
  assert.equal(boostedPreview.body.progress.rewards.gold, baseGold * 2);
  assert.deepEqual(boostedPreview.body.progress.boost, { armed: true, applied: true, multiplier: 2 });

  const boostedClaim = claim(handler, guest.token, "claim-after-boost");
  assert.equal(boostedClaim.status, 200);
  assert.equal(boostedClaim.body.claim.boostApplied, true);
  assert.equal(boostedClaim.body.claim.boostMultiplier, 2);
  assert.equal(boostedClaim.body.claim.rewards.gold, baseGold * 2);
  assert.equal(boostedClaim.body.claim.baseRewards.gold, baseGold);
  assert.deepEqual(boostedClaim.body.boosts, { available: 0, armed: false });
  assert.equal(boostedClaim.body.resources.gold, baseGold * 2);

  clock.advance(HOUR_MS);
  const normalClaim = claim(handler, guest.token, "claim-normal");
  assert.equal(normalClaim.status, 200);
  assert.equal(normalClaim.body.claim.boostApplied, false);
  assert.equal(normalClaim.body.claim.boostMultiplier, 1);
  assert.deepEqual(normalClaim.body.claim.rewards, normalClaim.body.claim.baseRewards);

  const armed = makeHandler({ initialBoosts: 2 });
  const armedGuest = createGuest(armed.handler);
  assert.equal(boost(armed.handler, armedGuest.token, "b1").status, 200);
  const alreadyArmed = boost(armed.handler, armedGuest.token, "b2");
  assertError(alreadyArmed, 409, "boost_already_armed");
  assert.equal(armed.handler.store.profiles.get(armedGuest.profileId).boostsAvailable, 1);
  assert.equal(armed.handler.store.profiles.get(armedGuest.profileId).boostArmed, true);

  const zeroReward = makeHandler();
  const zeroGuest = createGuest(zeroReward.handler);
  assert.equal(boost(zeroReward.handler, zeroGuest.token, "z-boost").status, 200);
  const zeroClaim = claim(zeroReward.handler, zeroGuest.token, "z-claim");
  assert.equal(zeroClaim.status, 200);
  assert.equal(zeroClaim.body.claim.appliedMs, 0);
  assert.equal(zeroClaim.body.claim.boostApplied, false);
  assert.deepEqual(zeroClaim.body.boosts, { available: 0, armed: true }, "a zero-reward claim keeps the boost armed");
});

test("save exposes versioned state and resolves conflicts by newer server sequence", () => {
  const { handler, clock } = makeHandler();
  const guest = createGuest(handler);
  const createdAt = clock.current();

  const initial = call(handler, "GET", "/api/save", { token: guest.token });
  assert.equal(initial.status, 200);
  assert.equal(initial.body.serverSequence, 0);
  assert.equal(initial.body.serverTimeMs, createdAt);
  assert.equal(initial.body.save.schemaVersion, 1);
  assert.deepEqual(initial.body.save.player, { name: "Wanderer", archetype: "Vanguard" });
  assert.equal(initial.body.save.progress.floorCleared, 0);
  assert.equal(initial.body.save.progress.floorCount, 10);
  assert.equal(initial.body.save.progress.idleProgressMs, 0);
  assert.equal(initial.body.save.progress.lastIdleAtMs, createdAt);
  assert.deepEqual(initial.body.save.resources, { gold: 0, emberShards: 0, gems: 0 });
  assert.deepEqual(initial.body.save.boosts, { available: 1, armed: false });
  assert.deepEqual(initial.body.save.settings, DEFAULT_SETTINGS);
  for (const key of SETTINGS_KEYS) {
    assert.deepEqual(initial.body.save.settingsMeta[key], { updatedAtMs: createdAt, sequence: 0 });
  }

  const accepted = call(handler, "PUT", "/api/save", {
    token: guest.token,
    body: {
      schemaVersion: 1,
      baseSequence: 0,
      player: { name: "Kael", archetype: "Vanguard" },
      progress: { floorCleared: 1 },
      resources: { gold: 100, emberShards: 2, gems: 0 },
      settings: { textScale: 125, colorblind: "deuteranopia" },
    },
  });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  assert.equal(accepted.body.serverTimeMs, createdAt);
  assert.equal(accepted.body.serverSequence, 1);
  assert.equal(accepted.body.conflict, false);
  assert.deepEqual(accepted.body.save.player, { name: "Kael", archetype: "Vanguard" });
  assert.equal(accepted.body.save.progress.floorCleared, 1);
  assert.deepEqual(accepted.body.save.resources, { gold: 100, emberShards: 2, gems: 0 });
  assert.equal(accepted.body.save.settings.textScale, 125);
  assert.equal(accepted.body.save.settings.colorblind, "deuteranopia");
  assert.equal(accepted.body.save.settings.haptics, DEFAULT_SETTINGS.haptics);
  assert.deepEqual(accepted.body.save.settingsMeta.textScale, { updatedAtMs: createdAt, sequence: 1 });
  assert.deepEqual(accepted.body.save.settingsMeta.colorblind, { updatedAtMs: createdAt, sequence: 1 });
  assert.deepEqual(accepted.body.save.settingsMeta.audio, { updatedAtMs: createdAt, sequence: 0 });

  const stale = call(handler, "PUT", "/api/save", {
    token: guest.token,
    body: {
      schemaVersion: 1,
      baseSequence: 0,
      resources: { gold: 999 },
      settings: { textScale: 100 },
    },
  });
  assertError(stale, 409, "save_conflict");
  assert.equal(stale.body.error.details.reason, "stale");
  assert.equal(stale.body.error.details.baseSequence, 0);
  assert.equal(stale.body.error.details.serverSequence, 1);
  assert.equal(stale.body.serverSequence, 1);
  assert.deepEqual(stale.body.conflict, { reason: "stale" });
  assert.equal(stale.body.save.player.name, "Kael");
  assert.equal(stale.body.save.settings.textScale, 125);
  assert.equal(stale.body.save.resources.gold, 100);
  const stored = handler.store.profiles.get(guest.profileId);
  assert.equal(stored.serverSequence, 1);
  assert.equal(stored.resources.gold, 100);
  assert.equal(stored.settings.textScale, 125);

  const ahead = call(handler, "PUT", "/api/save", {
    token: guest.token,
    body: { schemaVersion: 1, baseSequence: 5, settings: { haptics: false } },
  });
  assertError(ahead, 409, "save_conflict");
  assert.equal(ahead.body.error.details.reason, "ahead");
  assert.equal(ahead.body.serverSequence, 1);
  assert.equal(stored.settings.haptics, true);

  clock.advance(5000);
  const merged = call(handler, "PUT", "/api/save", {
    token: guest.token,
    body: { schemaVersion: 1, baseSequence: 1, settings: { textScale: 145, haptics: false } },
  });
  assert.equal(merged.status, 200);
  assert.equal(merged.body.serverTimeMs, clock.current());
  assert.equal(merged.body.serverSequence, 2);
  assert.equal(merged.body.save.settings.textScale, 145);
  assert.equal(merged.body.save.settings.haptics, false);
  assert.equal(merged.body.save.settings.colorblind, "deuteranopia", "untouched settings keys are preserved");
  assert.deepEqual(merged.body.save.settingsMeta.textScale, { updatedAtMs: clock.current(), sequence: 2 });
  assert.deepEqual(merged.body.save.settingsMeta.haptics, { updatedAtMs: clock.current(), sequence: 2 });
  assert.deepEqual(merged.body.save.settingsMeta.colorblind, { updatedAtMs: createdAt, sequence: 1 });
  assert.deepEqual(merged.body.save.settingsMeta.audio, { updatedAtMs: createdAt, sequence: 0 });

  const spend = call(handler, "PUT", "/api/save", {
    token: guest.token,
    body: { schemaVersion: 1, baseSequence: 2, resources: { gold: 50 } },
  });
  assert.equal(spend.status, 200);
  assert.equal(spend.body.serverSequence, 3);
  assert.deepEqual(spend.body.save.resources, { gold: 50, emberShards: 2, gems: 0 });

  clock.advance(1000);
  const laterWrite = call(handler, "PUT", "/api/save", {
    token: guest.token,
    body: { schemaVersion: 1, baseSequence: 3, settings: { textScale: 100 } },
  });
  assert.equal(laterWrite.status, 200);
  assert.equal(laterWrite.body.serverSequence, 4);
  assert.equal(laterWrite.body.save.settings.textScale, 100, "last write wins per key");
  assert.deepEqual(laterWrite.body.save.settingsMeta.textScale, { updatedAtMs: clock.current(), sequence: 4 });
  assert.deepEqual(laterWrite.body.save.settingsMeta.haptics, { updatedAtMs: createdAt + 5000, sequence: 2 });
});

test("save validation rejects malformed schemas, impossible values and oversized bodies", () => {
  const { handler } = makeHandler({ rateLimits: { save: 1000 } });
  const guest = createGuest(handler);

  const put = (body, options = {}) =>
    call(handler, "PUT", "/api/save", { token: guest.token, body, ...options });

  expectValidationError(put({}), "schemaVersion");
  expectValidationError(put({ schemaVersion: 1, baseSequence: 0 }), "body");
  expectValidationError(put({ schemaVersion: 2, baseSequence: 0, settings: { haptics: false } }), "schemaVersion");
  expectValidationError(put({ schemaVersion: 1, baseSequence: -1, settings: { haptics: false } }), "baseSequence");
  expectValidationError(put({ schemaVersion: 1, baseSequence: 1.5, settings: { haptics: false } }), "baseSequence");
  expectValidationError(put({ schemaVersion: 1, settings: { haptics: false } }), "baseSequence");
  expectValidationError(
    put({ schemaVersion: 1, baseSequence: 0, settings: { haptics: false }, extra: true }),
    "extra",
  );
  expectValidationError(put({ schemaVersion: 1, baseSequence: 0, player: { name: "   " } }), "player.name");
  expectValidationError(put({ schemaVersion: 1, baseSequence: 0, player: { name: "x".repeat(25) } }), "player.name");
  expectValidationError(put({ schemaVersion: 1, baseSequence: 0, player: { name: "bad\u0001name" } }), "player.name");
  expectValidationError(put({ schemaVersion: 1, baseSequence: 0, player: { archetype: "1bad" } }), "player.archetype");
  expectValidationError(put({ schemaVersion: 1, baseSequence: 0, player: { archetype: "bad!" } }), "player.archetype");
  expectValidationError(put({ schemaVersion: 1, baseSequence: 0, player: { archetype: "x".repeat(33) } }), "player.archetype");
  expectValidationError(put({ schemaVersion: 1, baseSequence: 0, player: {} }), "player");

  expectValidationError(put({ schemaVersion: 1, baseSequence: 0, progress: { floorCleared: 11 } }), "progress.floorCleared");
  expectValidationError(put({ schemaVersion: 1, baseSequence: 0, progress: { floorCleared: -1 } }), "progress.floorCleared");
  expectValidationError(put({ schemaVersion: 1, baseSequence: 0, progress: { floorCleared: 1.5 } }), "progress.floorCleared");
  expectValidationError(put({ schemaVersion: 1, baseSequence: 0, progress: { floorCleared: 2 } }), "progress.floorCleared");
  expectValidationError(put({ schemaVersion: 1, baseSequence: 0, progress: {} }), "progress.floorCleared");

  expectValidationError(put({ schemaVersion: 1, baseSequence: 0, resources: { gold: -1 } }), "resources.gold");
  expectValidationError(put({ schemaVersion: 1, baseSequence: 0, resources: { gold: 1.5 } }), "resources.gold");
  expectValidationError(
    put({ schemaVersion: 1, baseSequence: 0, resources: { gold: 1_000_000_000_001 } }),
    "resources.gold",
  );
  expectValidationError(
    put({ schemaVersion: 1, baseSequence: 0, resources: { gold: 1_000_001 } }),
    "resources.gold",
  );
  expectValidationError(
    put({ schemaVersion: 1, baseSequence: 0, resources: { emberShards: 1001 } }),
    "resources.emberShards",
  );
  expectValidationError(put({ schemaVersion: 1, baseSequence: 0, resources: { gems: 1001 } }), "resources.gems");
  expectValidationError(put({ schemaVersion: 1, baseSequence: 0, resources: {} }), "resources");
  expectValidationError(
    put({ schemaVersion: 1, baseSequence: 0, resources: { gold: 1, extra: 2 } }),
    "resources.extra",
  );

  expectValidationError(put({ schemaVersion: 1, baseSequence: 0, settings: {} }), "settings");
  expectValidationError(put({ schemaVersion: 1, baseSequence: 0, settings: { textScale: 110 } }), "settings.textScale");
  expectValidationError(put({ schemaVersion: 1, baseSequence: 0, settings: { haptics: "yes" } }), "settings.haptics");
  expectValidationError(put({ schemaVersion: 1, baseSequence: 0, settings: { colorblind: "none" } }), "settings.colorblind");
  expectValidationError(
    put({ schemaVersion: 1, baseSequence: 0, settings: { flashIntensity: "bright" } }),
    "settings.flashIntensity",
  );
  expectValidationError(
    put({ schemaVersion: 1, baseSequence: 0, settings: { audio: { master: 0.5, music: 0.5 } } }),
    "settings.audio.sfx",
  );
  expectValidationError(
    put({ schemaVersion: 1, baseSequence: 0, settings: { audio: { master: 1.2, music: 0, sfx: 0 } } }),
    "settings.audio.master",
  );
  expectValidationError(
    put({ schemaVersion: 1, baseSequence: 0, settings: { audio: { master: 0, music: 0, sfx: 0, extra: 0 } } }),
    "settings.audio.extra",
  );
  expectValidationError(
    put({ schemaVersion: 1, baseSequence: 0, settings: { unknownSetting: true } }),
    "settings.unknownSetting",
  );

  const nonObject = put([]);
  expectValidationError(nonObject, "body");

  const malformed = put("{not json", { contentType: "application/json" });
  assertError(malformed, 400, "invalid_json");

  const missingContentType = put({ schemaVersion: 1, baseSequence: 0, settings: { haptics: false } }, { contentType: null });
  assertError(missingContentType, 415, "unsupported_media_type");

  const wrongContentType = put(
    { schemaVersion: 1, baseSequence: 0, settings: { haptics: false } },
    { contentType: "text/plain" },
  );
  assertError(wrongContentType, 415, "unsupported_media_type");

  const tiny = makeHandler({ maxBodyBytes: 200 });
  const tinyGuest = createGuest(tiny.handler);
  const bigBody = JSON.stringify({
    schemaVersion: 1,
    baseSequence: 0,
    settings: { haptics: false },
    padding: "x".repeat(400),
  });
  const tooLarge = call(tiny.handler, "PUT", "/api/save", { token: tinyGuest.token, body: bigBody });
  assertError(tooLarge, 413, "payload_too_large");
});

test("GET /api/config serves the versioned bundled config and falls back from invalid overrides", () => {
  const { handler } = makeHandler();
  const bundled = call(handler, "GET", "/api/config");
  assert.equal(bundled.status, 200);
  assert.equal(bundled.body.schemaVersion, 1);
  assert.equal(bundled.body.configVersion, TIER1_CONFIG_VERSION);
  assert.equal(bundled.body.source, "bundled");
  assert.equal(bundled.body.fallback, false);
  assert.equal(bundled.body.fallbackReason, null);
  assert.deepEqual(bundled.body.config, TIER1_BALANCE_CONFIG);
  assert.equal(bundled.headers["x-config-version"], TIER1_CONFIG_VERSION);
  assert.equal(typeof bundled.body.serverTimeMs, "number");

  const invalid = makeHandler({ configOverride: { schemaVersion: 1, configVersion: "broken" } });
  const fallback = call(invalid.handler, "GET", "/api/config");
  assert.equal(fallback.status, 200);
  assert.equal(fallback.body.source, "bundled");
  assert.equal(fallback.body.fallback, true);
  assert.equal(fallback.body.fallbackReason, "override_invalid");
  assert.equal(fallback.body.configVersion, TIER1_CONFIG_VERSION);
  assert.deepEqual(fallback.body.config, TIER1_BALANCE_CONFIG);
  const fallbackGuest = createGuest(invalid.handler);
  const fallbackProgress = call(invalid.handler, "GET", "/api/progress", { token: fallbackGuest.token });
  assert.equal(fallbackProgress.status, 200);
  assert.equal(fallbackProgress.body.progress.capMs, CAP_MS);

  const override = clone(TIER1_BALANCE_CONFIG);
  override.configVersion = "tier1-test-override";
  override.idle.offlineCapHours = 1;
  const custom = makeHandler({ configOverride: override });
  const served = call(custom.handler, "GET", "/api/config");
  assert.equal(served.status, 200);
  assert.equal(served.body.source, "override");
  assert.equal(served.body.fallback, false);
  assert.equal(served.body.configVersion, "tier1-test-override");
  assert.deepEqual(served.body.config, override);
  assert.equal(served.headers["x-config-version"], "tier1-test-override");

  const customGuest = createGuest(custom.handler);
  custom.clock.advance(2 * HOUR_MS);
  const customProgress = call(custom.handler, "GET", "/api/progress", { token: customGuest.token });
  assert.equal(customProgress.body.progress.capMs, HOUR_MS);
  assert.equal(customProgress.body.progress.appliedMs, HOUR_MS);
  assert.equal(customProgress.body.progress.capped, true);

  const wrongMethod = call(handler, "POST", "/api/config");
  assertError(wrongMethod, 405, "method_not_allowed");
  assert.equal(wrongMethod.headers.allow, "GET");
});

test("telemetry ingestion is bounded, validated, server-timestamped and rate-limited", () => {
  const { handler, clock } = makeHandler({ rateLimits: { telemetry: 100 } });
  const guest = createGuest(handler);
  const validBatch = {
    schemaVersion: 1,
    client: { appVersion: "0.1.0", platform: "android", deviceClass: "mid", renderer: "webgl2" },
    events: [
      { name: "app_load", value: 1234, tags: { tier: "mid", outcome: "ok" } },
      { name: "frame_time", value: 16.7 },
      { name: "save_result", tags: { outcome: "success" } },
    ],
  };
  const accepted = call(handler, "POST", "/api/telemetry", { token: guest.token, body: validBatch });
  assert.equal(accepted.status, 202, JSON.stringify(accepted.body));
  assert.deepEqual(accepted.body, {
    ok: true,
    accepted: 3,
    receivedAtMs: clock.current(),
    serverTimeMs: clock.current(),
  });
  assert.equal(countTelemetryEvents(handler.store, guest.profileId), 3);
  const storedBatch = handler.store.telemetry.get(guest.profileId)[0];
  assert.equal(storedBatch.receivedAtMs, clock.current());
  assert.equal(storedBatch.schemaVersion, 1);
  assert.deepEqual(storedBatch.client, validBatch.client);
  assert.equal(storedBatch.events.length, 3);

  const invalidBatch = (events, extra = {}) =>
    call(handler, "POST", "/api/telemetry", {
      token: guest.token,
      body: { schemaVersion: 1, events, ...extra },
    });

  expectValidationError(invalidBatch([]), "events");
  expectValidationError(invalidBatch(Array.from({ length: 51 }, () => ({ name: "session_start" }))), "events");
  expectValidationError(invalidBatch(undefined), "events");
  expectValidationError(invalidBatch([{ name: "session_start" }], { schemaVersion: 2 }), "schemaVersion");
  expectValidationError(invalidBatch([{ name: "session_start" }], { email: "a@b.c" }), "email");
  expectValidationError(
    invalidBatch([{ name: "session_start" }], { client: { appVersion: "0.1.0", email: "a@b.c" } }),
    "client.email",
  );
  expectValidationError(
    invalidBatch([{ name: "session_start" }], { client: { appVersion: "bad version!" } }),
    "client.appVersion",
  );
  expectValidationError(
    invalidBatch([{ name: "session_start" }], { client: { platform: "windows" } }),
    "client.platform",
  );
  expectValidationError(
    invalidBatch([{ name: "session_start" }], { client: { deviceClass: "ultra" } }),
    "client.deviceClass",
  );
  expectValidationError(
    invalidBatch([{ name: "session_start" }], { client: { renderer: "vulkan" } }),
    "client.renderer",
  );
  expectValidationError(invalidBatch([{ name: "unknown_event" }]), "events[0].name");
  expectValidationError(invalidBatch([{ name: "app_load", value: 1e10 }]), "events[0].value");
  expectValidationError(invalidBatch([{ name: "app_load", email: "a@b.c" }]), "events[0].email");
  expectValidationError(
    invalidBatch([{ name: "app_load", tags: { BadKey: "x" } }]),
    "events[0].tags.BadKey",
  );
  expectValidationError(
    invalidBatch([{ name: "app_load", tags: { tier: "has space" } }]),
    "events[0].tags.tier",
  );
  expectValidationError(
    invalidBatch([{ name: "app_load", tags: { tier: "x".repeat(33) } }]),
    "events[0].tags.tier",
  );
  expectValidationError(
    invalidBatch([{ name: "app_load", tags: { tier: [] } }]),
    "events[0].tags.tier",
  );
  const tooManyTags = {};
  for (let i = 0; i < 9; i += 1) tooManyTags[`tag_${i}`] = "x";
  expectValidationError(
    invalidBatch([{ name: "app_load", tags: tooManyTags }]),
    "events[0].tags",
  );

  assertError(call(handler, "POST", "/api/telemetry", { body: validBatch }), 401, "unauthorized");
  assertError(
    call(handler, "POST", "/api/telemetry", { token: guest.token, body: validBatch, contentType: null }),
    415,
    "unsupported_media_type",
  );

  const limited = makeHandler({ rateLimits: { telemetry: 1 } });
  const limitedGuest = createGuest(limited.handler);
  const first = call(limited.handler, "POST", "/api/telemetry", { token: limitedGuest.token, body: validBatch });
  assert.equal(first.status, 202);
  const refused = call(limited.handler, "POST", "/api/telemetry", { token: limitedGuest.token, body: validBatch });
  assertError(refused, 429, "rate_limited");
  assert.equal(refused.headers["retry-after"], "60");
  assert.equal(refused.body.error.details.scope, "telemetry");
  assert.equal(refused.body.error.details.limit, 1);
  assert.equal(refused.body.error.details.windowMs, 60_000);
  assert.equal(refused.body.error.details.retryAfterMs, 60_000);
  limited.clock.advance(60_000);
  const afterWindow = call(limited.handler, "POST", "/api/telemetry", { token: limitedGuest.token, body: validBatch });
  assert.equal(afterWindow.status, 202);

  const tiny = makeHandler({ maxBodyBytes: 200 });
  const tinyGuest = createGuest(tiny.handler);
  const bigBatch = { schemaVersion: 1, events: [{ name: "app_load", value: 1 }], padding: "x".repeat(300) };
  const tooLarge = call(tiny.handler, "POST", "/api/telemetry", { token: tinyGuest.token, body: bigBatch });
  assertError(tooLarge, 413, "payload_too_large");
});

test("account deletion removes the profile, sessions, idempotency records and telemetry", () => {
  const { handler, clock } = makeHandler();
  const guest = createGuest(handler);
  const saved = call(handler, "PUT", "/api/save", {
    token: guest.token,
    body: { schemaVersion: 1, baseSequence: 0, settings: { textScale: 125 } },
  });
  assert.equal(saved.status, 200);
  clock.advance(HOUR_MS);
  const claimed = claim(handler, guest.token, "delete-claim-key");
  assert.equal(claimed.status, 200);
  const telemetry = call(handler, "POST", "/api/telemetry", {
    token: guest.token,
    body: { schemaVersion: 1, events: [{ name: "session_start" }, { name: "idle_claim" }] },
  });
  assert.equal(telemetry.status, 202);

  assert.equal(handler.store.profiles.has(guest.profileId), true);
  assert.equal(
    Array.from(handler.store.sessions.values()).filter((session) => session.profileId === guest.profileId).length,
    1,
  );
  assert.ok(
    Array.from(handler.store.idempotency.keys()).some((key) => key.startsWith(`${guest.profileId}:`)),
  );
  assert.equal(countTelemetryEvents(handler.store, guest.profileId), 2);

  const deleted = call(handler, "DELETE", "/api/account", { token: guest.token });
  assert.equal(deleted.status, 200, JSON.stringify(deleted.body));
  assert.equal(deleted.body.ok, true);
  assert.equal(deleted.body.profileId, guest.profileId);
  assert.equal(deleted.body.deletedAtMs, clock.current());
  assert.equal(deleted.body.serverTimeMs, clock.current());
  assert.equal(deleted.body.deleted.sessions, 1);
  assert.equal(deleted.body.deleted.telemetryBatches, 1);
  assert.equal(deleted.body.deleted.telemetryEvents, 2);
  assert.ok(deleted.body.deleted.idempotencyKeys >= 1);

  assert.equal(handler.store.profiles.has(guest.profileId), false);
  assert.equal(
    Array.from(handler.store.sessions.values()).filter((session) => session.profileId === guest.profileId).length,
    0,
  );
  assert.equal(
    Array.from(handler.store.idempotency.keys()).some((key) => key.startsWith(`${guest.profileId}:`)),
    false,
  );
  assert.equal(handler.store.telemetry.has(guest.profileId), false);
  assert.equal(countTelemetryEvents(handler.store, guest.profileId), 0);

  for (const path of ["/api/progress", "/api/auth/session", "/api/save"]) {
    const gone = call(handler, "GET", path, { token: guest.token });
    assertError(gone, 401, "unauthorized");
    assert.equal(gone.body.error.details.reason, "invalid_token");
  }
  assertError(call(handler, "DELETE", "/api/account", { token: guest.token }), 401, "unauthorized");
  assertError(call(handler, "DELETE", "/api/account"), 401, "unauthorized");
  assert.equal(call(handler, "DELETE", "/api/account").body.error.details.reason, "missing_token");

  const replacement = createGuest(handler);
  assert.notEqual(replacement.profileId, guest.profileId);
  const freshProgress = call(handler, "GET", "/api/progress", { token: replacement.token });
  assert.equal(freshProgress.status, 200);
  assert.equal(freshProgress.body.serverSequence, 0);
});

test("rate limits return 429 with Retry-After and recover after the window", () => {
  const { handler, clock } = makeHandler({ rateLimits: { save: 2 } });
  const guest = createGuest(handler);

  const first = call(handler, "PUT", "/api/save", {
    token: guest.token,
    body: { schemaVersion: 1, baseSequence: 0, settings: { haptics: false } },
  });
  assert.equal(first.status, 200);
  const second = call(handler, "PUT", "/api/save", {
    token: guest.token,
    body: { schemaVersion: 1, baseSequence: 1, settings: { oneThumb: false } },
  });
  assert.equal(second.status, 200);

  const refused = call(handler, "PUT", "/api/save", {
    token: guest.token,
    body: { schemaVersion: 1, baseSequence: 2, settings: { autoBattleDefault: false } },
  });
  assertError(refused, 429, "rate_limited");
  assert.equal(refused.headers["retry-after"], "60");
  assert.equal(refused.body.error.details.scope, "save");
  assert.equal(refused.body.error.details.limit, 2);
  assert.equal(refused.body.error.details.windowMs, 60_000);
  assert.equal(refused.body.error.details.retryAfterMs, 60_000);
  const stored = handler.store.profiles.get(guest.profileId);
  assert.equal(stored.serverSequence, 2);
  assert.equal(stored.settings.autoBattleDefault, true);

  clock.advance(60_000);
  const recovered = call(handler, "PUT", "/api/save", {
    token: guest.token,
    body: { schemaVersion: 1, baseSequence: 2, settings: { autoBattleDefault: false } },
  });
  assert.equal(recovered.status, 200);
  assert.equal(recovered.body.serverSequence, 3);
  assert.equal(recovered.body.save.settings.autoBattleDefault, false);

  const claimLimited = makeHandler({ rateLimits: { claim: 1 } });
  const claimGuest = createGuest(claimLimited.handler);
  assert.equal(claim(claimLimited.handler, claimGuest.token, "limit-claim-1").status, 200);
  const claimRefused = claim(claimLimited.handler, claimGuest.token, "limit-claim-2");
  assertError(claimRefused, 429, "rate_limited");
  assert.equal(claimRefused.headers["retry-after"], "60");
  claimLimited.clock.advance(60_000);
  assert.equal(claim(claimLimited.handler, claimGuest.token, "limit-claim-2").status, 200);
});

test("unknown routes and wrong methods return documented errors", () => {
  const { handler } = makeHandler();
  const notFound = call(handler, "GET", "/api/nope");
  assertError(notFound, 404, "not_found");
  assert.equal(typeof notFound.body.serverTimeMs, "number");

  const wrongProgress = call(handler, "DELETE", "/api/progress");
  assertError(wrongProgress, 405, "method_not_allowed");
  assert.equal(wrongProgress.headers.allow, "GET");
  assert.deepEqual(wrongProgress.body.error.details.allowed, ["GET"]);

  const wrongSave = call(handler, "POST", "/api/save");
  assertError(wrongSave, 405, "method_not_allowed");
  assert.deepEqual(wrongSave.body.error.details.allowed, ["GET", "PUT"]);

  const wrongGuest = call(handler, "GET", "/api/auth/guest");
  assertError(wrongGuest, 405, "method_not_allowed");
  assert.equal(wrongGuest.headers.allow, "POST");

  const wrongClaim = call(handler, "GET", "/api/idle/claim");
  assertError(wrongClaim, 405, "method_not_allowed");
  assert.equal(wrongClaim.headers.allow, "POST");

  const wrongAccount = call(handler, "POST", "/api/account");
  assertError(wrongAccount, 405, "method_not_allowed");
  assert.equal(wrongAccount.headers.allow, "DELETE");
});

test("HTTP server factory serves the same contract on an ephemeral loopback port", async () => {
  const clock = createClock();
  const server = await startHttpServer({
    now: clock.now,
    service: { version: "9.9.9", release: "http-test" },
    health: () => ({ db: "ok", diskFreeMb: 2048 }),
  });
  try {
    assert.ok(server.port > 0);
    assert.equal(server.url, `http://127.0.0.1:${server.port}`);

    const health = await fetch(`${server.url}/healthz`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), {
      status: "ok",
      version: "9.9.9",
      release: "http-test",
      db: "ok",
      disk_free_mb: 2048,
    });

    const guestResponse = await fetch(`${server.url}/api/auth/guest`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName: "HttpKael" }),
    });
    assert.equal(guestResponse.status, 201);
    const guest = await guestResponse.json();
    const token = guest.session.token;
    assert.equal(guest.profile.displayName, "HttpKael");
    assert.match(token, /^[a-f0-9]{64}$/);

    const progressResponse = await fetch(`${server.url}/api/progress?now=9999999999999`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(progressResponse.status, 200);
    const progress = await progressResponse.json();
    assert.equal(progress.profile.id, guest.profile.id);
    assert.equal(progress.progress.appliedMs, 0);
    assert.equal(progress.serverTimeMs, clock.current());

    const configResponse = await fetch(`${server.url}/api/config`);
    assert.equal(configResponse.status, 200);
    const config = await configResponse.json();
    assert.equal(config.configVersion, TIER1_CONFIG_VERSION);
    assert.equal(config.source, "bundled");

    clock.advance(60_000);
    const claimResponse = await fetch(`${server.url}/api/idle/claim`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        "idempotency-key": "http-claim-1",
      },
      body: JSON.stringify({ idempotencyKey: "http-claim-1" }),
    });
    assert.equal(claimResponse.status, 200);
    const claimed = await claimResponse.json();
    assert.equal(claimed.claim.idempotencyKey, "http-claim-1");
    assert.ok(claimed.claim.rewards.gold > 0);
    assert.equal(claimed.serverTimeMs, clock.current());

    const wrongContentType = await fetch(`${server.url}/api/save`, {
      method: "PUT",
      headers: { authorization: `Bearer ${token}`, "content-type": "text/plain" },
      body: "{}",
    });
    assert.equal(wrongContentType.status, 415);
    const wrongContentTypeBody = await wrongContentType.json();
    assert.equal(wrongContentTypeBody.error.code, "unsupported_media_type");

    const missing = await fetch(`${server.url}/api/nope`);
    assert.equal(missing.status, 404);
    const missingBody = await missing.json();
    assert.equal(missingBody.error.code, "not_found");

    const logoutResponse = await fetch(`${server.url}/api/auth/logout`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(logoutResponse.status, 200);
    assert.equal((await logoutResponse.json()).ok, true);
  } finally {
    await server.close();
  }
  assert.equal(server.server.listening, false);
});
