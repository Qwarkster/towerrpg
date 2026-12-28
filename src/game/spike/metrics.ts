export interface FrameSample {
  readonly frameMs: number;
  readonly drawCalls: number;
  readonly triangles: number;
}

export interface FrameSummary {
  readonly samples: number;
  readonly p50: number;
  readonly p95: number;
  readonly mean: number;
  readonly max: number;
  readonly drawCallsMax: number;
  readonly trianglesMax: number;
  readonly fps: number;
}

export function percentile(values: readonly number[], fraction: number): number {
  if (values.length === 0) throw new Error("cannot compute a percentile of an empty sample");
  if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1) throw new Error("fraction must be between 0 and 1");
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil(fraction * sorted.length) - 1));
  return sorted[rank];
}

export function summarizeFrames(samples: readonly FrameSample[], windowMs: number): FrameSummary {
  if (samples.length === 0) throw new Error("no frame samples collected");
  const frameMs = samples.map((sample) => sample.frameMs);
  const total = frameMs.reduce((sum, value) => sum + value, 0);
  return {
    samples: samples.length,
    p50: percentile(frameMs, 0.5),
    p95: percentile(frameMs, 0.95),
    mean: total / frameMs.length,
    max: Math.max(...frameMs),
    drawCallsMax: Math.max(...samples.map((sample) => sample.drawCalls)),
    trianglesMax: Math.max(...samples.map((sample) => sample.triangles)),
    fps: samples.length / (windowMs / 1000),
  };
}

export function assetTransferReport(items: readonly { readonly path: string; readonly bytes: number }[], budgetBytes: number): { readonly totalBytes: number; readonly withinBudget: boolean; readonly remainingBytes: number; readonly largest: { readonly path: string; readonly bytes: number } | null } {
  const totalBytes = items.reduce((sum, item) => sum + item.bytes, 0);
  const largest = items.length > 0 ? [...items].sort((a, b) => b.bytes - a.bytes)[0] : null;
  return { totalBytes, withinBudget: totalBytes <= budgetBytes, remainingBytes: budgetBytes - totalBytes, largest };
}

export interface GlbStats {
  readonly bytes: number;
  readonly primitives: number;
  readonly triangles: number;
  readonly vertices: number;
  readonly textures: number;
  readonly materials: number;
  readonly animations: number;
}

export function glbDownloadVerdict(bytes: number, budgetBytes: number): { readonly bytes: number; readonly gzipPadBytes: number; readonly withinBudget: boolean } {
  return { bytes, gzipPadBytes: budgetBytes - bytes, withinBudget: bytes <= budgetBytes };
}
