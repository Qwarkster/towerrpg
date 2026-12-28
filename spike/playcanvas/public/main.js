import * as pc from "/vendor/playcanvas.min.mjs";

const tModuleEvaluated = performance.now();
const htmlStart = window.__SPIKE_HTML_START__?.at ?? 0;
const params = new URLSearchParams(location.search);
const assetKey = params.get("asset") || "meshopt";
const framesToMeasure = Math.min(600, Math.max(5, Number.parseInt(params.get("frames") || "10", 10) || 10));
const warmupFrames = 10;
const warmupMs = 3000;
const hud = document.getElementById("hud");

const ASSETS = {
  meshopt: { url: "/assets/hero_fighter_textured.meshopt.glb", usesMeshoptDecoder: true },
  original: { url: "/assets/hero_fighter_textured.glb", usesMeshoptDecoder: false },
};
const assetSpec = ASSETS[assetKey];
const timeline = {
  navigationToHtmlScriptMs: round(htmlStart),
  navigationToModuleEvaluatedMs: round(tModuleEvaluated),
};
let app = null;
let resultSent = false;

function round(value, digits = 3) {
  return typeof value === "number" && Number.isFinite(value) ? Number(value.toFixed(digits)) : null;
}

function summarize(values) {
  const sorted = values.filter((v) => typeof v === "number" && Number.isFinite(v)).slice().sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const n = sorted.length;
  const sum = sorted.reduce((a, b) => a + b, 0);
  const q = (p) => sorted[Math.min(n - 1, Math.max(0, Math.ceil(p * n) - 1))];
  const mean = sum / n;
  const median = n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  return {
    samples: n,
    meanMs: round(mean),
    medianMs: round(median),
    p95Ms: round(q(0.95)),
    p99Ms: round(q(0.99)),
    minMs: round(sorted[0]),
    maxMs: round(sorted[n - 1]),
    fpsFromMean: round(1000 / mean, 2),
  };
}

function snapshotStats() {
  const s = app.stats;
  return {
    drawCallCount: s.drawCallCount,
    drawCalls: {
      total: s.drawCalls.total,
      forward: s.drawCalls.forward,
      depth: s.drawCalls.depth,
      shadow: s.drawCalls.shadow,
      immediate: s.drawCalls.immediate,
      misc: s.drawCalls.misc,
      skinned: s.drawCalls.skinned,
      instanced: s.drawCalls.instanced,
    },
    frame: {
      fps: round(s.frame.fps, 2),
      ms: round(s.frame.ms),
      renderTime: round(s.frame.renderTime),
      updateTime: round(s.frame.updateTime),
      cullTime: round(s.frame.cullTime),
      sortTime: round(s.frame.sortTime),
      primitives: s.frame.primitives,
      materials: s.frame.materials,
      shaders: s.frame.shaders,
      cameras: s.frame.cameras,
      shadowMapUpdates: s.frame.shadowMapUpdates,
    },
    vram: {
      totalUsed: s.vram.totalUsed,
      geom: s.vram.geom,
      buffers: s.vram.buffers,
      tex: s.vram.tex,
      texAsset: s.vram.texAsset,
    },
  };
}

function fail(reason) {
  if (resultSent) return;
  resultSent = true;
  const message = reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason);
  window.__SPIKE_RESULT__ = { error: message, asset: assetKey, timeline };
  hud.textContent = `TowerRPG PlayCanvas spike: ERROR\n${message}`;
  console.error("SPIKE_ERROR", message);
}

function frameCamera(cameraEntity, entity) {
  const bounds = new pc.BoundingBox();
  let hasBounds = false;
  for (const render of entity.findComponents("render")) {
    for (const meshInstance of render.meshInstances) {
      const aabb = meshInstance.aabb;
      if (!aabb) continue;
      if (!hasBounds) {
        bounds.copy(aabb);
        hasBounds = true;
      } else {
        bounds.add(aabb);
      }
    }
  }
  if (!hasBounds || !Number.isFinite(bounds.halfExtents.x) || !Number.isFinite(bounds.halfExtents.y) || !Number.isFinite(bounds.halfExtents.z)) {
    bounds.setMinMax(new pc.Vec3(-1, 0, -1), new pc.Vec3(1, 2.2, 1));
  }
  const center = bounds.center.clone();
  const radius = Math.max(0.25, bounds.halfExtents.length());
  const fov = 42;
  const fitDistance = (radius / Math.sin((fov * Math.PI) / 360)) * 1.15;
  const direction = new pc.Vec3(0.55, 0.22, 1).normalize();
  cameraEntity.camera.fov = fov;
  cameraEntity.camera.nearClip = Math.max(0.01, radius / 500);
  cameraEntity.camera.farClip = Math.max(50, radius * 25);
  cameraEntity.setPosition(center.x + direction.x * fitDistance, center.y + direction.y * fitDistance, center.z + direction.z * fitDistance);
  cameraEntity.lookAt(center.x, center.y, center.z);
  return {
    min: [round(bounds.getMin().x), round(bounds.getMin().y), round(bounds.getMin().z)],
    max: [round(bounds.getMax().x), round(bounds.getMax().y), round(bounds.getMax().z)],
    center: [round(center.x), round(center.y), round(center.z)],
    radius: round(radius),
    cameraPosition: [round(cameraEntity.getPosition().x), round(cameraEntity.getPosition().y), round(cameraEntity.getPosition().z)],
    cameraDistance: round(fitDistance),
  };
}

function collectWebGLInfo() {
  const device = app.graphicsDevice;
  const gl = device.gl;
  let renderer = null;
  let vendor = null;
  try {
    const dbg = gl.getExtension("WEBGL_debug_renderer_info");
    renderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    vendor = dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR);
  } catch {}
  const canvas = device.canvas;
  const rect = canvas.getBoundingClientRect();
  return {
    context: device.isWebGL2 ? "webgl2" : device.isWebGPU ? "webgpu" : "webgl1",
    version: gl.getParameter(gl.VERSION),
    shadingLanguageVersion: gl.getParameter(gl.SHADING_LANGUAGE_VERSION),
    renderer,
    vendor,
    maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
    maxRenderbufferSize: gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
    canvasBackingPixels: { width: canvas.width, height: canvas.height },
    canvasCssPixels: { width: round(rect.width), height: round(rect.height) },
    window: { innerWidth: window.innerWidth, innerHeight: window.innerHeight, devicePixelRatio: window.devicePixelRatio },
    maxPixelRatio: device.maxPixelRatio,
  };
}

function collectResourceTiming() {
  return performance.getEntriesByType("resource").map((e) => ({
    path: (() => {
      try {
        return new URL(e.name).pathname;
      } catch {
        return e.name;
      }
    })(),
    initiatorType: e.initiatorType,
    startTimeMs: round(e.startTime),
    responseStartMs: round(e.responseStart),
    responseEndMs: round(e.responseEnd),
    durationMs: round(e.duration),
    transferSizeBytes: e.transferSize,
    encodedBodySizeBytes: e.encodedBodySize,
    decodedBodySizeBytes: e.decodedBodySize,
  }));
}

async function main() {
  if (!assetSpec) throw new Error(`Unknown asset query parameter: ${assetKey}`);
  if (assetSpec.usesMeshoptDecoder) {
    pc.meshoptInitialize({ url: "/vendor/meshopt_decoder.mjs" });
    timeline.meshoptDecoderConfigured = true;
  }

  const canvas = document.getElementById("stage");
  const tAppStart = performance.now();
  app = new pc.Application(canvas, {
    graphicsDeviceOptions: { antialias: true, alpha: false, powerPreference: "high-performance" },
    devtools: false,
  });
  app.graphicsDevice.maxPixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  app.setCanvasFillMode(pc.FILLMODE_FILL_WINDOW);
  app.setCanvasResolution(pc.RESOLUTION_AUTO);

  const cameraEntity = new pc.Entity("camera");
  cameraEntity.addComponent("camera", {
    clearColor: new pc.Color(0.04, 0.05, 0.09, 1),
    fov: 42,
    nearClip: 0.05,
    farClip: 100,
  });
  cameraEntity.setPosition(0, 1.5, 5);
  cameraEntity.lookAt(0, 1, 0);
  app.root.addChild(cameraEntity);

  const keyLight = new pc.Entity("key-light");
  keyLight.addComponent("light", {
    type: "directional",
    color: new pc.Color(1.0, 0.93, 0.82),
    intensity: 2.2,
    castShadows: false,
  });
  keyLight.setEulerAngles(50, 30, 0);
  app.root.addChild(keyLight);

  const fillLight = new pc.Entity("fill-light");
  fillLight.addComponent("light", {
    type: "directional",
    color: new pc.Color(0.45, 0.62, 1.0),
    intensity: 0.8,
    castShadows: false,
  });
  fillLight.setEulerAngles(-25, 150, 0);
  app.root.addChild(fillLight);
  app.scene.ambientLight = new pc.Color(0.22, 0.25, 0.34);

  app.start();
  timeline.appStartedAtMs = round(performance.now());
  timeline.appInitMs = round(timeline.appStartedAtMs - tAppStart);

  let lastFrameEnd = null;
  let modelAdded = false;
  let tFirstHeroFrame = null;
  let warmupCount = 0;
  let finished = false;
  let tAssetLoaded = null;
  let tAssetRequest = null;
  let firstFrameStats = null;
  const frameIntervals = [];
  const frameRenderTimes = [];
  const frameBuildTimes = [];
  const framePrimitives = [];

  app.on("frameend", () => {
    const now = performance.now();
    const interval = lastFrameEnd === null ? null : now - lastFrameEnd;
    lastFrameEnd = now;
    if (!modelAdded || finished) return;
    if (tFirstHeroFrame === null) {
      tFirstHeroFrame = now;
      timeline.firstHeroFrameAtMs = round(now);
      timeline.firstFrameAfterAssetLoadedMs = round(now - tAssetLoaded);
      hud.textContent = "TowerRPG PlayCanvas spike: hero rendered; warming up…";
      return;
    }
    if (!firstFrameStats) firstFrameStats = snapshotStats();
    if (warmupCount < warmupFrames || now - tFirstHeroFrame < warmupMs) {
      warmupCount++;
      return;
    }
    if (interval !== null) frameIntervals.push(interval);
    frameRenderTimes.push(app.stats.frame.renderTime);
    frameBuildTimes.push(app.stats.frame.ms);
    framePrimitives.push(app.stats.frame.primitives);
    if (frameIntervals.length >= framesToMeasure) finish();
  });


  function finish() {
    finished = true;
    const assetEntry = performance.getEntriesByType("resource").find((e) => {
      try {
        return new URL(e.name).pathname === assetSpec.url;
      } catch {
        return false;
      }
    });
    const assetTiming = {
      requestStartAtMs: round(tAssetRequest),
      loadedAtMs: round(tAssetLoaded),
      requestToLoadedMs: round(tAssetLoaded - tAssetRequest),
      resourceStartMs: assetEntry ? round(assetEntry.startTime) : null,
      responseStartMs: assetEntry ? round(assetEntry.responseStart) : null,
      responseEndMs: assetEntry ? round(assetEntry.responseEnd) : null,
      downloadMs: assetEntry ? round(assetEntry.responseEnd - assetEntry.startTime) : null,
      firstByteMs: assetEntry ? round(assetEntry.responseStart - assetEntry.startTime) : null,
      parseInstantiateUploadMs: assetEntry ? round(tAssetLoaded - assetEntry.responseEnd) : null,
      transferSizeBytes: assetEntry ? assetEntry.transferSize : null,
      encodedBodySizeBytes: assetEntry ? assetEntry.encodedBodySize : null,
      decodedBodySizeBytes: assetEntry ? assetEntry.decodedBodySize : null,
    };
    const result = {
      asset: assetKey,
      assetUrl: assetSpec.url,
      framesMeasured: frameIntervals.length,
      warmupFrames,
      warmupMs,
      timeline,
      assetTiming,
      model: window.__SPIKE_MODEL__ || null,
      frameTime: {
        intervals: summarize(frameIntervals),
        rawIntervalsMs: frameIntervals.map((v) => round(v)),
        renderTime: summarize(frameRenderTimes),
        frameMs: summarize(frameBuildTimes),
        primitives: summarize(framePrimitives),
      },
      firstFrameStats,
      finalStats: snapshotStats(),
      webgl: collectWebGLInfo(),
      resourceTiming: collectResourceTiming(),
      engine: { version: String(pc.version?.toString?.() ?? pc.version) },
      device: {
        userAgent: navigator.userAgent,
        hardwareConcurrency: navigator.hardwareConcurrency ?? null,
        deviceMemoryGb: navigator.deviceMemory ?? null,
        maxTouchPoints: navigator.maxTouchPoints ?? null,
      },
    };
    window.__SPIKE_RESULT__ = result;
    resultSent = true;
    hud.textContent = `TowerRPG PlayCanvas spike: hero rendered\nfirst frame: ${timeline.firstHeroFrameAtMs} ms\nframes ${result.frameTime.intervals.samples}: median ${result.frameTime.intervals.medianMs} ms (p95 ${result.frameTime.intervals.p95Ms} ms), fps ${result.frameTime.intervals.fpsFromMean}\ndraw calls: ${result.finalStats.drawCallCount}\nasset: ${assetKey}`;
  }

  hud.textContent = `TowerRPG PlayCanvas spike: loading ${assetKey} asset…`;
  tAssetRequest = performance.now();
  timeline.assetRequestStartAtMs = round(tAssetRequest);
  app.assets.loadFromUrl(assetSpec.url, "container", (err, asset) => {
    tAssetLoaded = performance.now();
    timeline.assetLoadedAtMs = round(tAssetLoaded);
    if (err) {
      fail(err);
      return;
    }
    try {
      const tInstantiate = performance.now();
      const entity = asset.resource.instantiateRenderEntity();
      app.root.addChild(entity);
      const boundsInfo = frameCamera(cameraEntity, entity);
      const renders = entity.findComponents("render");
      let meshInstanceCount = 0;
      for (const render of renders) meshInstanceCount += render.meshInstances.length;
      window.__SPIKE_MODEL__ = {
        instantiateMs: round(performance.now() - tInstantiate),
        renderComponents: renders.length,
        meshInstances: meshInstanceCount,
        bounds: boundsInfo,
        materials: asset.resource.materials.map((m) => m.name || "unnamed"),
        textures: asset.resource.textures.length,
      };
      timeline.instantiateAndFrameMs = round(performance.now() - tInstantiate);
      modelAdded = true;
    } catch (e) {
      fail(e);
    }
  });
}

main().catch(fail);
