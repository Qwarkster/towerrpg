import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
import { mountHud } from "../../src/hud/index.ts";

const fixtureDir = new URL("../fixtures/hud/", import.meta.url);

export function loadFixture(id) {
  return JSON.parse(readFileSync(new URL(`${id}.json`, fixtureDir), "utf8"));
}

export function loadManifest() {
  return JSON.parse(readFileSync(new URL("manifest.json", fixtureDir), "utf8"));
}

const GLOBALS = [
  "window",
  "document",
  "HTMLElement",
  "Element",
  "Node",
  "Event",
  "KeyboardEvent",
  "MouseEvent",
  "SVGElement",
  "requestAnimationFrame",
  "cancelAnimationFrame",
  "performance",
];

export function setupDom(url = "http://localhost/") {
  const dom = new JSDOM(
    '<!doctype html><html><head></head><body><div id="app" class="app-shell" data-mode="combat"><canvas id="scene" aria-hidden="true"></canvas><div id="hud-root"></div></div></body></html>',
    { pretendToBeVisual: true, url },
  );
  const saved = new Map();
  for (const key of GLOBALS) saved.set(key, globalThis[key]);
  const win = dom.window;
  globalThis.window = win;
  globalThis.document = win.document;
  globalThis.HTMLElement = win.HTMLElement;
  globalThis.Element = win.Element;
  globalThis.Node = win.Node;
  globalThis.Event = win.Event;
  globalThis.KeyboardEvent = win.KeyboardEvent;
  globalThis.MouseEvent = win.MouseEvent;
  globalThis.SVGElement = win.SVGElement;
  globalThis.requestAnimationFrame = win.requestAnimationFrame ? win.requestAnimationFrame.bind(win) : () => 0;
  globalThis.cancelAnimationFrame = win.cancelAnimationFrame ? win.cancelAnimationFrame.bind(win) : () => {};
  if (win.navigator && "vibrate" in win.navigator === false) {
    Object.defineProperty(win.navigator, "vibrate", { value: () => true, configurable: true });
  }
  return {
    dom,
    window: win,
    document: win.document,
    cleanup() {
      for (const key of GLOBALS) {
        const prev = saved.get(key);
        if (prev === undefined) delete globalThis[key];
        else globalThis[key] = prev;
      }
      dom.window.close();
    },
  };
}

export function createFakeBridge(initialSnapshot, options = {}) {
  let snapshot = structuredClone(initialSnapshot);
  let nowMs = options.nowMs ?? 0;
  const snapshotListeners = new Set();
  const eventListeners = new Set();
  const log = [];
  const defaults = structuredClone(options.defaults ?? initialSnapshot.settings);
  let lastReset = null;

  const record = (command, ...args) => {
    log.push({ command, args, atMs: nowMs });
  };
  const bump = (patch) => {
    snapshot = { ...snapshot, ...patch, revision: snapshot.revision + 1 };
    for (const listener of [...snapshotListeners]) listener(snapshot);
  };
  const updateSetting = (key, value) => {
    record("updateSetting", key, value);
    // Commands are faked like the shell controller: log only; tests can drive snapshots explicitly.
  };
  const commands = {
    skillTap: (id) => record("skillTap", id),
    skillHoldStart: (id) => record("skillHoldStart", id),
    skillHoldEnd: (id) => record("skillHoldEnd", id),
    skillCancel: (id) => record("skillCancel", id),
    strikeTap: () => record("strikeTap"),
    strikeHoldStart: () => record("strikeHoldStart"),
    strikeHoldEnd: () => record("strikeHoldEnd"),
    setAutoBattle: (on) => {
      record("setAutoBattle", on);
      if (!options.logOnlyMutations) {
        const combat = snapshot.combat ? { ...snapshot.combat, autoBattle: on } : snapshot.combat;
        bump({ combat });
      }
    },
    ascendFloor: () => record("ascendFloor"),
    descendFloor: () => record("descendFloor"),
    openSettings: () => {
      record("openSettings");
      bump({ mode: "settings", scene: { ...snapshot.scene, paused: true } });
    },
    closeSheet: (sheet) => {
      record("closeSheet", sheet);
      if (["settings", "session-return", "onboarding"].includes(snapshot.mode)) {
        const onboarding = snapshot.onboarding ? { ...snapshot.onboarding, active: false } : snapshot.onboarding;
        bump({ mode: "combat", scene: { ...snapshot.scene, paused: false }, onboarding });
      }
    },
    claimIdle: (request) => record("claimIdle", request),
    useBoost: (request) => record("useBoost", request),
    updateSetting,
    resetSettings: () => {
      record("resetSettings");
      if (!options.logOnlyMutations) {
        lastReset = { previous: structuredClone(snapshot.settings), at: Date.now() };
        bump({ settings: structuredClone(defaults) });
      }
    },
    undoResetSettings: () => {
      record("undoResetSettings");
      if (!options.logOnlyMutations) {
        if (lastReset && Date.now() - lastReset.at <= 5000) {
          bump({ settings: lastReset.previous });
          lastReset = null;
        }
      }
    },
    coachNext: () => record("coachNext"),
    coachBack: () => record("coachBack"),
    coachSkip: () => {
      record("coachSkip");
      if (!options.logOnlyMutations) {
        const onboarding = snapshot.onboarding ? { ...snapshot.onboarding, active: false } : snapshot.onboarding;
        bump({ mode: "combat", scene: { ...snapshot.scene, paused: false }, onboarding });
      }
    },
    replayOnboarding: () => record("replayOnboarding"),
  };

  return {
    bridge: {
      getSnapshot: () => snapshot,
      subscribe: (listener) => {
        snapshotListeners.add(listener);
        return () => snapshotListeners.delete(listener);
      },
      onEvent: (listener) => {
        eventListeners.add(listener);
        return () => eventListeners.delete(listener);
      },
      commands,
      now: () => nowMs,
      // test helpers (not part of HudBridge)
      advance(ms) {
        nowMs += Math.max(0, ms);
      },
      emit(event) {
        for (const listener of [...eventListeners]) listener(event);
      },
      setSnapshot(next) {
        snapshot = structuredClone(next);
        for (const listener of [...snapshotListeners]) listener(snapshot);
      },
      patchSnapshot(patch) {
        bump(structuredClone(patch));
      },
      get settings() {
        return snapshot.settings;
      },
    },
    log,
  };
}

export function mountFixture(fixtureId, options = {}) {
  const fixture = loadFixture(fixtureId);
  const dom = setupDom(options.url ?? `http://localhost/?fixture=${fixtureId}`);
  dom.document.documentElement.dataset.fixture = fixtureId;
  const { bridge, log } = createFakeBridge(fixture.snapshot, options);
  const root = dom.document.getElementById("hud-root");
  const handle = mountHud(root, bridge);
  return {
    fixture,
    root,
    handle,
    bridge,
    log,
    cleanup() {
      handle.destroy();
      dom.cleanup();
    },
  };
}

export function allByTestId(root) {
  const map = new Map();
  for (const el of root.querySelectorAll("[data-testid]")) {
    const id = el.getAttribute("data-testid");
    if (!map.has(id)) map.set(id, []);
    map.get(id).push(el);
  }
  return map;
}

export function byTestId(root, id) {
  return root.querySelector(`[data-testid="${id}"]`);
}

export function nodeCount(root) {
  return root.querySelectorAll("*").length + 1;
}

export function dispatchKey(target, type, key, init = {}) {
  const event = new window.KeyboardEvent(type, { key, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

export function dispatchPointer(target, type, pointerId = 1, init = {}) {
  const event = new window.Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    pointerId: { value: pointerId },
    button: { value: 0 },
    ...Object.fromEntries(Object.entries(init).map(([k, v]) => [k, { value: v }])),
  });
  target.dispatchEvent(event);
  return event;
}
