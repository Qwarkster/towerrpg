export type TierId = "high" | "mid" | "low";

export interface TierBudget {
  readonly id: TierId;
  readonly label: string;
  readonly minFps: number;
  readonly targetFps: number;
  readonly renderScale: readonly [number, number];
  readonly shadows: boolean;
  readonly reducedEffects: boolean;
}

export interface BudgetConstants {
  readonly dprCap: number;
  readonly drawCalls: { readonly mobileVendorMin: number; readonly mobileVendorMax: number; readonly workingTargetMin: number; readonly workingTargetMax: number; readonly lowTierTarget: number };
  readonly textures: { readonly characterPropMax: number; readonly atlasMax: number };
  readonly download: { readonly firstPlayableMinBytes: number; readonly firstPlayableMaxBytes: number; readonly beforeFirstCombatMaxBytes: number };
  readonly load: { readonly firstPlayableMaxMs: number; readonly referenceNetwork: string; readonly referenceDevice: string };
  readonly tiers: readonly TierBudget[];
  readonly defaultRenderer: "webgl2";
}

const KIB = 1024;
const MIB = 1024 * KIB;

export const BUDGETS: BudgetConstants = Object.freeze({
  dprCap: 2,
  drawCalls: Object.freeze({ mobileVendorMin: 100, mobileVendorMax: 200, workingTargetMin: 150, workingTargetMax: 200, lowTierTarget: 100 }),
  textures: Object.freeze({ characterPropMax: 2048, atlasMax: 4096 }),
  download: Object.freeze({
    firstPlayableMinBytes: 3 * MIB,
    firstPlayableMaxBytes: 5 * MIB,
    beforeFirstCombatMaxBytes: 20 * MIB,
  }),
  load: Object.freeze({ firstPlayableMaxMs: 5000, referenceNetwork: "4G mid-range Android", referenceDevice: "2022-2023 mid-range Android" }),
  tiers: Object.freeze([
    Object.freeze({ id: "high", label: "High", minFps: 60, targetFps: 60, renderScale: Object.freeze([0.75, 1.0] as const), shadows: true, reducedEffects: false }),
    Object.freeze({ id: "mid", label: "Mid", minFps: 30, targetFps: 60, renderScale: Object.freeze([0.5, 0.85] as const), shadows: true, reducedEffects: false }),
    Object.freeze({ id: "low", label: "Low", minFps: 30, targetFps: 30, renderScale: Object.freeze([0.5, 0.75] as const), shadows: false, reducedEffects: true }),
  ]),
  defaultRenderer: "webgl2",
});

export const HARD_LIMITS = Object.freeze({
  renderScaleMin: 0.5,
  renderScaleMax: 1.0,
  dprMin: 1,
  dprMax: 2,
  fpsMin: 30,
  fpsMax: 60,
  drawCallsAbsoluteMax: 200,
  textureAbsoluteMax: 4096,
  firstPlayableMaxBytes: 5 * MIB,
  beforeFirstCombatMaxBytes: 20 * MIB,
  firstPlayableMaxMs: 5000,
});

export function tierBudget(id: string): TierBudget {
  const tier = BUDGETS.tiers.find((candidate) => candidate.id === id);
  if (!tier) throw new Error(`unknown tier: ${id}`);
  return tier;
}

export function clampRenderScale(scale: number): number {
  if (!Number.isFinite(scale)) throw new Error("render scale must be a finite number");
  return Math.min(HARD_LIMITS.renderScaleMax, Math.max(HARD_LIMITS.renderScaleMin, scale));
}

export function clampDpr(dpr: number): number {
  if (!Number.isFinite(dpr) || dpr <= 0) throw new Error("device pixel ratio must be a positive number");
  return Math.min(BUDGETS.dprCap, Math.max(1, dpr));
}

export function targetFrameTimeMs(tierId: string): number {
  return 1000 / tierBudget(tierId).targetFps;
}

export interface BudgetCheck {
  readonly ok: boolean;
  readonly violations: string[];
}

export function checkDownloadBudget(bytes: number, phase: "first-playable" | "before-first-combat"): BudgetCheck {
  if (!Number.isFinite(bytes) || bytes < 0) throw new Error("download size must be a non-negative byte count");
  const violations: string[] = [];
  if (phase === "first-playable") {
    if (bytes > BUDGETS.download.firstPlayableMaxBytes) violations.push(`first-playable ${formatBytes(bytes)} exceeds ${formatBytes(BUDGETS.download.firstPlayableMaxBytes)} gzip cap`);
  } else if (bytes > BUDGETS.download.beforeFirstCombatMaxBytes) {
    violations.push(`before-first-combat ${formatBytes(bytes)} exceeds ${formatBytes(BUDGETS.download.beforeFirstCombatMaxBytes)} gzip cap`);
  }
  return { ok: violations.length === 0, violations };
}

export function checkFrameBudget(frameMs: number, tierId: string): BudgetCheck {
  if (!Number.isFinite(frameMs) || frameMs <= 0) throw new Error("frame time must be a positive number");
  const tier = tierBudget(tierId);
  const frameCapMs = 1000 / tier.minFps;
  return frameMs <= frameCapMs
    ? { ok: true, violations: [] }
    : { ok: false, violations: [`frame ${frameMs.toFixed(2)} ms exceeds ${tier.label} tier cap ${frameCapMs.toFixed(2)} ms (${tier.minFps} fps)`] };
}

export function checkDrawCallBudget(drawCalls: number, tierId: string): BudgetCheck {
  if (!Number.isFinite(drawCalls) || drawCalls < 0) throw new Error("draw calls must be a non-negative count");
  const tier = tierBudget(tierId);
  const cap = tier.id === "low" ? BUDGETS.drawCalls.lowTierTarget : BUDGETS.drawCalls.workingTargetMax;
  return drawCalls <= cap
    ? { ok: true, violations: [] }
    : { ok: false, violations: [`${drawCalls} draw calls exceed ${tier.label} tier cap ${cap}`] };
}

export function checkTextureSize(width: number, height: number, kind: "character-prop" | "atlas"): BudgetCheck {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) throw new Error("texture dimensions must be positive integers");
  const cap = kind === "atlas" ? BUDGETS.textures.atlasMax : BUDGETS.textures.characterPropMax;
  const longest = Math.max(width, height);
  return longest <= cap
    ? { ok: true, violations: [] }
    : { ok: false, violations: [`${width}x${height} ${kind} texture exceeds ${cap}px cap (longest side ${longest})`] };
}

export function checkLoadBudget(ms: number): BudgetCheck {
  if (!Number.isFinite(ms) || ms < 0) throw new Error("load time must be a non-negative number of milliseconds");
  return ms <= BUDGETS.load.firstPlayableMaxMs
    ? { ok: true, violations: [] }
    : { ok: false, violations: [`first playable ${ms.toFixed(0)} ms exceeds ${BUDGETS.load.firstPlayableMaxMs} ms (${BUDGETS.load.referenceNetwork})`] };
}

export function adaptiveRenderScale(sample: { readonly frameMs: number; readonly tierId: string; readonly renderScale: number }): number {
  const tier = tierBudget(sample.tierId);
  const [minScale, maxScale] = tier.renderScale;
  const slow = 1000 / tier.minFps;
  if (sample.frameMs > slow * 1.1) return clampRenderScale(Math.max(minScale, sample.renderScale - 0.05));
  if (sample.frameMs < (1000 / tier.targetFps) * 0.9) return clampRenderScale(Math.min(maxScale, sample.renderScale + 0.05));
  return clampRenderScale(sample.renderScale);
}

export function formatBytes(bytes: number): string {
  if (bytes >= MIB) return `${(bytes / MIB).toFixed(2)} MiB`;
  if (bytes >= KIB) return `${(bytes / KIB).toFixed(1)} KiB`;
  return `${bytes} B`;
}

export function parseQualityParam(value: string | null | undefined, params?: { readonly forceWebGL?: boolean | string | null }): { readonly tierId: TierId; readonly forceWebGL: boolean } {
  const normalized = (value ?? "").trim().toLowerCase();
  const tierId: TierId = normalized === "high" || normalized === "low" ? normalized : normalized === "ultra" ? "high" : "mid";
  const forceWebGL = typeof params?.forceWebGL === "boolean" ? params.forceWebGL : params?.forceWebGL === "1" || params?.forceWebGL === "true";
  return { tierId, forceWebGL };
}
