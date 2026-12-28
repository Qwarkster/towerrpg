import { BUDGETS, checkDownloadBudget, checkDrawCallBudget, checkFrameBudget, checkLoadBudget, tierBudget } from "../game/budget/budgets";
import { loadGltf, summarizeGltf } from "../game/gltf/load-gltf";
import { createRenderSurface } from "../game/render/renderer";
import { readQualityFlags } from "../game/render/quality";
import { probeWebGLContextLoss } from "../game/render/context-loss-probe";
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
  const assetUrl = params.get("asset") ?? "/assets/hero_fighter.lod0.meshopt.glb";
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
  const readRenderFrame = (): number => {
    const info = surface.renderer.info as { render?: { frame?: number } };
    return typeof info.render?.frame === "number" ? info.render.frame : 0;
  };
  (window as unknown as { __spikeDiagnostics?: unknown }).__spikeDiagnostics = {
    runContextLossTest: () =>
      probeWebGLContextLoss({
        canvas,
        getRenderFrame: readRenderFrame,
        triggerRender: () => surface.render(stage.scene, stage.camera),
        timeoutMs: 5000,
      }),
  };

  const samples: FrameSample[] = [];
  const windowStart = performance.now();
  let previous = windowStart;
  const firstFrameMark: { at: number | null } = { at: null };
  await new Promise<void>((resolve) => {
    const tick = (now: number) => {
      if (firstFrameMark.at === null) firstFrameMark.at = performance.now();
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
    firstPlayableAtMs: (() => { const at = firstFrameMark.at; return at === null ? null : Number(at.toFixed(1)); })(),
    assetLoad: { startedAt: Number(loaded.startedAt.toFixed(1)), endedAt: Number(loaded.endedAt.toFixed(1)), loadMs: Number(loaded.loadMs.toFixed(1)) },
    firstPlayableBudget: checkLoadBudget(firstPlayableMs),
    downloadBudget: checkDownloadBudget(assetBytes, "before-first-combat"),
    model: modelSummary,
    rendererInfo: {
      render: {
        calls: surface.renderer.info.render.calls ?? 0,
        triangles: surface.renderer.info.render.triangles ?? 0,
        points: surface.renderer.info.render.points ?? 0,
        lines: surface.renderer.info.render.lines ?? 0,
        frame: readRenderFrame(),
      },
      memory: {
        geometries: surface.renderer.info.memory.geometries ?? 0,
        textures: surface.renderer.info.memory.textures ?? 0,
      },
    },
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
