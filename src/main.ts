import "./styles/app.css";
import { bootApp, startRenderLoop } from "./app/boot";
import { formatBytes } from "./game/budget/budgets";

const canvas = document.getElementById("stage-canvas") as HTMLCanvasElement | null;
const overlay = document.getElementById("loading-overlay");
const progressBar = document.getElementById("load-progress") as HTMLProgressElement | null;
const fallback = document.getElementById("fallback-panel");
const fallbackReason = document.getElementById("fallback-reason");
const rendererValue = document.getElementById("renderer-value");
const tierValue = document.getElementById("tier-value");

async function main(): Promise<void> {
  if (!canvas) return;
  const result = await bootApp({
    canvas,
    onAssetProgress: (loaded, total) => {
      if (progressBar && total > 0) progressBar.value = Math.min(100, Math.round((loaded / total) * 100));
    },
  });
  if (tierValue) tierValue.textContent = result.quality.tierId;
  if (rendererValue) rendererValue.textContent = result.renderer;
  if (result.renderer === "fallback" || !result.surface || !result.stage) {
    fallback?.removeAttribute("hidden");
    if (fallbackReason && result.fallbackReason) fallbackReason.textContent = result.fallbackReason;
    overlay?.setAttribute("hidden", "");
    return;
  }
  overlay?.setAttribute("hidden", "");
  (window as unknown as { __towerrpgBoot?: unknown }).__towerrpgBoot = {
    renderer: result.renderer,
    tierId: result.quality.tierId,
    renderScale: result.quality.renderScale,
    firstPlayableMs: Math.round(result.firstPlayableMs),
    assetBytes: result.assetBytes,
    modelSummary: result.modelSummary,
  };
  let frames = 0;
  startRenderLoop(result, () => {
    frames += 1;
    if (frames === 1) document.documentElement.dataset.ready = "true";
  });
  const summary = `first-playable ${Math.round(result.firstPlayableMs)} ms, assets ${formatBytes(result.assetBytes)}`;
  document.documentElement.dataset.bootSummary = summary;
}

void main();
