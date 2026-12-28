export interface ContextLossProbeOptions {
  readonly canvas: HTMLCanvasElement;
  /** Monotonic renderer render-frame counter used to prove drawing resumed. */
  readonly getRenderFrame: () => number;
  readonly readContextState?: () => string | null;
  readonly triggerRender?: () => void;
  readonly timeoutMs?: number;
}

export interface ContextLossProbeResult {
  readonly supported: boolean;
  readonly pass: boolean;
  readonly lostEvent: boolean;
  readonly restoredEvent: boolean;
  readonly frameAdvanced: boolean;
  readonly recoveryMs: number | null;
  readonly framesBefore: number;
  readonly framesAfter: number;
  readonly framesAfterRestoreBase: number;
  readonly contextStateBefore: string | null;
  readonly contextStateLost: string | null;
  readonly contextStateRestored: string | null;
  readonly reason: string | null;
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function waitForEvent(canvas: HTMLCanvasElement, name: string, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const listener = () => {
      cleanup();
      resolve(true);
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve(false);
    }, timeoutMs);
    function cleanup(): void {
      clearTimeout(timer);
      canvas.removeEventListener(name, listener, false);
    }
    canvas.addEventListener(name, listener, false);
  });
}

/**
 * Injects WEBGL_lose_context.loseContext()/restoreContext() and verifies the renderer
 * resumes drawing and the shell reports the context state transition. Used by the app
 * diagnostics hook and the spike page; returns a JSON-serialisable result.
 */
export async function probeWebGLContextLoss(options: ContextLossProbeOptions): Promise<ContextLossProbeResult> {
  const timeoutMs = options.timeoutMs ?? 5000;
  const base = {
    lostEvent: false,
    restoredEvent: false,
    frameAdvanced: false,
    recoveryMs: null as number | null,
    framesBefore: 0,
    framesAfter: 0,
    framesAfterRestoreBase: 0,
    contextStateBefore: options.readContextState?.() ?? null,
    contextStateLost: null as string | null,
    contextStateRestored: null as string | null,
  };
  let gl: WebGL2RenderingContext | WebGLRenderingContext | null = null;
  try {
    gl = options.canvas.getContext("webgl2") ?? options.canvas.getContext("webgl");
  } catch {
    gl = null;
  }
  const extension = gl?.getExtension("WEBGL_lose_context") ?? null;
  if (!gl || !extension) {
    return { ...base, supported: false, pass: false, reason: "WEBGL_lose_context unavailable (no WebGL context)" };
  }
  const framesBefore = options.getRenderFrame();
  const lostPromise = waitForEvent(options.canvas, "webglcontextlost", timeoutMs);
  extension.loseContext();
  const lostEvent = await lostPromise;
  await delay(100);
  const contextStateLost = options.readContextState?.() ?? null;
  const restoredPromise = waitForEvent(options.canvas, "webglcontextrestored", timeoutMs);
  const restoreStartedAt = performance.now();
  extension.restoreContext();
  const restoredEvent = await restoredPromise;
  const recoveryMs = restoredEvent ? performance.now() - restoreStartedAt : null;
  // Some renderers reset info.render.frame on context restore, so compare against the
  // counter value observed *after* restore rather than the pre-loss baseline.
  const framesAfterRestoreBase = restoredEvent ? options.getRenderFrame() : 0;
  if (restoredEvent) {
    options.triggerRender?.();
    const deadline = Date.now() + timeoutMs;
    while (options.getRenderFrame() <= framesAfterRestoreBase && Date.now() < deadline) {
      options.triggerRender?.();
      await delay(50);
    }
  }
  await delay(100);
  const framesAfter = options.getRenderFrame();
  const contextStateRestored = options.readContextState?.() ?? null;
  const frameAdvanced = framesAfter > framesAfterRestoreBase;
  const pass = lostEvent && restoredEvent && frameAdvanced;
  const reason = pass ? null : !lostEvent ? "webglcontextlost event not observed" : !restoredEvent ? "webglcontextrestored event not observed" : "renderer did not advance a frame after restore";
  return {
    supported: true,
    pass,
    lostEvent,
    restoredEvent,
    frameAdvanced,
    recoveryMs,
    framesBefore,
    framesAfter,
    framesAfterRestoreBase,
    contextStateBefore: base.contextStateBefore,
    contextStateLost,
    contextStateRestored,
    reason,
  };
}
