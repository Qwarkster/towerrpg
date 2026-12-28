import { BUDGETS, type TierId } from "../game/budget/budgets";
import { loadGltf, summarizeGltf, disposeScene } from "../game/gltf/load-gltf";
import { createStage } from "../game/render/scene";
import { createRenderSurface, hasWebGL2Support, type RenderSurface } from "../game/render/renderer";
import { readQualityFlags, type QualityFlags } from "../game/render/quality";
import { STAGE_ASSETS, type StageAsset } from "./assets";
import * as THREE from "three";

export interface BootResult {
  readonly quality: QualityFlags;
  readonly renderer: "webgl2" | "webgpu" | "fallback";
  readonly assetsLoaded: string[];
  readonly assetBytes: number;
  readonly firstPlayableMs: number;
  readonly modelSummary: ReturnType<typeof summarizeGltf> | null;
  readonly surface: RenderSurface | null;
  readonly stage: ReturnType<typeof createStage> | null;
  readonly fallbackReason: string | null;
}

export interface BootOptions {
  readonly canvas: HTMLCanvasElement;
  readonly search?: string;
  readonly assets?: readonly StageAsset[];
  readonly dpr?: number;
  readonly onAssetProgress?: (loaded: number, total: number, asset: string) => void;
}

export async function bootApp(options: BootOptions): Promise<BootResult> {
  const started = performance.now();
  const quality = readQualityFlags(options.search ?? window.location.search, options.dpr ?? window.devicePixelRatio ?? 1);
  const assets = options.assets ?? STAGE_ASSETS;
  if (!hasWebGL2Support()) {
    return { quality, renderer: "fallback", assetsLoaded: [], assetBytes: 0, firstPlayableMs: performance.now() - started, modelSummary: null, surface: null, stage: null, fallbackReason: "WebGL2 is unavailable in this browser" };
  }
  const surface = await createRenderSurface(options.canvas, quality, window.innerWidth, window.innerHeight);
  const stage = createStage(new THREE.Scene());
  const loaded: string[] = [];
  let assetBytes = 0;
  let modelSummary: ReturnType<typeof summarizeGltf> | null = null;
  for (const asset of assets) {
    const result = await loadGltf(asset.url, { onProgress: (loadedBytes, total) => options.onAssetProgress?.(loadedBytes, total, asset.url) });
    assetBytes += result.bytes;
    loaded.push(asset.url);
    if (asset.role === "hero" && !modelSummary) {
      modelSummary = summarizeGltf(result.gltf);
      stage.addModel(result.gltf);
    } else {
      disposeScene(result.gltf.scene);
    }
  }
  surface.resize(window.innerWidth, window.innerHeight);
  const firstPlayableMs = performance.now() - started;
  return { quality, renderer: surface.kind, assetsLoaded: loaded, assetBytes, firstPlayableMs, modelSummary, surface, stage, fallbackReason: null };
}

export function startRenderLoop(result: BootResult, onFrame: (frameMs: number, drawCalls: number, triangles: number) => void): () => void {
  const surface = result.surface;
  const stage = result.stage;
  if (!surface || !stage) return () => {};
  let previous = performance.now();
  let raf = 0;
  const tick = (now: number) => {
    const elapsed = now - previous;
    previous = now;
    stage.update(now);
    surface.render(stage.scene, stage.camera);
    onFrame(elapsed, surface.drawCalls(), surface.renderer.info.render.triangles);
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(raf);
}

export function qualityLabel(tierId: TierId): string {
  return `${tierId} / ${BUDGETS.defaultRenderer}`;
}
