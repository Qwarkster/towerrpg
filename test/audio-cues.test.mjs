import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  SFX_CUES,
  ambiencePolicy,
  channelGain,
  effectiveReducedMotion,
  guardianIdOf,
  mixerGains,
  planSfxCue,
  resolveSfxCue,
} from "../src/audio/cues.ts";
import { createDefaultAudioContext, playProceduralSfx, startProceduralAmbience } from "../src/audio/synth.ts";
import { connectAudioToShell, createAudioDirector } from "../src/audio/director.ts";
import {
  createSettingsStore,
  createShellController,
  defaultSettings,
  loadSettings,
} from "../src/app/settings-store.ts";

const guardianFixture = JSON.parse(readFileSync(new URL("./fixtures/hud/active-combat.json", import.meta.url), "utf8"));

function makeSettings(overrides = {}) {
  const base = defaultSettings();
  return { ...base, ...overrides, audio: { ...base.audio, ...(overrides.audio ?? {}) } };
}

function createFakeParam(value) {
  return {
    value,
    calls: [],
    setValueAtTime(v, t) {
      this.calls.push(["set", v, t]);
      return this;
    },
    linearRampToValueAtTime(v, t) {
      this.calls.push(["linear", v, t]);
      return this;
    },
    exponentialRampToValueAtTime(v, t) {
      this.calls.push(["exp", v, t]);
      return this;
    },
  };
}

function createFakeAudioContext(initialState = "suspended") {
  const ctx = {
    currentTime: 1,
    sampleRate: 48000,
    state: initialState,
    destination: { kind: "destination" },
    gains: [],
    oscillators: [],
    filters: [],
    sources: [],
    bufferCount: 0,
    resumed: 0,
    closed: false,
    failOscillators: false,
    createGain() {
      const node = {
        kind: "gain",
        gain: createFakeParam(1),
        connections: [],
        connect(dest) {
          this.connections.push(dest);
          return this;
        },
        disconnect() {
          this.disconnected = true;
        },
      };
      this.gains.push(node);
      return node;
    },
    createOscillator() {
      if (this.failOscillators) throw new Error("oscillator boom");
      const node = {
        kind: "oscillator",
        type: "sine",
        frequency: createFakeParam(440),
        startedAt: [],
        stoppedAt: [],
        connections: [],
        connect(dest) {
          this.connections.push(dest);
          return this;
        },
        start(when) {
          this.startedAt.push(when ?? 0);
        },
        stop(when) {
          this.stoppedAt.push(when ?? 0);
        },
      };
      this.oscillators.push(node);
      return node;
    },
    createBiquadFilter() {
      const node = {
        kind: "filter",
        type: "lowpass",
        frequency: createFakeParam(350),
        Q: createFakeParam(1),
        connections: [],
        connect(dest) {
          this.connections.push(dest);
          return this;
        },
      };
      this.filters.push(node);
      return node;
    },
    createBufferSource() {
      const node = {
        kind: "source",
        buffer: null,
        startedAt: [],
        stoppedAt: [],
        connections: [],
        connect(dest) {
          this.connections.push(dest);
          return this;
        },
        start(when) {
          this.startedAt.push(when ?? 0);
        },
        stop(when) {
          this.stoppedAt.push(when ?? 0);
        },
      };
      this.sources.push(node);
      return node;
    },
    createBuffer(channels, length, sampleRate) {
      this.bufferCount += 1;
      return { channels, length, sampleRate, getChannelData: () => new Float32Array(length) };
    },
    resume() {
      this.resumed += 1;
      this.state = "running";
      return Promise.resolve();
    },
    close() {
      this.closed = true;
      this.state = "closed";
      return Promise.resolve();
    },
  };
  return ctx;
}

function createFakeGestureTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(listener);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
    dispatch(type) {
      for (const listener of [...(listeners.get(type) ?? [])]) listener();
    },
    count(type) {
      return listeners.get(type)?.size ?? 0;
    },
    total() {
      let total = 0;
      for (const set of listeners.values()) total += set.size;
      return total;
    },
  };
}

function createFakeDocumentTarget() {
  const target = createFakeGestureTarget();
  return {
    hidden: false,
    addEventListener: target.addEventListener,
    removeEventListener: target.removeEventListener,
    dispatch: target.dispatch,
    total: target.total,
    setHidden(hidden) {
      this.hidden = hidden;
      target.dispatch("visibilitychange");
    },
  };
}

function createFakeStorage() {
  const map = new Map();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, value),
    removeItem: (key) => map.delete(key),
  };
}

function makeDirector(overrides = {}) {
  const state = {
    settings: overrides.settings ?? makeSettings(),
    now: overrides.now ?? 1000,
    contexts: [],
    cues: [],
    errors: [],
  };
  const gestureTarget = overrides.gestureTarget ?? createFakeGestureTarget();
  const documentTarget = overrides.documentTarget ?? createFakeDocumentTarget();
  const audio = createAudioDirector({
    getSettings: () => state.settings,
    osPrefersReducedMotion: overrides.osPrefersReducedMotion ?? false,
    createContext:
      overrides.createContext ??
      (() => {
        const ctx = createFakeAudioContext();
        state.contexts.push(ctx);
        return ctx;
      }),
    gestureTarget,
    documentTarget,
    now: () => state.now,
    onCue: (cue) => state.cues.push(cue),
    onError: (message, error) => state.errors.push({ message, error }),
  });
  return { audio, state, gestureTarget, documentTarget };
}

function maxLinearPeak(ctx, firstExtraGainIndex = 3) {
  let max = 0;
  for (const gain of ctx.gains.slice(firstExtraGainIndex)) {
    for (const call of gain.gain.calls) {
      if (call[0] === "linear" && call[1] > max) max = call[1];
    }
  }
  return max;
}

test("cue catalog maps HUD/combat events to the five cue families with mixer and reduced-motion rules", () => {
  assert.equal(Object.keys(SFX_CUES).length, 5);
  assert.deepEqual(Object.keys(SFX_CUES).sort(), ["boss-stinger", "floor-ascent", "floor-descent", "melee-impact", "reward-chime"]);

  const ascend = resolveSfxCue({ type: "floor:change", current: 2, total: 30, tier: "crypt", direction: "ascent", transition: "stairs" }, false);
  assert.equal(ascend.cue, "floor-ascent");
  assert.equal(ascend.channel, "sfx");
  assert.equal(ascend.pitch, 1);
  assert.equal(ascend.gain, 0.65);

  const descend = resolveSfxCue({ type: "floor:change", current: 1, total: 30, tier: "crypt", direction: "descent", transition: "crossfade" }, false);
  assert.equal(descend.cue, "floor-descent");
  assert.equal(descend.pitch, 0.78);

  const ascReduced = resolveSfxCue({ type: "floor:change", current: 2, total: 30, tier: "crypt", direction: "ascent", transition: "stairs" }, true);
  assert.equal(ascReduced.gain, 0.65 * 0.5, "reduced motion attenuates the floor whoosh");

  const skillPitches = { cleave: 1, ward: 0.8, lance: 1.25, inferno: 0.65 };
  for (const [skillId, pitch] of Object.entries(skillPitches)) {
    const plan = resolveSfxCue({ type: "skill:started", skillId }, false);
    assert.equal(plan.cue, "melee-impact");
    assert.equal(plan.pitch, pitch);
    assert.equal(plan.gain, 0.7);
  }

  const hit = resolveSfxCue({ type: "enemy:damage", enemyId: "enemy-f1-w1-1", hp: 40, hpMax: 100, trailingHp: 60 }, false);
  assert.equal(hit.cue, "melee-impact");
  assert.equal(hit.pitch, 0.9);
  assert.ok(hit.gain < 0.7, "basic hits sit below skill impacts");

  assert.equal(resolveSfxCue({ type: "wave:clear", wave: 1, wavesTotal: 5 }, false).cue, "reward-chime");
  assert.equal(resolveSfxCue({ type: "session:claim-result", ok: true }, false).cue, "reward-chime");
  assert.equal(resolveSfxCue({ type: "session:boost-result", ok: true }, false).cue, "reward-chime");
  assert.equal(resolveSfxCue({ type: "session:claim-result", ok: false, error: "offline" }, false), null);
  assert.equal(resolveSfxCue({ type: "session:boost-result", ok: false }, false), null);
  assert.equal(resolveSfxCue({ type: "skill:ready", skillId: "ward" }, false), null);
  assert.equal(resolveSfxCue({ type: "toast", id: "t", tone: "info", message: "hi" }, false), null);

  const boss = planSfxCue("boss-stinger", 1, 1, true);
  assert.equal(boss.cue, "boss-stinger");
  assert.equal(boss.gain, 0.85, "reduced motion leaves state cues at full gain");

  assert.equal(guardianIdOf(guardianFixture.snapshot.combat.enemy), "vault-sentinel");
  assert.equal(guardianIdOf({ id: "guardian-f1-w5-2", name: "Vault Sentinel", levelLabel: "GUARDIAN", hp: 1, hpMax: 1, trailingHp: 1, statusTags: [] }), "guardian-f1-w5-2");
  assert.equal(guardianIdOf({ id: "enemy-f1-w1-1", name: "Shade", levelLabel: "Lv 1", hp: 1, hpMax: 1, trailingHp: 1, statusTags: [] }), null);
  assert.equal(guardianIdOf(null), null);
});

test("mixer gains clamp and multiply; ambience policy honours mute, hidden and reduced motion", () => {
  assert.deepEqual(mixerGains({ master: 0.5, music: 0.25, sfx: 0.75 }), { master: 0.5, music: 0.25, sfx: 0.75 });
  assert.deepEqual(mixerGains({ master: 4, music: -2, sfx: Number.NaN }), { master: 1, music: 0, sfx: 0 });
  assert.equal(channelGain({ master: 0.5, music: 0.25, sfx: 0.75 }, "music"), 0.125);
  assert.equal(channelGain({ master: 0.5, music: 0.25, sfx: 0.75 }, "sfx"), 0.375);
  assert.equal(channelGain({ master: 0, music: 0.7, sfx: 0.7 }, "sfx"), 0, "master 0 is mute");

  const settings = makeSettings();
  assert.equal(effectiveReducedMotion(settings, false), false);
  assert.equal(effectiveReducedMotion({ reduceMotion: true }, false), true);
  assert.equal(effectiveReducedMotion({ reduceMotion: false }, true), true);

  const policy = ambiencePolicy(settings, false, false);
  assert.equal(policy.enabled, true);
  assert.ok(Math.abs(policy.gain - 0.49) < 1e-9);
  assert.equal(ambiencePolicy(makeSettings({ reduceMotion: true }), false, false).enabled, false);
  assert.equal(ambiencePolicy(settings, true, false).enabled, false, "OS reduced motion disables the bed");
  assert.equal(ambiencePolicy(settings, false, true).enabled, false, "hidden tab pauses the bed");
  assert.equal(ambiencePolicy(makeSettings({ audio: { music: 0 } }), false, false).enabled, false);
  assert.equal(ambiencePolicy(makeSettings({ audio: { master: 0 } }), false, false).enabled, false);
});

test("director degrades to silence when WebAudio is missing or throws, and never throws into the shell", () => {
  const errors = [];
  const gestureTarget = createFakeGestureTarget();
  const missing = createAudioDirector({
    getSettings: () => makeSettings(),
    createContext: () => null,
    gestureTarget,
    documentTarget: null,
    onError: (message, error) => errors.push({ message, error }),
  });
  missing.applySettings();
  gestureTarget.dispatch("pointerdown");
  assert.equal(missing.isEnabled(), false);
  assert.equal(missing.isUnlocked(), true);
  assert.deepEqual(errors, [], "a missing AudioContext is an expected fallback, not an error");
  missing.handleEvent({ type: "skill:started", skillId: "cleave" });
  missing.handleSnapshot(guardianFixture.snapshot);
  missing.applySettings(makeSettings({ audio: { master: 0 } }));
  missing.dispose();
  missing.dispose();

  const throwing = createAudioDirector({
    getSettings: () => makeSettings(),
    createContext: () => {
      throw new Error("no audio device");
    },
    gestureTarget,
    documentTarget: null,
    onError: (message, error) => errors.push({ message, error }),
  });
  throwing.unlock();
  assert.equal(throwing.isEnabled(), false);
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /AudioContext unavailable/);
  throwing.handleEvent({ type: "wave:clear", wave: 1, wavesTotal: 5 });
  throwing.dispose();

  // A context whose nodes throw mid-cue is caught and reported, not propagated.
  const broken = createFakeAudioContext();
  broken.failOscillators = true;
  const cueErrors = [];
  const brokenDirector = createAudioDirector({
    getSettings: () => makeSettings(),
    createContext: () => broken,
    gestureTarget: createFakeGestureTarget(),
    documentTarget: null,
    onError: (message, error) => cueErrors.push({ message, error }),
  });
  brokenDirector.unlock();
  brokenDirector.handleEvent({ type: "reward-chime" });
  brokenDirector.handleEvent({ type: "wave:clear", wave: 1, wavesTotal: 5 });
  assert.ok(cueErrors.length >= 1, "scheduling failure is reported through onError");
  brokenDirector.dispose();

  // Node/jsdom has no AudioContext: the default factory yields null instead of throwing.
  const savedAudioContext = globalThis.AudioContext;
  const savedWebkit = globalThis.webkitAudioContext;
  try {
    delete globalThis.AudioContext;
    delete globalThis.webkitAudioContext;
    assert.equal(createDefaultAudioContext(), null);
    const jsdomSafe = createAudioDirector({ getSettings: () => makeSettings(), gestureTarget: createFakeGestureTarget(), documentTarget: null });
    jsdomSafe.unlock();
    jsdomSafe.handleEvent({ type: "skill:started", skillId: "inferno" });
    jsdomSafe.handleSnapshot(guardianFixture.snapshot);
    assert.equal(jsdomSafe.isEnabled(), false);
    jsdomSafe.dispose();
  } finally {
    if (savedAudioContext !== undefined) globalThis.AudioContext = savedAudioContext;
    if (savedWebkit !== undefined) globalThis.webkitAudioContext = savedWebkit;
  }
});

test("AudioContext and ambience start only after a user gesture; pre-unlock cues are skipped; dispose tears down", async () => {
  let contextFactoryCalls = 0;
  const { audio, state, gestureTarget, documentTarget } = makeDirector({
    createContext: () => {
      contextFactoryCalls += 1;
      const ctx = createFakeAudioContext();
      state.contexts.push(ctx);
      return ctx;
    },
  });

  assert.equal(audio.isEnabled(), false);
  assert.equal(audio.isUnlocked(), false);
  assert.equal(gestureTarget.count("pointerdown"), 1);
  assert.equal(gestureTarget.count("keydown"), 1);
  assert.equal(gestureTarget.count("touchstart"), 1);

  // Events and guardian snapshots before any gesture do not create a context or play.
  audio.handleEvent({ type: "skill:started", skillId: "cleave" });
  audio.handleSnapshot(guardianFixture.snapshot);
  assert.equal(contextFactoryCalls, 0);
  assert.deepEqual(state.cues, []);
  assert.equal(audio.isEnabled(), false);

  gestureTarget.dispatch("pointerdown");
  assert.equal(contextFactoryCalls, 1);
  assert.equal(audio.isEnabled(), true);
  assert.equal(audio.isUnlocked(), true);
  assert.equal(gestureTarget.total(), 0, "gesture listeners are removed after unlock");
  const ctx = state.contexts[0];
  assert.equal(ctx.resumed, 1);
  assert.equal(ctx.state, "running");
  assert.equal(ctx.gains[0].gain.value, 0.7, "master mixer gain");
  assert.equal(ctx.gains[1].gain.value, 0.7, "sfx mixer gain");
  assert.equal(ctx.gains[2].gain.value, 0.7, "music mixer gain");
  assert.ok(ctx.gains[1].connections.includes(ctx.gains[0]), "sfx bus routes through master");
  assert.ok(ctx.gains[2].connections.includes(ctx.gains[0]), "music bus routes through master");
  assert.ok(ctx.gains[0].connections.includes(ctx.destination), "master routes to destination");
  assert.ok(ctx.oscillators.length > 0, "ambience bed starts after unlock");
  for (const osc of ctx.oscillators) {
    assert.ok(osc.startedAt.length === 1 && osc.startedAt[0] >= ctx.currentTime);
  }

  // Once unlocked, a skill event schedules its impact cue with valid start/stop ordering.
  const oscillatorsBefore = ctx.oscillators.length;
  state.now = 500;
  audio.handleEvent({ type: "skill:started", skillId: "cleave" });
  assert.deepEqual(state.cues, ["melee-impact"]);
  assert.ok(ctx.oscillators.length > oscillatorsBefore);
  for (const osc of ctx.oscillators) {
    for (const stopAt of osc.stoppedAt) {
      const startedAt = osc.startedAt[0] ?? 0;
      assert.ok(stopAt > startedAt, "oscillator stop must follow start");
    }
  }

  // A second gesture is a no-op; visibility events toggle the ambience bed.
  gestureTarget.dispatch("pointerdown");
  assert.equal(contextFactoryCalls, 1);
  const ambienceOscillators = ctx.oscillators.length;
  documentTarget.setHidden(true);
  for (const osc of ctx.oscillators.slice(0, ambienceOscillators)) {
    assert.ok(osc.stoppedAt.length === 1, "hiding the tab stops the ambience bed");
  }
  documentTarget.setHidden(false);
  assert.ok(ctx.oscillators.length > ambienceOscillators, "showing the tab restarts the ambience bed");

  const activeAmbience = ctx.oscillators.slice(ambienceOscillators);
  audio.dispose();
  assert.equal(ctx.closed, true);
  assert.equal(documentTarget.total(), 0, "visibility listener removed on dispose");
  for (const osc of activeAmbience) assert.ok(osc.stoppedAt.length >= 1, "dispose stops ambience");
  const cuesAfterDispose = state.cues.length;
  state.now = 2000;
  audio.handleEvent({ type: "wave:clear", wave: 1, wavesTotal: 5 });
  assert.equal(state.cues.length, cuesAfterDispose, "disposed director ignores events");
});

test("persisted mixer changes apply live to gain routing, mute/skip cues and pause the ambience bed", () => {
  const storage = createFakeStorage();
  const settings = createSettingsStore({ initial: makeSettings(), storage });
  const controller = createShellController({
    settings,
    initialScene: { context: "ok", paused: false, quality: "mid" },
    now: () => 1000,
    schedule: () => () => {},
    fetch: null,
  });
  const { audio, state, gestureTarget } = makeDirector({ settings: settings.get() });
  // Keep director settings in sync the way main.ts does (connectAudioToShell wires both sides).
  const disconnect = connectAudioToShell(audio, controller, {
    get: () => settings.get(),
    subscribe: (listener) => settings.subscribe(listener),
  });
  state.settings = settings.get();
  settings.subscribe((next) => {
    state.settings = next;
  });

  gestureTarget.dispatch("pointerdown");
  const ctx = state.contexts[0];
  assert.equal(ctx.gains[0].gain.value, 0.7);
  assert.equal(ctx.gains[1].gain.value, 0.7);
  assert.equal(ctx.gains[2].gain.value, 0.7);
  assert.ok(ctx.oscillators.length > 0, "ambience running at default mixer");

  // HUD mixer command persists and updates gain nodes immediately; sfx 0 mutes SFX only.
  controller.commands.updateSetting("audio", { master: 0.5, music: 0.25, sfx: 0 });
  assert.equal(ctx.gains[0].gain.value, 0.5);
  assert.equal(ctx.gains[1].gain.value, 0);
  assert.equal(ctx.gains[2].gain.value, 0.25);
  const persisted = JSON.parse(storage.map.get("towerrpg.settings.v1"));
  assert.deepEqual(persisted.audio, { master: 0.5, music: 0.25, sfx: 0 });
  assert.ok(ctx.oscillators.length > 0, "music channel still audible so ambience stays up");
  const beforeSfxMute = state.cues.length;
  state.now = 500;
  audio.handleEvent({ type: "skill:started", skillId: "lance" });
  audio.handleEvent({ type: "wave:clear", wave: 2, wavesTotal: 5 });
  assert.equal(state.cues.length, beforeSfxMute, "sfx 0 skips SFX scheduling while ambience stays");

  // Master 0 mutes everything and stops the ambience bed.
  const oscCountBeforeMasterMute = ctx.oscillators.length;
  controller.commands.updateSetting("audio", { master: 0, music: 0.8, sfx: 0.8 });
  assert.equal(ctx.gains[0].gain.value, 0);
  for (const osc of ctx.oscillators.slice(0, oscCountBeforeMasterMute)) {
    assert.ok(osc.stoppedAt.length === 1, "master mute stops ambience");
  }
  state.now = 1200;
  audio.handleEvent({ type: "wave:clear", wave: 3, wavesTotal: 5 });
  assert.equal(state.cues.length, beforeSfxMute, "master 0 skips all cues");

  // Master restored but music 0: SFX play again, ambience stays off.
  controller.commands.updateSetting("audio", { master: 0.8, music: 0, sfx: 0.8 });
  assert.equal(ctx.gains[0].gain.value, 0.8);
  state.now = 2000;
  audio.handleEvent({ type: "wave:clear", wave: 4, wavesTotal: 5 });
  assert.deepEqual(state.cues.slice(beforeSfxMute), ["reward-chime"]);
  const createsBefore = ctx.oscillators.length;
  controller.commands.updateSetting("audio", { master: 0.8, music: 0.5, sfx: 0.8 });
  assert.ok(ctx.oscillators.length > createsBefore, "music restored restarts ambience");

  // A reload restores the persisted mixer values through the existing settings loader.
  const reloaded = loadSettings(makeSettings(), storage);
  assert.deepEqual(reloaded.audio, { master: 0.8, music: 0.5, sfx: 0.8 });

  disconnect();
  assert.equal(audio.isEnabled(), false);
  const cuesAtDisconnect = state.cues.length;
  controller.commands.updateSetting("audio", { master: 0.1, music: 0.1, sfx: 0.1 });
  assert.equal(state.cues.length, cuesAtDisconnect);
  controller.dispose();
});

test("cue throttling prevents machine-gun impacts and replays the boss stinger only for a new guardian", () => {
  const { audio, state, gestureTarget } = makeDirector();
  gestureTarget.dispatch("pointerdown");
  const ctx = state.contexts[0];
  const ambienceOscillators = ctx.oscillators.length;

  state.now = 1000;
  audio.handleEvent({ type: "skill:started", skillId: "cleave" });
  audio.handleEvent({ type: "enemy:damage", enemyId: "enemy-1", hp: 90, hpMax: 100, trailingHp: 100 });
  assert.deepEqual(state.cues, ["melee-impact"], "same-frame skill hit + damage share one throttle window");
  state.now = 1050;
  audio.handleEvent({ type: "enemy:damage", enemyId: "enemy-1", hp: 80, hpMax: 100, trailingHp: 100 });
  assert.deepEqual(state.cues, ["melee-impact"]);
  state.now = 1120;
  audio.handleEvent({ type: "enemy:damage", enemyId: "enemy-1", hp: 70, hpMax: 100, trailingHp: 100 });
  assert.deepEqual(state.cues, ["melee-impact", "melee-impact"]);

  state.now = 2000;
  audio.handleEvent({ type: "wave:clear", wave: 1, wavesTotal: 5 });
  state.now = 2050;
  audio.handleEvent({ type: "wave:clear", wave: 2, wavesTotal: 5 });
  assert.deepEqual(state.cues.slice(2), ["reward-chime"]);

  const normalSnapshot = {
    ...guardianFixture.snapshot,
    combat: {
      ...guardianFixture.snapshot.combat,
      enemy: { ...guardianFixture.snapshot.combat.enemy, id: "enemy-f1-w1-1", levelLabel: "Lv 1", name: "Shade" },
    },
  };
  audio.handleSnapshot(normalSnapshot);
  assert.equal(state.cues.length, 3, "normal enemies do not trigger the boss stinger");

  audio.handleSnapshot(guardianFixture.snapshot);
  audio.handleSnapshot(guardianFixture.snapshot);
  assert.deepEqual(state.cues.slice(3), ["boss-stinger"], "one stinger per guardian encounter");
  state.now = 3000;
  audio.handleSnapshot({
    ...guardianFixture.snapshot,
    combat: {
      ...guardianFixture.snapshot.combat,
      enemy: { ...guardianFixture.snapshot.combat.enemy, id: "guardian-f2-w5-7" },
    },
  });
  assert.deepEqual(state.cues.slice(3), ["boss-stinger", "boss-stinger"], "the next guardian gets its own stinger");
  assert.ok(ctx.oscillators.length > ambienceOscillators);

  // Every oscillator created by the cue synth was started after the ambience and stopped cleanly.
  for (const osc of ctx.oscillators.slice(ambienceOscillators)) {
    assert.equal(osc.startedAt.length, 1);
    assert.equal(osc.stoppedAt.length, 1);
    assert.ok(osc.stoppedAt[0] > osc.startedAt[0]);
  }
  // Noise buffers are cached per context and reused by cue noise layers.
  assert.equal(ctx.bufferCount, 1);
  audio.dispose();
});

test("reduced-motion parity skips ambience, attenuates the floor whoosh and follows the shared settings toggle", () => {
  // In-app reduced motion: no ambience bed on unlock; floor whoosh gain is halved.
  const reduced = makeDirector({ settings: makeSettings({ reduceMotion: true }) });
  reduced.gestureTarget.dispatch("pointerdown");
  const reducedCtx = reduced.state.contexts[0];
  assert.equal(reducedCtx.oscillators.length, 0, "reduced motion skips the continuous ambience bed");
  reduced.state.now = 100;
  reduced.audio.handleEvent({ type: "floor:change", current: 2, total: 30, tier: "crypt", direction: "ascent", transition: "stairs" });
  assert.deepEqual(reduced.state.cues, ["floor-ascent"]);
  assert.ok(Math.abs(maxLinearPeak(reducedCtx) - 0.26 * 0.65 * 0.5) < 1e-6, "floor whoosh runs at half gain under reduced motion");
  reduced.audio.dispose();

  // OS preference alone has the same effect (effective reduce motion, D-10).
  const osReduced = makeDirector({ osPrefersReducedMotion: true });
  osReduced.gestureTarget.dispatch("pointerdown");
  const osCtx = osReduced.state.contexts[0];
  assert.equal(osCtx.oscillators.length, 0);
  osReduced.state.now = 100;
  osReduced.audio.handleEvent({ type: "floor:change", current: 2, total: 30, tier: "crypt", direction: "descent", transition: "crossfade" });
  assert.deepEqual(osReduced.state.cues, ["floor-descent"]);
  assert.ok(Math.abs(maxLinearPeak(osCtx) - 0.26 * 0.65 * 0.5) < 1e-6);
  osReduced.audio.dispose();

  // Full-motion baseline: ambience runs and the floor whoosh is at full gain.
  const full = makeDirector();
  full.gestureTarget.dispatch("pointerdown");
  const fullCtx = full.state.contexts[0];
  assert.ok(fullCtx.oscillators.length > 0, "ambience runs without reduced motion");
  full.state.now = 100;
  full.audio.handleEvent({ type: "floor:change", current: 2, total: 30, tier: "crypt", direction: "ascent", transition: "stairs" });
  assert.ok(Math.abs(maxLinearPeak(fullCtx) - 0.26 * 0.65) < 1e-6, "full motion floor whoosh at full gain");
  full.audio.dispose();

  // Runtime toggle through the shared settings store stops/restarts ambience live.
  const storage = createFakeStorage();
  const settings = createSettingsStore({ initial: makeSettings(), storage });
  const toggled = makeDirector({ settings: settings.get() });
  toggled.state.settings = settings.get();
  connectAudioToShell(toggled.audio, { events: () => () => {}, subscribe: () => () => {} }, {
    get: () => settings.get(),
    subscribe: (listener) =>
      settings.subscribe((next) => {
        toggled.state.settings = next;
        listener(next);
      }),
  });
  toggled.gestureTarget.dispatch("pointerdown");
  const ctx = toggled.state.contexts[0];
  assert.ok(ctx.oscillators.length > 0);
  const beforeToggle = ctx.oscillators.length;
  settings.update("reduceMotion", true);
  for (const osc of ctx.oscillators.slice(0, beforeToggle)) {
    assert.ok(osc.stoppedAt.length === 1, "enabling reduce motion stops ambience live");
  }
  settings.update("reduceMotion", false);
  assert.ok(ctx.oscillators.length > beforeToggle, "disabling reduce motion restarts ambience live");
  toggled.audio.dispose();
});

test("live shell integration wires combat, floor, reward and guardian snapshots to cue playback", () => {
  const settings = createSettingsStore({ initial: makeSettings(), storage: null });
  let nowMs = 1000;
  const controller = createShellController({
    settings,
    initialScene: { context: "ok", paused: false, quality: "mid" },
    now: () => nowMs,
    schedule: () => () => {},
    fetch: null,
  });
  const state = { contexts: [], cues: [], errors: [] };
  const gestureTarget = createFakeGestureTarget();
  const audio = createAudioDirector({
    getSettings: () => settings.get(),
    osPrefersReducedMotion: false,
    createContext: () => {
      const ctx = createFakeAudioContext();
      state.contexts.push(ctx);
      return ctx;
    },
    gestureTarget,
    documentTarget: createFakeDocumentTarget(),
    now: () => nowMs,
    onCue: (cue) => state.cues.push(cue),
    onError: (message, error) => state.errors.push({ message, error }),
  });
  const disconnect = connectAudioToShell(audio, controller, settings);

  // The live controller drives the shell; unlock comes from the first user gesture.
  controller.tick(50);
  assert.ok(controller.snapshot().combat.enemy, "combat enemy spawned");
  assert.deepEqual(state.cues, [], "no cues before unlock");
  gestureTarget.dispatch("pointerdown");
  assert.ok(state.contexts[0].oscillators.length > 0, "ambience starts on gesture");

  nowMs = 1500;
  controller.commands.skillTap("cleave");
  assert.ok(state.cues.includes("melee-impact"), "skill:started maps to the melee/skill impact cue");

  nowMs = 2000;
  controller.commands.ascendFloor();
  assert.ok(state.cues.includes("floor-ascent"), "floor:change maps to the floor whoosh cue");

  nowMs = 2600;
  controller.emit({ type: "wave:clear", wave: 1, wavesTotal: 5 });
  assert.ok(state.cues.includes("reward-chime"), "wave:clear maps to the reward chime");

  nowMs = 3200;
  controller.emit({ type: "session:claim-result", ok: true });
  assert.equal(state.cues.filter((cue) => cue === "reward-chime").length, 2, "successful idle claim plays the reward chime");
  nowMs = 3600;
  const beforeFailedClaim = state.cues.length;
  controller.emit({ type: "session:claim-result", ok: false, error: "offline" });
  assert.equal(state.cues.length, beforeFailedClaim, "failed claim is silent");

  // Guardian snapshot flows through controller.subscribe -> director.handleSnapshot.
  nowMs = 4500;
  controller.setContext("ok");
  const snapshotListeners = [];
  const fakeShell = {
    events: (listener) => {
      snapshotListeners.push(listener);
      return () => {};
    },
    subscribe: (listener) => {
      snapshotListeners.push(listener);
      return () => {};
    },
  };
  const secondState = { contexts: [], cues: [], errors: [] };
  const secondAudio = createAudioDirector({
    getSettings: () => settings.get(),
    createContext: () => {
      const ctx = createFakeAudioContext();
      secondState.contexts.push(ctx);
      return ctx;
    },
    gestureTarget,
    documentTarget: null,
    now: () => nowMs,
    onCue: (cue) => secondState.cues.push(cue),
    onError: () => {},
  });
  const disconnectSecond = connectAudioToShell(secondAudio, fakeShell, settings);
  gestureTarget.dispatch("pointerdown");
  for (const listener of snapshotListeners) listener(guardianFixture.snapshot);
  assert.deepEqual(secondState.cues, ["boss-stinger"], "guardian snapshot emits the boss stinger");
  disconnectSecond();

  disconnect();
  assert.equal(audio.isEnabled(), false);
  assert.deepEqual(state.errors, []);
  controller.dispose();
});

test("procedural synth exports are directly usable and never leak a throw", () => {
  const ctx = createFakeAudioContext("running");
  const bus = ctx.createGain();
  for (const cue of ["melee-impact", "floor-ascent", "floor-descent", "reward-chime", "boss-stinger"]) {
    const before = ctx.oscillators.length;
    playProceduralSfx(ctx, cue, bus, { pitch: 1, gain: 0.5 });
    assert.ok(ctx.oscillators.length > before, `${cue} schedules at least one oscillator`);
  }
  // Zero / invalid gains are skipped rather than scheduling silent-but-busy nodes.
  const beforeZero = ctx.oscillators.length;
  playProceduralSfx(ctx, "reward-chime", bus, { pitch: 1, gain: 0 });
  playProceduralSfx(ctx, "reward-chime", bus, { pitch: Number.NaN, gain: Number.NaN });
  assert.equal(ctx.oscillators.length, beforeZero);

  const ambience = startProceduralAmbience(ctx, bus);
  assert.ok(ambience !== null);
  const oscillators = [...ctx.oscillators];
  ambience.stop();
  ambience.stop();
  for (const osc of oscillators) assert.ok(osc.stoppedAt.length >= 1);
});
