import { BUDGETS, clampDpr, parseQualityParam, type TierId } from "../budget/budgets";

export type RendererKind = "webgl2" | "webgpu";

export interface QualityFlags {
  readonly tierId: TierId;
  readonly renderScale: number;
  readonly dpr: number;
  readonly renderer: RendererKind;
  readonly forceWebGL: boolean;
  readonly webgpuEnabled: boolean;
}

export function readQualityFlags(search = "", devicePixelRatio = 1): QualityFlags {
  const params = new URLSearchParams(search);
  const parsed = parseQualityParam(params.get("quality"), { forceWebGL: params.get("forceWebGL") });
  const dpr = clampDpr(devicePixelRatio);
  const webgpuRequested = params.get("webgpu") === "1" || params.get("renderer") === "webgpu";
  const renderer: RendererKind = parsed.tierId === "high" && webgpuRequested && !parsed.forceWebGL ? "webgpu" : BUDGETS.defaultRenderer;
  const tier = BUDGETS.tiers.find((candidate) => candidate.id === parsed.tierId) ?? BUDGETS.tiers[1];
  const minimumScale = tier.renderScale[0];
  const requestedScale = Number.parseFloat(params.get("renderScale") ?? "");
  const renderScale = Number.isFinite(requestedScale) ? Math.min(tier.renderScale[1], Math.max(minimumScale, requestedScale)) : tier.renderScale[0];
  return { tierId: parsed.tierId, renderScale, dpr, renderer, forceWebGL: parsed.forceWebGL, webgpuEnabled: webgpuRequested };
}

export function applyPixelBudget(cssWidth: number, cssHeight: number, dpr: number, renderScale: number): { readonly width: number; readonly height: number; readonly pixelRatio: number } {
  const pixelRatio = clampDpr(dpr) * renderScale;
  return {
    width: Math.max(1, Math.round(cssWidth * pixelRatio)),
    height: Math.max(1, Math.round(cssHeight * pixelRatio)),
    pixelRatio,
  };
}
