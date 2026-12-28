import { test } from "node:test";
import assert from "node:assert/strict";

import { assetTransferReport, percentile, summarizeFrames } from "../src/game/spike/metrics.ts";

test("percentile returns the upper rank and rejects empty samples", () => {
  assert.equal(percentile([16, 17, 18, 19, 20], 0.5), 18);
  assert.equal(percentile([20, 16, 19, 17, 18], 0.95), 20);
  assert.equal(percentile([5], 0), 5);
  assert.throws(() => percentile([], 0.5));
  assert.throws(() => percentile([1], 1.5));
});

test("frame summarizer reports p50/p95/max, draw calls and fps", () => {
  const samples = [
    { frameMs: 16, drawCalls: 12, triangles: 310710 },
    { frameMs: 16.5, drawCalls: 13, triangles: 310710 },
    { frameMs: 33, drawCalls: 14, triangles: 310710 },
    { frameMs: 17, drawCalls: 14, triangles: 310710 },
  ];
  const summary = summarizeFrames(samples, 1000);
  assert.equal(summary.samples, 4);
  assert.equal(summary.p50, 16.5);
  assert.equal(summary.p95, 33);
  assert.equal(summary.max, 33);
  assert.equal(summary.drawCallsMax, 14);
  assert.equal(summary.fps, 4);
  assert.throws(() => summarizeFrames([], 1000));
});

test("asset transfer report flags the budget overrun and largest asset", () => {
  const report = assetTransferReport([
    { path: "./assets/hero_fighter_textured.glb", bytes: 33981712 },
    { path: "./assets/main.js", bytes: 1300000 },
  ], 20 * 1024 * 1024);
  assert.equal(report.totalBytes, 35281712);
  assert.equal(report.withinBudget, false);
  assert.equal(report.remainingBytes, 20 * 1024 * 1024 - 35281712);
  assert.equal(report.largest.path, "./assets/hero_fighter_textured.glb");
});
