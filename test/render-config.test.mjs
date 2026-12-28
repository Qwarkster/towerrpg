import { test } from "node:test";
import assert from "node:assert/strict";

import { applyPixelBudget, readQualityFlags } from "../src/game/render/quality.ts";

test("WebGL2 is the default renderer even for high tier", () => {
  const flags = readQualityFlags("?quality=high", 3);
  assert.equal(flags.renderer, "webgl2");
  assert.equal(flags.tierId, "high");
  assert.equal(flags.dpr, 2);
  assert.equal(flags.renderScale, 0.75);
  assert.equal(flags.webgpuEnabled, false);
});

test("WebGPU is opt-in for high tier and forceWebGL overrides it", () => {
  const webgpu = readQualityFlags("?quality=high&webgpu=1", 2);
  assert.equal(webgpu.renderer, "webgpu");
  assert.equal(webgpu.webgpuEnabled, true);
  const forced = readQualityFlags("?quality=high&webgpu=1&forceWebGL=1", 2);
  assert.equal(forced.renderer, "webgl2");
  assert.equal(forced.forceWebGL, true);
  const midWebgpu = readQualityFlags("?quality=mid&renderer=webgpu", 2);
  assert.equal(midWebgpu.renderer, "webgl2");
});

test("render scale is clamped to the tier range and DPR stays capped at 2", () => {
  assert.equal(readQualityFlags("?quality=mid&renderScale=0.99", 2).renderScale, 0.85);
  assert.equal(readQualityFlags("?quality=mid&renderScale=0.2", 2).renderScale, 0.5);
  assert.equal(readQualityFlags("", 4).dpr, 2);
  const size = applyPixelBudget(390, 844, 3, 0.5);
  assert.deepEqual(size, { width: 390, height: 844, pixelRatio: 1 });
});
