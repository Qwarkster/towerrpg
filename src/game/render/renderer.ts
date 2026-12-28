import * as THREE from "three";
import { WebGLRenderer } from "three";
import { WebGPURenderer } from "three/webgpu";
import { applyPixelBudget, type QualityFlags } from "./quality";

export interface RenderSurface {
  readonly renderer: THREE.WebGLRenderer | WebGPURenderer;
  readonly kind: "webgl2" | "webgpu";
  readonly canvas: HTMLCanvasElement;
  readonly resize: (cssWidth: number, cssHeight: number) => void;
  readonly render: (scene: THREE.Scene, camera: THREE.Camera) => void;
  readonly drawCalls: () => number;
  readonly dispose: () => void;
}

export async function createRenderSurface(canvas: HTMLCanvasElement, flags: QualityFlags, cssWidth: number, cssHeight: number): Promise<RenderSurface> {
  const size = applyPixelBudget(cssWidth, cssHeight, flags.dpr, flags.renderScale);
  if (flags.renderer === "webgpu") {
    const renderer = new WebGPURenderer({ canvas, antialias: true, alpha: false, forceWebGL: false });
    await renderer.init();
    renderer.setPixelRatio(size.pixelRatio);
    renderer.setSize(cssWidth, cssHeight, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    return {
      renderer,
      kind: "webgpu",
      canvas,
      resize: (width, height) => {
        const next = applyPixelBudget(width, height, flags.dpr, flags.renderScale);
        renderer.setPixelRatio(next.pixelRatio);
        renderer.setSize(width, height, false);
      },
      render: (scene, camera) => renderer.render(scene, camera),
      drawCalls: () => {
        const info = renderer.info;
        return (info.render.drawCalls ?? 0) + (info.render.triangles >= 0 ? 0 : 0);
      },
      dispose: () => renderer.dispose(),
    };
  }
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "high-performance", failIfMajorPerformanceCaveat: false });
  renderer.setPixelRatio(size.pixelRatio);
  renderer.setSize(cssWidth, cssHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  return {
    renderer,
    kind: "webgl2",
    canvas,
    resize: (width, height) => {
      const next = applyPixelBudget(width, height, flags.dpr, flags.renderScale);
      renderer.setPixelRatio(next.pixelRatio);
      renderer.setSize(width, height, false);
    },
    render: (scene, camera) => {
      renderer.info.reset();
      renderer.render(scene, camera);
    },
    drawCalls: () => renderer.info.render.calls,
    dispose: () => renderer.dispose(),
  };
}

export function hasWebGL2Support(): boolean {
  const probe = document.createElement("canvas");
  return probe.getContext("webgl2") !== null;
}
