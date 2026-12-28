import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

import { injectContextLoss, watchContextLoss } from "../src/app/boot.ts";
import { createSettingsStore, createShellController, defaultSettings } from "../src/app/settings-store.ts";

function makeCanvas() {
  const dom = new JSDOM('<!doctype html><html><body><canvas id="scene"></canvas></body></html>', { pretendToBeVisual: true });
  return { dom, window: dom.window, canvas: dom.window.document.getElementById("scene") };
}

function makeController(onEvents) {
  const settings = createSettingsStore({ initial: defaultSettings(), storage: null });
  let nowMs = 0;
  const controller = createShellController({
    settings,
    initialScene: { context: "ok", paused: false, quality: "mid" },
    vibration: true,
    now: () => nowMs,
    schedule: () => () => {},
    seed: 1,
    fetch: () => new Promise(() => {}),
  });
  if (onEvents) controller.events(onEvents);
  return {
    controller,
    tickWithClock(deltaMs) {
      nowMs += deltaMs;
      controller.tick(deltaMs);
    },
  };
}

test("watchContextLoss maps webglcontextlost/restored to scene context and pauses combat", () => {
  const { window, canvas } = makeCanvas();
  const harness = makeController();
  const { controller, tickWithClock } = harness;
  tickWithClock(50);
  assert.ok(controller.snapshot().combat.enemy, "first step spawns an enemy");

  const states = [];
  const handlers = watchContextLoss(canvas, (state) => {
    states.push(state);
    controller.setContext(state);
  });

  const lostEvent = new window.Event("webglcontextlost", { cancelable: true });
  const dispatched = canvas.dispatchEvent(lostEvent);
  assert.equal(dispatched, false, "webglcontextlost is canceled with preventDefault");
  assert.equal(lostEvent.defaultPrevented, true);
  assert.deepEqual(states, ["lost"]);
  assert.equal(controller.snapshot().scene.context, "lost");

  const beforeLost = structuredClone(controller.snapshot().combat);
  tickWithClock(5000);
  assert.deepEqual(controller.snapshot().combat, beforeLost, "lost context freezes the live combat clock");

  canvas.dispatchEvent(new window.Event("webglcontextrestored"));
  assert.deepEqual(states, ["lost", "ok"]);
  assert.equal(controller.snapshot().scene.context, "ok");
  tickWithClock(1000);
  assert.notDeepEqual(controller.snapshot().combat, beforeLost, "restored context resumes combat");

  handlers.dispose();
  canvas.dispatchEvent(new window.Event("webglcontextlost", { cancelable: true }));
  assert.deepEqual(states, ["lost", "ok"], "dispose removes both listeners");
  assert.equal(controller.snapshot().scene.context, "ok");
  controller.dispose();
});

test("injectContextLoss drives WEBGL_lose_context and feeds the existing watchContextLoss wiring", () => {
  const { window, canvas } = makeCanvas();
  const calls = [];
  const extension = {
    loseContext: () => {
      calls.push("loseContext");
      canvas.dispatchEvent(new window.Event("webglcontextlost", { cancelable: true }));
    },
    restoreContext: () => {
      calls.push("restoreContext");
      canvas.dispatchEvent(new window.Event("webglcontextrestored"));
    },
  };
  const gl = { getExtension: (name) => (name === "WEBGL_lose_context" ? extension : null) };
  canvas.getContext = (type) => (type === "webgl2" ? gl : null);

  const harness = makeController();
  const states = [];
  const handlers = watchContextLoss(canvas, (state) => {
    states.push(state);
    harness.controller.setContext(state);
  });
  const injection = injectContextLoss(canvas);
  assert.ok(injection, "WEBGL_lose_context extension is detected");
  assert.equal(injection.supported, true);

  assert.equal(injection.lose(), true);
  assert.deepEqual(calls, ["loseContext"]);
  assert.deepEqual(states, ["lost"]);
  assert.equal(harness.controller.snapshot().scene.context, "lost");

  const beforeLost = structuredClone(harness.controller.snapshot().combat);
  harness.tickWithClock(2000);
  assert.deepEqual(harness.controller.snapshot().combat, beforeLost, "injected loss freezes combat until restore");

  assert.equal(injection.restore(), true);
  assert.deepEqual(calls, ["loseContext", "restoreContext"]);
  assert.deepEqual(states, ["lost", "ok"]);
  assert.equal(harness.controller.snapshot().scene.context, "ok");
  harness.tickWithClock(1000);
  assert.notDeepEqual(harness.controller.snapshot().combat, beforeLost);

  handlers.dispose();
  harness.controller.dispose();

  // Extension/context absent degrades cleanly (host Chromium has no WebGL2 context).
  assert.equal(injectContextLoss({ getContext: () => null }), null);
  assert.equal(injectContextLoss({ getContext: () => ({ getExtension: () => null }) }), null);
});

test("app entry wires context-loss injection and stage sync without changing the HUD contract", () => {
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  const boot = readFileSync(new URL("../src/app/boot.ts", import.meta.url), "utf8");
  const contract = readFileSync(new URL("../src/contracts/hud-bridge.ts", import.meta.url), "utf8");
  assert.match(boot, /export function injectContextLoss\(canvas: HTMLCanvasElement\)/);
  assert.match(boot, /WEBGL_lose_context/);
  assert.match(main, /onContextChange: \(context\) => controller\.setContext\(context\)/);
  assert.match(main, /injectContextLoss\(canvas\)/);
  assert.match(main, /loseContext: \(\) => getContextLoss\(\)\?\.lose\(\) \?\? false/);
  assert.match(main, /restoreContext: \(\) => getContextLoss\(\)\?\.restore\(\) \?\? false/);
  assert.match(main, /bootedStage\.applySnapshot\(controller\.snapshot\(\)\.combat \?\? null, clock\.now\(\)\)/);
  assert.match(main, /bootedStage\.applySnapshot\(snapshot\.combat, clock\.now\(\)\)/);
  assert.match(main, /bootedStage\.handleEvent\(event, clock\.now\(\)\)/);
  assert.match(main, /applyProjection\(projectSceneSettings\(/);
  // The signed-off bridge contract stays unchanged (no stage-specific additions).
  assert.doesNotMatch(contract, /CryptCue|CryptStage|applySnapshot\(snapshot: CombatSnapshot/);
});
