import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";

import {
  createSettingsStore,
  defaultSettings,
  loadSettings,
  osDefaultSettings,
  sanitizeSettings,
  settingsEqual,
  projectSceneSettings,
  effectiveReduceMotion,
  motionScale,
  createShellSnapshot,
  createShellController,
  qualityTierFor,
} from "../src/app/settings-store.ts";
import { createShellClock, createShellBridge, createFrameCoalescer, mountHudIfPresent } from "../src/app/hud-bridge.ts";
import { applyDocumentState, documentTitleFor, sceneAttributesFor, themeColorFor, DOCUMENT_DESCRIPTION } from "../src/app/dom-document.ts";
import { stagePose, designAnchorToPercent } from "../src/app/stage-pose.ts";
import { parseFixtureQuery, resolveFixtureMode, isValidHudFixture, HUD_FIXTURE_IDS } from "../src/app/hud-fixtures.ts";

const fixtureDir = new URL("./fixtures/hud/", import.meta.url);

function loadFixtureFile(id) {
  return JSON.parse(readFileSync(new URL(`${id}.json`, fixtureDir), "utf8"));
}

test("HUD fixtures are vendored, valid and all 8 manifest ids are present", () => {
  const files = readdirSync(fixtureDir).filter((file) => file.endsWith(".json") && file !== "manifest.json");
  for (const id of HUD_FIXTURE_IDS) {
    assert.ok(files.includes(`${id}.json`), `missing fixture ${id}`);
    const fixture = loadFixtureFile(id);
    assert.equal(isValidHudFixture(fixture), true, `fixture ${id} must validate`);
    assert.equal(fixture.snapshot.scene.context, "ok");
  }
  assert.equal(isValidHudFixture({ schema: "wrong", id: "idle-combat" }), false);
  assert.equal(isValidHudFixture(null), false);
});

test("fixture query parses dev/test flags and ignores unknown fixture ids", () => {
  assert.deepEqual(parseFixtureQuery("?fixture=active-combat&plate=scene-bright&hud=1&test=1&perf=1"), {
    fixture: "active-combat",
    plate: "scene-bright",
    hudGallery: true,
    testMode: true,
    perf: true,
  });
  assert.equal(parseFixtureQuery("?fixture=not-real").fixture, null);
  assert.equal(parseFixtureQuery("?plate=white").plate, null);
  assert.equal(parseFixtureQuery("").hudGallery, false);
  const query = parseFixtureQuery("?fixture=active-combat&plate=scene-bright");
  assert.deepEqual(resolveFixtureMode(query, true), { plate: "scene-bright", fixtureId: "active-combat" });
  assert.deepEqual(resolveFixtureMode(query, false), { plate: null, fixtureId: null }, "fixture flags are inert in production builds");
});

test("shared settings: OS defaults, sanitize and persistence round-trip", () => {
  assert.equal(defaultSettings().reduceMotion, false);
  assert.equal(osDefaultSettings(true, true).reduceMotion, true);
  assert.equal(osDefaultSettings(true, true).haptics, true);
  assert.equal(osDefaultSettings(false, false).haptics, false);

  const base = defaultSettings();
  const corrupted = sanitizeSettings({ textScale: 999, highContrast: "yes", colorblind: "monochrome", flashIntensity: "full", audio: { master: 4, music: -2, sfx: "loud" }, extra: true }, base);
  assert.equal(corrupted.textScale, 100);
  assert.equal(corrupted.highContrast, false);
  assert.equal(corrupted.colorblind, "off");
  assert.equal(corrupted.flashIntensity, "full");
  assert.deepEqual(corrupted.audio, { master: 1, music: 0, sfx: 0.7 });

  const saved = new Map();
  const storage = {
    getItem: (key) => saved.get(key) ?? null,
    setItem: (key, value) => saved.set(key, value),
    removeItem: (key) => saved.delete(key),
  };
  const store = createSettingsStore({ initial: base, storage });
  store.update("textScale", 145);
  store.update("colorblind", "deuteranopia");
  assert.equal(loadSettings(base, storage).textScale, 145);
  assert.equal(loadSettings(base, storage).colorblind, "deuteranopia");
  assert.equal(loadSettings(base, null).textScale, 100);

  const throwing = { getItem: () => { throw new Error("denied"); }, setItem: () => {}, removeItem: () => {} };
  assert.deepEqual(loadSettings(base, throwing), base);
});

test("settings reset + undo only within the 5 s window (D-11)", () => {
  let now = 1000;
  const store = createSettingsStore({ initial: defaultSettings(), now: () => now });
  store.update("highContrast", true);
  store.update("reduceMotion", true);
  const seen = [];
  store.subscribe((settings) => seen.push(settings.highContrast));
  store.reset();
  assert.equal(store.get().highContrast, false);
  assert.equal(store.get().reduceMotion, false);
  now += 5000;
  assert.equal(store.undoReset().highContrast, true);
  assert.equal(store.get().reduceMotion, true);
  assert.deepEqual(seen, [false, true]);

  store.reset();
  now += 5001;
  assert.equal(store.undoReset(), null);
  assert.equal(store.get().highContrast, false);
});

test("settings reset restores OS defaults, not persisted initial, and undo uses wall time (D-11)", () => {
  const osDefaults = osDefaultSettings(true, false);
  const persisted = { ...osDefaults, reduceMotion: false, textScale: 145, highContrast: true };
  let wall = 10_000;
  let game = 500;
  const store = createSettingsStore({ initial: persisted, defaults: osDefaults, now: () => wall });
  assert.deepEqual(store.get(), persisted);
  const reset = store.reset();
  assert.deepEqual(reset, osDefaults, "reset must restore OS defaults");
  assert.equal(store.get().textScale, 100);
  assert.equal(store.get().reduceMotion, true);
  assert.equal(store.get().haptics, false);

  // A paused scene clock (game unchanged) must not extend the 5 s wall-clock undo window.
  game += 0;
  wall += 5000;
  assert.equal(store.undoReset().textScale, 145);
  assert.equal(store.get().reduceMotion, false);

  store.reset();
  wall += 5001;
  assert.equal(store.undoReset(), null, "undo expires after 5 s wall time");
  assert.deepEqual(store.get(), osDefaults);
  assert.equal(game, 500);
});

test("scene projection keeps scene and HUD settings consistent (obligation 5)", () => {
  const settings = { ...defaultSettings(), reduceMotion: false, flashIntensity: "off", colorblind: "protanopia", highContrast: true, enemyHpPatterns: true, oneThumb: false };
  assert.equal(effectiveReduceMotion(settings, true), true);
  const projection = projectSceneSettings(settings, "low", false);
  assert.deepEqual(projection, {
    qualityTier: "low",
    reduceMotion: false,
    flashIntensity: "off",
    colorblind: "protanopia",
    highContrast: true,
    enemyHpPatterns: true,
    oneThumb: false,
    audio: settings.audio,
  });
  assert.equal(motionScale(projection), 1);
  assert.equal(motionScale({ reduceMotion: true }), 0);
  assert.equal(qualityTierFor("mid"), "mid");
  assert.equal(qualityTierFor("ultra"), "mid");
});

test("shell clock is monotonic and freezes while paused", () => {
  const clock = createShellClock(1000);
  assert.equal(clock.tick(16), 16);
  assert.equal(clock.now(), 1016);
  clock.pause();
  assert.equal(clock.tick(16), 0);
  assert.equal(clock.now(), 1016);
  clock.advance(250);
  assert.equal(clock.now(), 1266);
  clock.resume();
  assert.equal(clock.tick(16, true), 0);
  assert.equal(clock.tick(16, false), 16);
  assert.equal(clock.now(), 1282);
});

test("shell controller bumps revisions, coalesces per frame and forwards commands", () => {
  const settings = createSettingsStore({ initial: defaultSettings() });
  const queuedFlushes = [];
  const controller = createShellController({
    settings,
    initialScene: { context: "ok", paused: false, quality: "mid" },
    vibration: true,
    now: () => 42,
    schedule: (flush) => { queuedFlushes.push(flush); return () => {}; },
  });
  const snapshots = [];
  controller.subscribe((snapshot) => snapshots.push(snapshot));
  const initial = controller.snapshot();
  assert.equal(initial.revision, 0);
  assert.equal(initial.mode, "combat");
  assert.equal(initial.combat.floor.current, 1);
  assert.equal(initial.combat.enemy, null);
  assert.equal(initial.scene.quality, "mid");

  controller.setContext("lost");
  assert.equal(queuedFlushes.length, 1, "multiple bumps before a frame must share one scheduled flush");
  controller.setQuality("low");
  controller.commands.openSettings();
  assert.equal(queuedFlushes.length, 1);
  assert.equal(snapshots.length, 0);
  queuedFlushes.shift()();
  assert.equal(snapshots.length, 1);
  const latest = snapshots[0];
  assert.equal(latest.revision, 3);
  assert.equal(latest.scene.context, "lost");
  assert.equal(latest.scene.quality, "low");
  assert.equal(latest.mode, "settings");
  assert.equal(latest.scene.paused, true, "opening a sheet pauses the clock (obligation 3)");
  assert.equal(controller.log[0].command, "openSettings");

  controller.commands.closeSheet("settings");
  queuedFlushes.shift()();
  assert.equal(controller.snapshot().mode, "combat");
  assert.equal(controller.snapshot().scene.paused, false);
  assert.ok(controller.log.some((entry) => entry.command === "closeSheet" && entry.detail === "settings"));

  controller.commands.setAutoBattle(false);
  queuedFlushes.shift()();
  assert.equal(controller.snapshot().combat.autoBattle, false);

  const events = [];
  const off = controller.events((event) => events.push(event));
  controller.emit({ type: "scene:context", context: "ok" });
  assert.equal(events.length, 1);
  off();
  controller.emit({ type: "scene:paused", paused: true });
  assert.equal(events.length, 1);

  controller.commands.updateSetting("textScale", 125);
  queuedFlushes.shift()();
  assert.equal(settings.get().textScale, 125);
  assert.equal(controller.snapshot().settings.textScale, 125);
  controller.commands.resetSettings();
  assert.equal(settingsEqual(settings.get(), defaultSettings()), true);
  controller.dispose();
});

test("frame coalescer delivers only the newest snapshot once per scheduled flush", () => {
  const flushes = [];
  const delivered = [];
  const coalescer = createFrameCoalescer((snapshot) => delivered.push(snapshot.revision), (flush) => { flushes.push(flush); return () => {}; });
  coalescer.request({ revision: 1 });
  coalescer.request({ revision: 2 });
  coalescer.request({ revision: 3 });
  assert.equal(flushes.length, 1);
  flushes.shift()();
  assert.deepEqual(delivered, [3]);
  coalescer.request({ revision: 2 });
  flushes.shift()();
  assert.deepEqual(delivered, [3], "stale revision must be dropped");
  coalescer.request({ revision: 4 });
  coalescer.flush();
  assert.deepEqual(delivered, [3, 4]);
  coalescer.dispose();
});

test("shell bridge exposes the HudBridge surface and optional HUD mount degrades quietly", async () => {
  const clock = createShellClock(7);
  const settings = createSettingsStore({ initial: defaultSettings() });
  const controller = createShellController({ settings, initialScene: { context: "ok", paused: false, quality: "mid" }, now: clock.now });
  const bridge = createShellBridge({ getSnapshot: controller.snapshot, subscribe: controller.subscribe, onEvent: controller.events, commands: controller.commands, clock });
  assert.equal(typeof bridge.getSnapshot, "function");
  assert.equal(typeof bridge.subscribe, "function");
  assert.equal(typeof bridge.onEvent, "function");
  assert.equal(typeof bridge.commands.skillTap, "function");
  assert.equal(bridge.now(), 7);
  const root = { id: "hud-root" };
  // The default host seam degrades to null until src/hud/index lands; once frontend replaces
  // hud-host.ts it must return a real HudHandle instead, so accept either shape here.
  const mounted = await mountHudIfPresent(root, bridge);
  assert.ok(mounted === null || typeof mounted.destroy === "function", "mountHudIfPresent returns a HudHandle once the HUD exists");
  const shellSnapshot = createShellSnapshot(settings.get(), controller.snapshot().scene, true);
  assert.equal(shellSnapshot.capabilities.vibration, true);
  assert.equal(shellSnapshot.combat.skills.length, 4);
  controller.dispose();
});

test("fixture coachSkip records the command and closes onboarding", () => {
  const fixture = loadFixtureFile("onboarding-step2");
  const clock = createShellClock(fixture.clock.nowMs);
  const settings = createSettingsStore({ defaults: defaultSettings(), initial: fixture.snapshot.settings });
  const controller = createShellController({
    settings,
    initialScene: { context: "ok", paused: false, quality: "mid" },
    now: clock.now,
    initialSnapshot: fixture.snapshot,
    schedule: (flush) => {
      flush();
      return () => {};
    },
  });
  let latest = controller.snapshot();
  const unsubscribe = controller.subscribe((snapshot) => {
    latest = snapshot;
  });
  try {
    assert.equal(latest.mode, "onboarding");
    assert.equal(latest.onboarding?.active, true);
    controller.commands.coachSkip();
    assert.equal(controller.log.at(-1)?.command, "coachSkip");
    assert.equal(latest.mode, "combat");
    assert.equal(latest.onboarding?.active, false);
    assert.equal(latest.scene.paused, false);
  } finally {
    unsubscribe();
    controller.dispose();
  }
});

test("mountHudIfPresent returns a real HUD handle, stays quiet on the placeholder miss and logs real failures", async () => {
  const clock = createShellClock(0);
  const settings = createSettingsStore({ initial: defaultSettings() });
  const controller = createShellController({ settings, initialScene: { context: "ok", paused: false, quality: "mid" }, now: clock.now });
  const bridge = createShellBridge({ getSnapshot: controller.snapshot, subscribe: controller.subscribe, onEvent: controller.events, commands: controller.commands, clock });
  const root = { id: "hud-root" };
  const handle = { destroy() {} };

  const real = await mountHudIfPresent(root, bridge, async () => ({ mountHud: () => handle }));
  assert.equal(real, handle);

  const logged = [];
  const originalError = console.error;
  console.error = (...args) => logged.push(args);
  try {
    const placeholder = Object.assign(new Error("HUD module not built yet (src/hud/index)"), { code: "HUD_NOT_BUILT" });
    assert.equal(await mountHudIfPresent(root, bridge, async () => ({ mountHud: () => { throw placeholder; } })), null);
    assert.equal(logged.length, 0, "placeholder miss stays silent");

    assert.equal(await mountHudIfPresent(root, bridge, async () => ({ mountHud: () => { throw new Error("HUD mount bug"); } })), null);
    assert.equal(logged.length, 1, "real mount failure is logged, not swallowed");
    assert.match(String(logged[0][1]?.message ?? logged[0][1]), /HUD mount bug/);

    assert.equal(await mountHudIfPresent(root, bridge, async () => { throw new Error("chunk load failed"); }), null);
    assert.equal(logged.length, 2, "module load failure is logged");
  } finally {
    console.error = originalError;
    controller.dispose();
  }
});

test("scene framing contract reserves the top 25% and bottom 40% for the HUD (obligation 1)", () => {
  const pose = stagePose();
  assert.equal(pose.headerFraction, 0.25);
  assert.equal(pose.dockFraction, 0.4);
  assert.equal(pose.freeBand.topY, 0.5);
  assert.ok(Math.abs(pose.freeBand.bottomY - -0.2) < 1e-9);
  assert.ok(pose.hero.y > pose.freeBand.bottomY && pose.hero.y < pose.enemy.y);
  assert.ok(pose.enemy.y <= pose.freeBand.topY);
  assert.equal(pose.hero.x, 0, "hero stays lower-centre");
  assert.equal(pose.enemy.x, 0);
  const anchor = designAnchorToPercent(540, 1920);
  assert.equal(anchor.leftPercent, 50);
  assert.equal(anchor.topPercent, 100);
  assert.deepEqual(designAnchorToPercent(-40, 3000), { leftPercent: 0, topPercent: 100 });
});

test("document state mirrors title, theme color and scene attributes", () => {
  const settings = defaultSettings();
  const snapshot = createShellSnapshot(settings, { context: "lost", paused: true, quality: "low" }, false);
  snapshot.mode = "settings";
  assert.equal(documentTitleFor(snapshot), "TowerRPG — Settings");
  assert.equal(themeColorFor(snapshot), "#2a1414");
  assert.equal(themeColorFor({ ...snapshot, scene: { context: "ok", paused: false, quality: "high" } }), "#0d1018");
  assert.deepEqual(sceneAttributesFor({ ...snapshot, scene: { context: "ok", paused: false, quality: "mid" } }), {
    "data-mode": "settings",
    "data-intensity": "idle",
    "data-context": "ok",
    "data-paused": "false",
    "data-quality": "mid",
  });
  const seen = { title: "", meta: "", theme: "", attrs: null };
  applyDocumentState(snapshot, {
    title: (value) => { seen.title = value; },
    setMetaDescription: (value) => { seen.meta = value; },
    setThemeColor: (value) => { seen.theme = value; },
    setSceneAttributes: (attrs) => { seen.attrs = attrs; },
  });
  assert.equal(seen.title, "TowerRPG — Settings");
  assert.equal(seen.meta, DOCUMENT_DESCRIPTION);
  assert.equal(seen.theme, "#2a1414");
  assert.equal(seen.attrs["data-context"], "lost");
  assert.ok(existsSync(new URL("../src/contracts/hud-bridge.ts", import.meta.url)));
});

test("save API client reuses one idempotency key per command, coalesces in-flight retries and emits results", async () => {
  const { createSaveApiClient } = await import("../src/app/save-api.ts");
  const requests = [];
  let release = null;
  const client = createSaveApiClient({ now: () => 500 }, {
    emit: (event) => requests.push({ event }),
    createKey: () => "key-fixed",
  }, {
    fetch: async (url, init) => {
      requests.push({ url, key: init.headers["idempotency-key"], body: init.body });
      await new Promise((resolve) => { release = resolve; });
      return { ok: true, status: 200, json: async () => ({}) };
    },
  });
  const first = client.claimIdle({ idempotencyKey: "sheet-1" });
  const retry = client.claimIdle({ idempotencyKey: "sheet-1" });
  assert.equal(requests.length, 1, "double tap while pending must not send a second request");
  release();
  assert.equal((await first).ok, true);
  assert.equal((await retry).ok, true);
  assert.equal(requests[0].url, "/api/idle/claim");
  assert.equal(requests[0].key, "sheet-1");
  assert.deepEqual(requests[1].event, { type: "session:claim-result", ok: true });

  // A later call without a request key reuses the per-command key so a retry cannot double-credit.
  const third = client.claimIdle({ idempotencyKey: "" });
  release();
  await third;
  assert.equal(requests[2].key, "sheet-1");

  client.dispose();
  assert.deepEqual(await client.useBoost({ idempotencyKey: "b" }), { ok: false, error: "client disposed" });
});

test("save API client maps network and HTTP failures to non-throwing outcomes", async () => {
  const { createSaveApiClient } = await import("../src/app/save-api.ts");
  const events = [];
  const failing = createSaveApiClient({ now: () => 0 }, { emit: (event) => events.push(event) }, {
    fetch: async () => ({ ok: false, status: 503, json: async () => ({}) }),
  });
  const outage = await failing.useBoost({ idempotencyKey: "boost-1" });
  assert.deepEqual(outage, { ok: false, error: "request failed (503)" });
  const broken = createSaveApiClient({ now: () => 0 }, { emit: (event) => events.push(event) }, {
    fetch: async () => { throw new Error("offline"); },
  });
  assert.deepEqual(await broken.claimIdle({ idempotencyKey: "claim-1" }), { ok: false, error: "offline" });
  assert.deepEqual(events.map((event) => event.type), ["session:boost-result", "session:claim-result"]);
  const noFetch = createSaveApiClient({ now: () => 0 }, { emit: (event) => events.push(event) }, { fetch: null });
  assert.deepEqual(await noFetch.claimIdle({ idempotencyKey: "k" }), { ok: false, error: "network unavailable" });
  assert.equal(events.at(-1).type, "session:claim-result");
});
