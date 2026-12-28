import { BUDGETS, checkDownloadBudget, checkDrawCallBudget, checkFrameBudget, checkLoadBudget, tierBudget } from "../game/budget/budgets";
import { loadGltf, summarizeGltf } from "../game/gltf/load-gltf";
import { createRenderSurface } from "../game/render/renderer";
import { readQualityFlags } from "../game/render/quality";
import { createStage } from "../game/render/scene";
import { summarizeFrames, type FrameSample } from "../game/spike/metrics";
import * as THREE from "three";

const panel = document.getElementById("spike-panel");
const canvas = document.getElementById("spike-canvas") as HTMLCanvasElement;

const write = (text: string) => {
  if (panel) panel.textContent = text;
};

async function run(): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  const assetUrl = params.get("asset") ?? "./assets/hero_fighter_textured.glb";
  const durationMs = Number(params.get("durationMs") ?? "4000");
  const flags = readQualityFlags(window.location.search, window.devicePixelRatio || 1);
  const surface = await createRenderSurface(canvas, flags, window.innerWidth, window.innerHeight);
  const stage = createStage(new THREE.Scene());
  const started = performance.now();
  const loaded = await loadGltf(assetUrl);
  const firstPlayableMs = performance.now() - started;
  const modelSummary = summarizeGltf(loaded.gltf);
  stage.addModel(loaded.gltf);
  const assetBytes = loaded.bytes;

  const samples: FrameSample[] = [];
  const windowStart = performance.now();
  let previous = windowStart;
  await new Promise<void>((resolve) => {
    const tick = (now: number) => {
      const frameMs = now - previous;
      previous = now;
      stage.update(now);
      surface.render(stage.scene, stage.camera);
      samples.push({ frameMs, drawCalls: surface.drawCalls(), triangles: surface.renderer.info.render.triangles });
      if (now - windowStart < durationMs) {
        requestAnimationFrame(tick);
      } else {
        resolve();
      }
    };
    requestAnimationFrame(tick);
  });
  const frames = summarizeFrames(samples, performance.now() - windowStart);
  const tier = tierBudget(flags.tierId);
  const report = {
    renderer: surface.kind,
    tierId: tier.id,
    renderScale: flags.renderScale,
    dpr: flags.dpr,
    canvas: { width: canvas.width, height: canvas.height },
    assetUrl,
    assetBytes,
    assetMiB: Number((assetBytes / 1024 / 1024).toFixed(2)),
    loadMs: Number(loaded.loadMs.toFixed(1)),
    firstPlayableMs: Number(firstPlayableMs.toFixed(1)),
    firstPlayableBudget: checkLoadBudget(firstPlayableMs),
    downloadBudget: checkDownloadBudget(assetBytes, "before-first-combat"),
    model: modelSummary,
    frames: {
      samples: frames.samples,
      p50Ms: Number(frames.p50.toFixed(2)),
      p95Ms: Number(frames.p95.toFixed(2)),
      meanMs: Number(frames.mean.toFixed(2)),
      maxMs: Number(frames.max.toFixed(2)),
      fps: Number(frames.fps.toFixed(1)),
      drawCallsMax: frames.drawCallsMax,
      trianglesMax: frames.trianglesMax,
    },
    frameBudget: checkFrameBudget(frames.p95, tier.id),
    drawCallBudget: checkDrawCallBudget(frames.drawCallsMax, tier.id),
    limits: { dprCap: BUDGETS.dprCap, targetFps: tier.targetFps, minFps: tier.minFps },
    ua: navigator.userAgent,
  };
  write(JSON.stringify(report, null, 2));
  document.documentElement.dataset.spikeReady = "true";
}

void run().catch((error: unknown) => {
  write(`spike failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  document.documentElement.dataset.spikeError = String(error instanceof Error ? error.message : error);
});
