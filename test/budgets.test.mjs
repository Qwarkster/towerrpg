import { test } from "node:test";
import assert from "node:assert/strict";

import {
  BUDGETS,
  HARD_LIMITS,
  adaptiveRenderScale,
  checkDownloadBudget,
  checkDrawCallBudget,
  checkFrameBudget,
  checkLoadBudget,
  checkTextureSize,
  clampDpr,
  clampRenderScale,
  parseQualityParam,
  targetFrameTimeMs,
  tierBudget,
} from "../src/game/budget/budgets.ts";

test("tier targets follow A3: 60 fps high, adaptive 30-60 mid, 30 fps low", () => {
  assert.deepEqual(BUDGETS.tiers.map((tier) => [tier.id, tier.minFps, tier.targetFps]), [
    ["high", 60, 60],
    ["mid", 30, 60],
    ["low", 30, 30],
  ]);
  assert.equal(tierBudget("high").renderScale[0], 0.75);
  assert.equal(tierBudget("mid").renderScale[0], 0.5);
  assert.equal(tierBudget("mid").renderScale[1], 0.85);
  assert.equal(targetFrameTimeMs("high"), 1000 / 60);
  assert.equal(targetFrameTimeMs("low"), 1000 / 30);
});

test("DPR is capped at 2 and render scale is bounded to 0.5-1.0", () => {
  assert.equal(BUDGETS.dprCap, 2);
  assert.equal(clampDpr(3), 2);
  assert.equal(clampDpr(1.25), 1.25);
  assert.equal(clampDpr(0.5), 1);
  assert.equal(clampRenderScale(0.1), 0.5);
  assert.equal(clampRenderScale(1.8), 1.0);
  assert.equal(clampRenderScale(0.77), 0.77);
  assert.equal(HARD_LIMITS.renderScaleMin, 0.5);
  assert.equal(HARD_LIMITS.renderScaleMax, 1.0);
});

test("draw-call boundary: working target is 150-200 and absolute mobile cap is 200", () => {
  assert.deepEqual(BUDGETS.drawCalls, { mobileVendorMin: 100, mobileVendorMax: 200, workingTargetMin: 150, workingTargetMax: 200, lowTierTarget: 100 });
  assert.equal(HARD_LIMITS.drawCallsAbsoluteMax, 200);
  assert.equal(checkDrawCallBudget(200, "high").ok, true);
  assert.equal(checkDrawCallBudget(200, "high").violations.length, 0);
  assert.equal(checkDrawCallBudget(201, "high").ok, false);
  assert.equal(checkDrawCallBudget(200, "mid").ok, true);
  assert.equal(checkDrawCallBudget(100, "low").ok, true);
  assert.equal(checkDrawCallBudget(101, "low").ok, false);
});

test("texture boundary: 2048 characters/props and 4096 atlas", () => {
  assert.deepEqual(BUDGETS.textures, { characterPropMax: 2048, atlasMax: 4096 });
  assert.equal(checkTextureSize(2048, 2048, "character-prop").ok, true);
  assert.equal(checkTextureSize(4096, 2048, "character-prop").ok, false);
  assert.equal(checkTextureSize(4096, 4096, "atlas").ok, true);
  assert.equal(checkTextureSize(4096, 4097, "atlas").ok, false);
  assert.throws(() => checkTextureSize(0, 1024, "atlas"));
});

test("download boundary: 3-5 MiB gzip first playable, 20 MiB gzip before first combat", () => {
  assert.equal(BUDGETS.download.firstPlayableMinBytes, 3 * 1024 * 1024);
  assert.equal(BUDGETS.download.firstPlayableMaxBytes, 5 * 1024 * 1024);
  assert.equal(BUDGETS.download.beforeFirstCombatMaxBytes, 20 * 1024 * 1024);
  assert.equal(checkDownloadBudget(5 * 1024 * 1024, "first-playable").ok, true);
  assert.equal(checkDownloadBudget(5 * 1024 * 1024 + 1, "first-playable").ok, false);
  assert.equal(checkDownloadBudget(20 * 1024 * 1024, "before-first-combat").ok, true);
  assert.equal(checkDownloadBudget(20 * 1024 * 1024 + 1, "before-first-combat").ok, false);
});

test("frame and load boundaries map to 30/60 fps and 5 s first playable", () => {
  assert.equal(checkFrameBudget(1000 / 60, "high").ok, true);
  assert.equal(checkFrameBudget(16.67, "high").ok, false);
  assert.equal(checkFrameBudget(33.33, "mid").ok, true);
  assert.equal(checkFrameBudget(33.34, "mid").ok, false);
  assert.equal(checkLoadBudget(5000).ok, true);
  assert.equal(checkLoadBudget(5001).ok, false);
});

test("adaptive render scale steps within the tier bounds", () => {
  assert.equal(adaptiveRenderScale({ frameMs: 40, tierId: "mid", renderScale: 0.5 }), 0.5);
  assert.equal(adaptiveRenderScale({ frameMs: 8.5, tierId: "mid", renderScale: 0.8 }), 0.85);
  assert.equal(adaptiveRenderScale({ frameMs: 45, tierId: "high", renderScale: 0.75 }), 0.75);
  assert.equal(adaptiveRenderScale({ frameMs: 20, tierId: "high", renderScale: 0.9 }), 0.85);
  assert.ok(Math.abs(adaptiveRenderScale({ frameMs: 45, tierId: "low", renderScale: 0.6 }) - 0.55) < 1e-9);
});

test("quality flags default to mid/WebGL2 and allow WebGPU behind high tier without forceWebGL", () => {
  assert.deepEqual(parseQualityParam(""), { tierId: "mid", forceWebGL: false });
  assert.deepEqual(parseQualityParam(null, { forceWebGL: "1" }), { tierId: "mid", forceWebGL: true });
  assert.deepEqual(parseQualityParam("low"), { tierId: "low", forceWebGL: false });
  assert.deepEqual(parseQualityParam("high"), { tierId: "high", forceWebGL: false });
  assert.equal(BUDGETS.defaultRenderer, "webgl2");
});
