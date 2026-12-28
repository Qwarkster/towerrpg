import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  createShellController,
  createSettingsStore,
  defaultSettings,
  createShellSnapshot,
  projectSceneSettings,
  motionScale,
} from "../src/app/settings-store.ts";
import {
  STRIKE_DAMAGE,
  STRIKE_WINDOW_MS,
  PERFECT_DAMAGE_MULTIPLIER,
  CLEAVE_DAMAGE,
  FLOOR_TRANSITION_MS,
} from "../src/game/combat/simulator.ts";

function makeController(overrides = {}) {
  const settings = createSettingsStore({ initial: overrides.initialSettings ?? defaultSettings(), storage: null });
  let nowMs = overrides.now ?? 1000;
  const flushes = [];
  const controller = createShellController({
    settings,
    initialScene: { context: "ok", paused: false, quality: "mid" },
    vibration: true,
    now: () => nowMs,
    schedule: (flush) => {
      flushes.push(flush);
      return () => {};
    },
    seed: overrides.seed,
    fetch: overrides.fetch,
    baseUrl: overrides.baseUrl,
    createIdempotencyKey: overrides.createIdempotencyKey,
    initialSnapshot: overrides.initialSnapshot,
  });
  const events = [];
  controller.events((event) => events.push(event));
  return {
    controller,
    settings,
    events,
    flushes,
    setNow: (value) => {
      nowMs = value;
    },
    flush() {
      while (flushes.length > 0) flushes.shift()();
    },
  };
}

const tickAsync = () => new Promise((resolve) => setImmediate(resolve));

test("controller runs live combat, coalesces frames and pauses simulation on sheets/scene.paused/lost context", () => {
  const { controller, flushes, flush } = makeController();
  const snapshots = [];
  controller.subscribe((snapshot) => snapshots.push(snapshot));

  const initial = controller.snapshot();
  assert.equal(initial.mode, "combat");
  assert.equal(initial.combat.floor.current, 1);
  assert.equal(initial.combat.enemy, null);
  assert.equal(initial.combat.autoBattle, true, "settings.autoBattleDefault drives the default");
  assert.equal(initial.combat.skills.length, 4);
  assert.equal(initial.combat.player.name, "Kael");
  assert.equal(initial.scene.paused, false);

  controller.tick(50);
  const spawned = controller.snapshot();
  assert.ok(spawned.combat.enemy, "one fixed step spawns the first enemy");
  assert.ok(spawned.revision > initial.revision);
  const baseline = structuredClone(spawned.combat);

  // Opening settings pauses the game; tick() must not advance timers.
  controller.commands.openSettings();
  assert.equal(controller.snapshot().mode, "settings");
  assert.equal(controller.snapshot().scene.paused, true);
  controller.tick(5000);
  assert.deepEqual(controller.snapshot().combat, baseline, "settings sheet stops combat timers");
  assert.equal(flushes.length, 1, "multiple bumps before a frame share one scheduled flush");
  flush();
  assert.equal(snapshots.length, 1);
  assert.equal(snapshots[0].mode, "settings");

  controller.commands.closeSheet("settings");
  assert.equal(controller.snapshot().mode, "combat");
  assert.equal(controller.snapshot().scene.paused, false);
  controller.tick(1500);
  assert.notDeepEqual(controller.snapshot().combat, baseline, "resuming advances the simulation");
  const resumed = structuredClone(controller.snapshot().combat);

  // Explicit scene.paused freezes timers too.
  controller.setPaused(true);
  controller.tick(5000);
  assert.deepEqual(controller.snapshot().combat, resumed, "scene.paused stops combat timers");
  controller.setPaused(false);
  controller.tick(1500);
  assert.notDeepEqual(controller.snapshot().combat, resumed);

  // Lost WebGL context freezes timers until restored.
  const beforeLost = structuredClone(controller.snapshot().combat);
  controller.setContext("lost");
  controller.tick(5000);
  assert.deepEqual(controller.snapshot().combat, beforeLost, "lost context stops combat timers");
  controller.setContext("ok");
  controller.tick(1500);
  assert.notDeepEqual(controller.snapshot().combat, beforeLost);

  controller.dispose();
});

test("command -> simulation -> snapshot/event flow covers strike, skills, auto-battle, floors and settings", () => {
  const { controller, events, flush, setNow } = makeController({ now: 5000 });

  controller.commands.setAutoBattle(false);
  flush();
  assert.equal(controller.snapshot().combat.autoBattle, false);

  controller.tick(50);
  const spawned = controller.snapshot().combat;
  assert.ok(spawned.enemy);
  const enemyHp = spawned.enemy.hp;

  // Perfect Cast: hold starts the timing window bound to bridge.now(), release near the close.
  setNow(6000);
  controller.commands.strikeHoldStart();
  flush();
  let snapshot = controller.snapshot().combat;
  assert.equal(snapshot.intensity, "active");
  assert.equal(snapshot.strike.state, "ready");
  assert.equal(snapshot.strike.timing.windowOpen, true);
  assert.equal(snapshot.strike.timing.windowMs, STRIKE_WINDOW_MS);
  assert.equal(snapshot.strike.timing.ringProgress, 0);
  assert.equal(snapshot.prompt.id, "perfect-cast");
  assert.equal(snapshot.prompt.kind, "perfect-cast");
  assert.deepEqual(
    events.find((event) => event.type === "strike:timing-window"),
    { type: "strike:timing-window", windowMs: STRIKE_WINDOW_MS, closeAtMs: 6000 + STRIKE_WINDOW_MS },
  );
  assert.ok(events.some((event) => event.type === "prompt:show" && event.prompt.id === "perfect-cast"));

  controller.tick(1050);
  snapshot = controller.snapshot().combat;
  assert.equal(snapshot.strike.timing.windowOpen, true);
  assert.ok(snapshot.strike.timing.ringProgress >= 0.85 && snapshot.strike.timing.ringProgress < 1);
  assert.equal(snapshot.enemy.hp, enemyHp, "auto-battle OFF keeps uncommitted timing from dealing damage");

  controller.commands.strikeHoldEnd();
  flush();
  snapshot = controller.snapshot().combat;
  assert.equal(events.find((event) => event.type === "strike:timing-result").result, "perfect");
  assert.ok(events.some((event) => event.type === "prompt:hide" && event.promptId === "perfect-cast"));
  assert.equal(snapshot.prompt, null);
  assert.equal(snapshot.strike.timing, null);
  assert.equal(snapshot.strike.state, "cooldown");
  const expectedDamage = Math.round(STRIKE_DAMAGE * PERFECT_DAMAGE_MULTIPLIER);
  assert.equal(snapshot.enemy.hp, enemyHp - expectedDamage);
  assert.ok(events.some((event) => event.type === "enemy:damage" && event.hp === enemyHp - expectedDamage));
  assert.ok(events.some((event) => event.type === "floater" && event.floater.kind === "perfect"));
  assert.equal(snapshot.combo.count, 1);
  assert.ok(snapshot.combo.dps > 0);

  // Skill command mutates snapshot + emits the skill/damage events.
  controller.commands.skillTap("cleave");
  flush();
  snapshot = controller.snapshot().combat;
  assert.ok(events.some((event) => event.type === "skill:started" && event.skillId === "cleave"));
  assert.ok(events.some((event) => event.type === "skill:cooldown" && event.skillId === "cleave" && event.remainingMs > 0));
  assert.equal(snapshot.skills.find((skill) => skill.id === "cleave").state, "cooldown");
  assert.equal(snapshot.enemy.hp, enemyHp - expectedDamage - CLEAVE_DAMAGE);

  // Floor commands flow straight through to snapshot and contract event.
  controller.commands.ascendFloor();
  flush();
  snapshot = controller.snapshot().combat;
  assert.ok(events.some((event) => event.type === "floor:change" && event.current === 2 && event.direction === "ascent"));
  assert.equal(snapshot.floor.current, 2);
  assert.equal(snapshot.enemy, null);
  assert.ok(snapshot.skills.every((skill) => skill.state === "disabled"));
  controller.tick(FLOOR_TRANSITION_MS);
  assert.ok(controller.snapshot().combat.enemy, "next floor enemy spawns after transition");

  // Settings updates/reset/undo keep using the shared store and the scene projection stays consistent.
  controller.commands.updateSetting("reduceMotion", true);
  flush();
  assert.equal(controller.snapshot().settings.reduceMotion, true);
  assert.equal(motionScale(projectSceneSettings(controller.snapshot().settings, "mid", false)), 0);
  controller.commands.resetSettings();
  flush();
  assert.equal(controller.snapshot().settings.reduceMotion, false);
  assert.equal(motionScale(projectSceneSettings(controller.snapshot().settings, "mid", false)), 1);
  controller.commands.undoResetSettings();
  flush();
  assert.equal(controller.snapshot().settings.reduceMotion, true);

  controller.dispose();
});

test("claimIdle/useBoost relay through the save API with one idempotency key per sheet session", async () => {
  const requests = [];
  const pending = [];
  const fetchMock = (url, init) => {
    requests.push({ url, key: init.headers["idempotency-key"], body: init.body });
    return new Promise((resolve, reject) => pending.push({ resolve, reject }));
  };
  const { controller, events, flush } = makeController({ now: 42, fetch: fetchMock });

  controller.commands.claimIdle({ idempotencyKey: "sheet-session-1" });
  controller.commands.claimIdle({ idempotencyKey: "sheet-session-1" });
  flush();
  assert.equal(requests.length, 1, "double tap while pending sends one request");
  assert.equal(requests[0].url, "/api/idle/claim");
  assert.equal(requests[0].key, "sheet-session-1");
  assert.deepEqual(JSON.parse(requests[0].body), { idempotencyKey: "sheet-session-1" });
  assert.ok(controller.log.some((entry) => entry.command === "claimIdle"));

  pending.shift().resolve({ ok: true, status: 200, json: async () => ({}) });
  await tickAsync();
  assert.deepEqual(events, [{ type: "session:claim-result", ok: true }], "result emitted once for the coalesced tap");

  // Retry of the same sheet session reuses the key.
  controller.commands.claimIdle({ idempotencyKey: "sheet-session-1" });
  assert.equal(requests.length, 2);
  assert.equal(requests[1].key, "sheet-session-1");
  pending.shift().resolve({ ok: false, status: 503, json: async () => ({}) });
  await tickAsync();
  assert.deepEqual(events.at(-1), { type: "session:claim-result", ok: false, error: "request failed (503)" });
  assert.equal(events.length, 2, "no duplicate result event for in-flight double tap");

  // A new sheet session gets a fresh key.
  controller.commands.claimIdle({ idempotencyKey: "sheet-session-2" });
  assert.equal(requests.length, 3);
  assert.equal(requests[2].key, "sheet-session-2");
  pending.shift().resolve({ ok: true, status: 200, json: async () => ({}) });
  await tickAsync();
  assert.deepEqual(events.at(-1), { type: "session:claim-result", ok: true });

  // Boost uses its own path/result event and the same idempotency semantics.
  controller.commands.useBoost({ idempotencyKey: "boost-session-1" });
  controller.commands.useBoost({ idempotencyKey: "boost-session-1" });
  assert.equal(requests.length, 4);
  assert.equal(requests[3].url, "/api/idle/boost");
  assert.equal(requests[3].key, "boost-session-1");
  pending.shift().resolve({ ok: true, status: 200, json: async () => ({}) });
  await tickAsync();
  assert.deepEqual(events.at(-1), { type: "session:boost-result", ok: true });
  assert.equal(events.filter((event) => event.type === "session:boost-result").length, 1);

  controller.dispose();
});

test("save API network/HTTP/unavailable errors become ok:false result events without throwing", async () => {
  {
    const { controller, events } = makeController({
      fetch: async () => {
        throw new Error("offline");
      },
    });
    assert.doesNotThrow(() => controller.commands.claimIdle({ idempotencyKey: "claim-offline" }));
    await tickAsync();
    assert.deepEqual(events, [{ type: "session:claim-result", ok: false, error: "offline" }]);
    controller.dispose();
  }
  {
    const { controller, events } = makeController({
      fetch: async () => ({ ok: false, status: 503, json: async () => ({}) }),
    });
    assert.doesNotThrow(() => controller.commands.useBoost({ idempotencyKey: "boost-503" }));
    await tickAsync();
    assert.deepEqual(events, [{ type: "session:boost-result", ok: false, error: "request failed (503)" }]);
    controller.dispose();
  }
  {
    const { controller, events } = makeController({ fetch: null });
    assert.doesNotThrow(() => controller.commands.claimIdle({ idempotencyKey: "claim-nofetch" }));
    await tickAsync();
    assert.deepEqual(events, [{ type: "session:claim-result", ok: false, error: "network unavailable" }]);
    controller.dispose();
  }
});

test("fixture-mode controller keeps the seeded fixture snapshot static and patches only view commands", () => {
  const fixture = JSON.parse(readFileSync(new URL("./fixtures/hud/idle-combat.json", import.meta.url), "utf8"));
  const { controller, flush } = makeController({ initialSnapshot: fixture.snapshot, now: 0 });
  const initial = controller.snapshot();
  assert.equal(initial.revision, 1);
  assert.equal(initial.combat.floor.current, 12);
  assert.equal(initial.combat.enemy.name, "Cinder Wraith");

  controller.tick(5000);
  assert.deepEqual(controller.snapshot().combat, initial.combat, "fixture mode is a static fake bridge");
  controller.commands.setAutoBattle(false);
  flush();
  assert.equal(controller.snapshot().combat.autoBattle, false);
  assert.equal(controller.snapshot().combat.floor.current, 12);
  assert.equal(controller.snapshot().combat.enemy.name, "Cinder Wraith");
  controller.commands.openSettings();
  flush();
  assert.equal(controller.snapshot().mode, "settings");
  assert.equal(controller.snapshot().scene.paused, true);
  controller.commands.closeSheet("settings");
  flush();
  assert.equal(controller.snapshot().mode, "combat");
  assert.equal(controller.snapshot().scene.paused, false);
  controller.dispose();
});

test("createShellSnapshot remains a deterministic contract-shaped starting snapshot", () => {
  const settings = defaultSettings();
  const a = createShellSnapshot(settings, { context: "ok", paused: false, quality: "mid" }, true);
  const b = createShellSnapshot(settings, { context: "ok", paused: false, quality: "mid" }, true);
  assert.deepEqual(a, b);
  assert.equal(a.capabilities.vibration, true);
  assert.equal(a.combat.enemy, null);
  assert.equal(a.combat.autoBattle, settings.autoBattleDefault);
  assert.equal(a.combat.skills.length, 4);
});
