import { BUDGETS, type TierId } from "../game/budget/budgets";
import { loadGltf, summarizeGltf, disposeScene } from "../game/gltf/load-gltf";
import { createStage } from "../game/render/scene";
import { createRenderSurface, hasWebGL2Support, type RenderSurface } from "../game/render/renderer";
import { readQualityFlags, type QualityFlags } from "../game/render/quality";
import { STAGE_ASSETS, type StageAsset } from "./assets";
import { stagePose, type StagePose } from "./stage-pose";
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
  readonly pose: StagePose;
  readonly fallbackReason: string | null;
  readonly contextLostHandlers: ContextLossHandlers | null;
}

export interface ContextLossHandlers {
  readonly dispose: () => void;
}

export interface ContextLossInjection {
  readonly supported: boolean;
  readonly lose: () => boolean;
  readonly restore: () => boolean;
}

/**
 * QA hook for runtime context-loss coverage: drives the WEBGL_lose_context extension on
 * the canvas' live WebGL2 context (proposal table 6 / Phase 2 condition 4). Returns null
 * when the browser/context does not expose the extension.
 */
export function injectContextLoss(canvas: HTMLCanvasElement): ContextLossInjection | null {
  const context = canvas.getContext("webgl2") as WebGL2RenderingContext | null;
  const extension = context?.getExtension("WEBGL_lose_context") ?? null;
  if (!context || !extension) return null;
  return {
    supported: true,
    lose: () => {
      extension.loseContext();
      return true;
    },
    restore: () => {
      extension.restoreContext();
      return true;
    },
  };
}

export interface BootOptions {
  readonly canvas: HTMLCanvasElement;
  readonly search?: string;
  readonly assets?: readonly StageAsset[];
  readonly dpr?: number;
  readonly onAssetProgress?: (loaded: number, total: number, asset: string) => void;
  readonly onContextChange?: (state: "ok" | "lost") => void;
  readonly reducedMotion?: () => boolean;
}

/**
 * Listens to webglcontextlost/restored on the canvas and reports through the callback
 * (plan §5.2 obligation 4: surface as scene:context events). The shell never paints
 * directly; the HUD shows the non-blocking status banner.
 */
export function watchContextLoss(canvas: HTMLCanvasElement, onChange: (state: "ok" | "lost") => void): ContextLossHandlers {
  const handleLost = (event: Event) => {
    event.preventDefault();
    onChange("lost");
  };
  const handleRestored = () => onChange("ok");
  canvas.addEventListener("webglcontextlost", handleLost, false);
  canvas.addEventListener("webglcontextrestored", handleRestored, false);
  return {
    dispose: () => {
      canvas.removeEventListener("webglcontextlost", handleLost, false);
      canvas.removeEventListener("webglcontextrestored", handleRestored, false);
    },
  };
}

export async function bootApp(options: BootOptions): Promise<BootResult> {
  const started = performance.now();
  const pose = stagePose();
  const quality = readQualityFlags(options.search ?? window.location.search, options.dpr ?? window.devicePixelRatio ?? 1);
  const assets = options.assets ?? STAGE_ASSETS;
  if (!hasWebGL2Support()) {
    return { quality, renderer: "fallback", assetsLoaded: [], assetBytes: 0, firstPlayableMs: performance.now() - started, modelSummary: null, surface: null, stage: null, pose, fallbackReason: "WebGL2 is unavailable in this browser", contextLostHandlers: null };
  }
  const surface = await createRenderSurface(options.canvas, quality, options.canvas.clientWidth || window.innerWidth, options.canvas.clientHeight || window.innerHeight);
  const contextLostHandlers = options.onContextChange ? watchContextLoss(options.canvas, options.onContextChange) : null;
  const stage = createStage(new THREE.Scene());
  stage.applyPose(pose);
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
  return { quality, renderer: surface.kind, assetsLoaded: loaded, assetBytes, firstPlayableMs, modelSummary, surface, stage, pose, fallbackReason: null, contextLostHandlers };
}

export function startRenderLoop(
  result: BootResult,
  onFrame: (frameMs: number, drawCalls: number, triangles: number) => void,
  shouldAnimate: () => boolean = () => true,
  reducedMotion: () => boolean = () => false,
  gameNow: () => number = () => 0,
): () => void {
  const surface = result.surface;
  const stage = result.stage;
  if (!surface || !stage) return () => {};
  let previous = performance.now();
  let elapsedMs = stage.lastElapsedMs();
  let raf = 0;
  const tick = (now: number) => {
    const delta = Math.max(0, now - previous);
    previous = now;
    // Reduced motion, pause flags and lost context stop the animation clock (obligations 3/5).
    const animate = shouldAnimate() && !reducedMotion();
    // Advance by delta (not absolute rAF time) so pause/reduced-motion resume without a jump.
    if (animate) elapsedMs += delta;
    // The shell game clock (HudBridge.now) keeps cue timers honest while reduced motion
    // freezes only the visual animation clock.
    stage.update(elapsedMs, gameNow());
    surface.render(stage.scene, stage.camera);
    onFrame(delta, surface.drawCalls(), surface.renderer.info.render.triangles);
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(raf);
}

export function qualityLabel(tierId: TierId): string {
  return `${tierId} / ${BUDGETS.defaultRenderer}`;
}
