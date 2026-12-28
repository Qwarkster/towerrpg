#!/usr/bin/env node
// Headless Three.js r188 WebGL2 measurement runner for TowerRPG.
// Serves dist/ with production gzip/brotli compression, drives headless Chromium
// (SwiftShader ANGLE) through CDP network/CPU profiles, and records JSON runs.
import http from "node:http";
import { existsSync, readdirSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { extname, join, normalize, relative, resolve, sep } from "node:path";
import { execFileSync } from "node:child_process";
import { brotliCompressSync, constants as zlibConstants, gzipSync } from "node:zlib";
import { chromium } from "playwright-core";

const root = resolve(new URL("..", import.meta.url).pathname);
const dist = join(root, "dist");

const profiles = {
  desktop: {
    description: "desktop viewport 1280x720, DPR 1, no network or CPU throttling, cache disabled",
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
    network: null,
    cpuThrottle: 1,
    cacheDisabled: true,
  },
  mobile: {
    description: "mobile portrait viewport 390x844, DPR 2, no network or CPU throttling, cache disabled",
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    network: null,
    cpuThrottle: 1,
    cacheDisabled: true,
  },
  "reference-4g": {
    description: "mobile portrait viewport 390x844, DPR 2, CDP 9 Mbps down (1,179,648 B/s) / 1.5 Mbps up (196,608 B/s) / 40 ms RTT + 4x CPU throttle, cache disabled, cold, production gzip/brotli serving (aligned with PlayCanvas mobile-4g)",
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    network: { latencyMs: 40, downloadMbps: 9, uploadMbps: 1.5, downloadBytesPerSecond: (9 * 1024 * 1024) / 8, uploadBytesPerSecond: (1.5 * 1024 * 1024) / 8 },
    cpuThrottle: 4,
    cacheDisabled: true,
    canonical: true,
    a5: {
      firstPlayableColdMaxMs: 5000,
      payloadTargetBytes: 3 * 1024 * 1024,
      payloadCeilingBytes: 5 * 1024 * 1024,
      source: "pm-approved A5 plan (notes/ASSET-OPTIMISATION.md): canonical reference-4G <=5,000 ms first-playable cold; <=3 MB target / <=5 MB ceiling gzip payload",
    },
  },
  "stress-4g": {
    description: "slow-4G stress profile: mobile portrait viewport 390x844, DPR 2, CDP 1.6 Mbps down (209,715 B/s) / 750 kbps up (96,000 B/s) / 150 ms RTT + 4x CPU throttle, cache disabled, production gzip/brotli serving",
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    network: { latencyMs: 150, downloadMbps: 1.6, uploadMbps: 0.75, downloadBytesPerSecond: (1.6 * 1024 * 1024) / 8, uploadBytesPerSecond: (750 * 1024) / 8 },
    cpuThrottle: 4,
    cacheDisabled: true,
    canonical: false,
    a5: {
      firstPlayableColdMaxMs: 9000,
      firstPlayableWarmMaxMs: 5000,
      payloadTargetBytes: 1.5 * 1024 * 1024,
      payloadCeilingBytes: 2 * 1024 * 1024,
      source: "pm-approved revised A5 for the non-canonical --throttle stress profile: <=9,000 ms cold / <=5,000 ms warm, payload <=2 MB gzip (target <=1.5 MB)",
    },
  },
};
profiles["slow-4g"] = profiles["stress-4g"];

const args = process.argv.slice(2);
const argValue = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const hasFlag = (name) => args.includes(name);

function usage() {
  return `Usage: node scripts/spike-browser.mjs [options]

Options:
  --profile <${Object.keys(profiles).filter((key) => key !== "slow-4g").join("|")}>  device/network profile (default: reference-4g)
  --throttle                            alias for --profile stress-4g (slow-4G stress)
  --target <app|spike>                  app shell (default) or spike/three-test harness
  --runs <n>                            cold runs (fresh context, cache disabled; default: 1)
  --warm <n>                            warm runs (primed HTTP cache, cache enabled; default: 0)
  --duration-ms <n>                     spike target frame window (default: 4000)
  --out <path>                          write the JSON report to this path
  --screenshot-dir <dir>                screenshot output directory (default: spike/three-test/out)
  --label <name>                        label prefix for screenshot files
  --help                                show this help

Profiles:
${Object.entries(profiles).filter(([key]) => key !== "slow-4g").map(([key, value]) => `  ${key}: ${value.description}`).join("\n")}
`;
}

if (hasFlag("--help") || hasFlag("-h")) {
  console.log(usage());
  process.exit(0);
}

const profileArg = argValue("--profile");
const throttle = hasFlag("--throttle");
let profileId = profileArg;
if (throttle) {
  if (profileArg && profileArg !== "stress-4g") throw new Error("--throttle is an alias for --profile stress-4g; pass one or the other");
  profileId = "stress-4g";
}
if (!profileId) profileId = "reference-4g";
const profile = profiles[profileId];
if (!profile) throw new Error(`unknown profile "${profileId}" (choose: ${Object.keys(profiles).filter((key) => key !== "slow-4g").join(", ")})`);

const target = argValue("--target") ?? "app";
if (target !== "app" && target !== "spike") throw new Error(`unknown --target "${target}" (choose: app, spike)`);
const coldRuns = Number.parseInt(argValue("--runs") ?? "1", 10);
const warmRuns = Number.parseInt(argValue("--warm") ?? "0", 10);
if (!Number.isInteger(coldRuns) || coldRuns < 0) throw new Error("--runs must be a non-negative integer");
if (!Number.isInteger(warmRuns) || warmRuns < 0) throw new Error("--warm must be a non-negative integer");
if (coldRuns + warmRuns === 0) throw new Error("at least one cold or warm run is required");
const durationMs = Number.parseInt(argValue("--duration-ms") ?? "4000", 10);
const outFile = argValue("--out") ? resolve(root, argValue("--out")) : null;
const screenshotDir = resolve(root, argValue("--screenshot-dir") ?? "spike/three-test/out");
const label = argValue("--label") ?? `${profileId}-${target}`;
const waitMs = Number(process.env.SPIKE_WAIT_MS ?? "120000");

if (!existsSync(join(dist, "index.html"))) {
  console.error("spike-browser: dist/index.html missing; run `npm run build` first");
  process.exit(2);
}

const chromeCandidates = [
  process.env.CHROME_PATH,
  process.env.HUD_CHROMIUM,
  ...(() => {
    try {
      const cache = join(process.env.HOME ?? "", ".cache/ms-playwright");
      return readdirSync(cache)
        .sort()
        .flatMap((name) => {
          if (name.startsWith("chromium_headless_shell-")) return [join(cache, name, "chrome-linux/headless_shell")];
          if (name.startsWith("chromium-")) return [join(cache, name, "chrome-linux/chrome"), join(cache, name, "chrome-linux64/chrome")];
          return [];
        });
    } catch {
      return [];
    }
  })(),
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/google-chrome",
].filter(Boolean);
const chromePath = chromeCandidates.find((candidate) => existsSync(candidate));
if (!chromePath) {
  console.error(`spike-browser: no headless Chromium found; checked ${chromeCandidates.join(", ")}`);
  process.exit(2);
}

const launchArgs = process.env.SPIKE_GL_FLAGS
  ? process.env.SPIKE_GL_FLAGS.split(" ").filter(Boolean)
  : [
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--ozone-platform=headless",
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
      "--ignore-gpu-blocklist",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--disable-backgrounding-occluded-windows",
      "--mute-audio",
    ];
// The 2026-12-28 Phase 1 host hang (SwiftShader Vulkan xcb_connect with no X display) is fixed by
// launching with --ozone-platform=headless and stripping DISPLAY/WAYLAND_DISPLAY, matching PlayCanvas run-spike.
const launchEnv = { ...process.env };
delete launchEnv.DISPLAY;
delete launchEnv.WAYLAND_DISPLAY;

const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".glb": "model/gltf-binary",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".map": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
};
const compressible = new Set([".html", ".js", ".mjs", ".css", ".json", ".glb", ".svg", ".txt", ".wasm"]);
const encodingCache = new Map();

async function encodedVariants(filePath) {
  if (encodingCache.has(filePath)) return encodingCache.get(filePath);
  const raw = await readFile(filePath);
  const ext = extname(filePath);
  const variants = { identity: { body: raw, encoding: null, bytes: raw.length } };
  if (compressible.has(ext)) {
    variants.br = { body: brotliCompressSync(raw, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 11 } }), encoding: "br" };
    variants.br.bytes = variants.br.body.length;
    variants.gzip = { body: gzipSync(raw, { level: 9 }), encoding: "gzip" };
    variants.gzip.bytes = variants.gzip.body.length;
  }
  const info = { raw, rawBytes: raw.length, variants };
  encodingCache.set(filePath, info);
  return info;
}

const serverRequests = [];
const server = http.createServer(async (request, response) => {
  const urlPath = decodeURIComponent(new URL(request.url ?? "/", "http://127.0.0.1").pathname);
  const safePath = normalize(urlPath === "/" ? "/index.html" : urlPath).replace(/^(\.\.[/\\])+/, "");
  let filePath = resolve(dist, `.${safePath.startsWith(sep) ? safePath : `${sep}${safePath}`}`);
  if (!filePath.startsWith(dist)) {
    response.writeHead(403);
    response.end("forbidden");
    return;
  }
  try {
    let info = await stat(filePath);
    if (info.isDirectory()) {
      filePath = join(filePath, "index.html");
      info = await stat(filePath);
    }
    const encoded = await encodedVariants(filePath);
    const accept = String(request.headers["accept-encoding"] ?? "");
    let chosen = encoded.variants.identity;
    if (encoded.variants.br && /\bbr\b/.test(accept)) chosen = encoded.variants.br;
    else if (encoded.variants.gzip && /\bgzip\b/.test(accept)) chosen = encoded.variants.gzip;
    const ext = extname(filePath);
    const cacheControl = ext === ".html" ? "no-cache" : "public, max-age=3600";
    const headers = {
      "content-type": mime[ext] ?? "application/octet-stream",
      "content-length": String(chosen.bytes),
      "cache-control": cacheControl,
      "vary": "Accept-Encoding",
      "x-raw-bytes": String(encoded.rawBytes),
      "x-encoded-bytes": String(chosen.bytes),
      "x-content-encoding": chosen.encoding ?? "identity",
    };
    if (chosen.encoding) headers["content-encoding"] = chosen.encoding;
    serverRequests.push({ path: urlPath, encoding: chosen.encoding ?? "identity", rawBytes: encoded.rawBytes, encodedBytes: chosen.bytes, status: 200, at: new Date().toISOString() });
    response.writeHead(200, headers);
    response.end(chosen.body);
  } catch {
    serverRequests.push({ path: urlPath, encoding: "identity", rawBytes: 0, encodedBytes: 0, status: 404, at: new Date().toISOString() });
    response.writeHead(404);
    response.end("not found");
  }
});
await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}`;

function round(value, digits = 2) {
  return typeof value === "number" && Number.isFinite(value) ? Number(value.toFixed(digits)) : null;
}

function summarizeValues(values) {
  const finite = values.filter((value) => typeof value === "number" && Number.isFinite(value));
  if (finite.length === 0) return null;
  const sorted = finite.slice().sort((a, b) => a - b);
  const mid = sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  return { count: finite.length, min: round(sorted[0]), median: round(mid), max: round(sorted[sorted.length - 1]), values: finite.map((value) => round(value)) };
}

function pngSize(buffer) {
  if (buffer.length < 24 || buffer.toString("ascii", 1, 4) !== "PNG") return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function sanitizeBootInfo(value) {
  if (!value || typeof value !== "object") return value ?? null;
  const { timings, ...rest } = value;
  return { ...rest, timings: timings ? { ...timings, assets: timings.assets ?? [] } : null };
}

async function probeWebGL(page) {
  await page.goto("about:blank", { waitUntil: "domcontentloaded" });
  return page.evaluate(() => {
    const canvas = document.createElement("canvas");
    let context = null;
    let error = null;
    try {
      context = canvas.getContext("webgl2");
    } catch (caught) {
      error = String(caught);
    }
    if (!context) return { available: false, error };
    const debug = context.getExtension("WEBGL_debug_renderer_info");
    const gl = (name) => {
      try {
        return context.getParameter(name);
      } catch {
        return null;
      }
    };
    return {
      available: true,
      type: gl(context.VERSION),
      vendor: gl(debug ? debug.UNMASKED_VENDOR_WEBGL : context.VENDOR),
      renderer: gl(debug ? debug.UNMASKED_RENDERER_WEBGL : context.RENDERER),
      maxTexture: gl(context.MAX_TEXTURE_SIZE),
      maxAniso: (() => {
        const ext = context.getExtension("EXT_texture_filter_anisotropic");
        return ext ? gl(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT) : null;
      })(),
      halfFloat: Boolean(context.getExtension("EXT_color_buffer_half_float")),
      loseContext: Boolean(context.getExtension("WEBGL_lose_context")),
    };
  });
}

async function applyEmulation(cdp, profileConfig, cacheDisabled) {
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled });
  if (profileConfig.network) {
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: profileConfig.network.latencyMs,
      downloadThroughput: profileConfig.network.downloadBytesPerSecond,
      uploadThroughput: profileConfig.network.uploadBytesPerSecond,
      connectionType: "cellular4g",
    });
  }
  if (profileConfig.cpuThrottle > 1) {
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: profileConfig.cpuThrottle });
  }
}

async function waitForReady(page) {
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    const state = await page.evaluate((useSpike) => {
      if (useSpike) {
        return {
          ready: document.documentElement?.dataset.spikeReady === "true",
          error: document.documentElement?.dataset.spikeError ?? null,
        };
      }
      const fallbackElement = document.getElementById("fallback-panel");
      const fallbackVisible = Boolean(fallbackElement && !fallbackElement.hasAttribute("hidden"));
      return {
        ready: document.documentElement?.dataset.ready === "true" || fallbackVisible,
        error: fallbackVisible ? document.getElementById("fallback-reason")?.textContent ?? "WebGL2 fallback" : document.documentElement?.dataset.bootError ?? null,
      };
    }, target === "spike").catch(() => ({ ready: false, error: null }));
    if (state.error) return state;
    if (state.ready) return state;
    await new Promise((resolveWait) => setTimeout(resolveWait, 50));
  }
  return { ready: false, error: `timed out after ${waitMs} ms` };
}

async function collectPageState(page) {
  return page.evaluate(() => {
    const resources = performance.getEntriesByType("resource").map((entry) => ({
      name: entry.name.replace(location.origin, ""),
      initiatorType: entry.initiatorType,
      startTime: Math.round(entry.startTime * 100) / 100,
      requestStart: Math.round(entry.requestStart * 100) / 100,
      responseStart: Math.round(entry.responseStart * 100) / 100,
      responseEnd: Math.round(entry.responseEnd * 100) / 100,
      duration: Math.round(entry.duration * 100) / 100,
      encodedBodySize: entry.encodedBodySize,
      decodedBodySize: entry.decodedBodySize,
      transferSize: entry.transferSize,
    }));
    const navEntry = performance.getEntriesByType("navigation")[0];
    const nav = navEntry
      ? {
          startTime: Math.round(navEntry.startTime * 100) / 100,
          responseStart: Math.round(navEntry.responseStart * 100) / 100,
          responseEnd: Math.round(navEntry.responseEnd * 100) / 100,
          domContentLoadedEventEnd: Math.round(navEntry.domContentLoadedEventEnd * 100) / 100,
          loadEventEnd: Math.round(navEntry.loadEventEnd * 100) / 100,
          encodedBodySize: navEntry.encodedBodySize,
          decodedBodySize: navEntry.decodedBodySize,
          transferSize: navEntry.transferSize,
        }
      : null;
    const boot = window.__towerrpgBoot ?? null;
    const diagnostics = window.__towerrpgDiagnostics ?? null;
    const spikeDiagnostics = window.__spikeDiagnostics ?? null;
    const spikeText = document.getElementById("spike-panel")?.textContent ?? null;
    let spikeReport = null;
    if (document.documentElement?.dataset.spikeReady === "true" && spikeText) {
      try {
        spikeReport = JSON.parse(spikeText);
      } catch {
        spikeReport = null;
      }
    }
    return {
      navigation: nav,
      resources,
      boot,
      diagnostics: diagnostics
        ? {
            rendererInfo: diagnostics.getRendererInfo(),
            frameStats: diagnostics.getFrameStats(),
            bootInfo: diagnostics.getBootInfo(),
          }
        : null,
      spike: {
        hasDiagnostics: Boolean(spikeDiagnostics),
        report: spikeReport,
        panelText: spikeText,
        ready: document.documentElement?.dataset.spikeReady === "true",
        error: document.documentElement?.dataset.spikeError ?? null,
      },
      dataset: {
        ready: document.documentElement?.dataset.ready ?? null,
        firstFrameAt: document.documentElement?.dataset.firstFrameAt ? Number(document.documentElement.dataset.firstFrameAt) : null,
        bootSummary: document.documentElement?.dataset.bootSummary ?? null,
        context: document.getElementById("app")?.dataset.context ?? null,
      },
      performanceMemory: performance.memory
        ? { usedJSHeapSize: performance.memory.usedJSHeapSize, totalJSHeapSize: performance.memory.totalJSHeapSize, jsHeapSizeLimit: performance.memory.jsHeapSizeLimit }
        : null,
      screen: { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio },
      ua: navigator.userAgent,
    };
  });
}

function deriveBreakdown(state, serverLog, profileConfig, kind) {
  const resources = state.resources ?? [];
  const navigation = state.navigation ?? null;
  const glb = resources.find((entry) => entry.name.endsWith(".glb")) ?? null;
  const assetResource = glb;
  const navEncoded = navigation?.encodedBodySize ?? 0;
  const resourcesEncoded = resources.reduce((sum, entry) => sum + (entry.encodedBodySize ?? 0), 0);
  const resourcesDecoded = resources.reduce((sum, entry) => sum + (entry.decodedBodySize ?? 0), 0);
  const resourcesTransfer = resources.reduce((sum, entry) => sum + (entry.transferSize ?? 0), 0);
  const payloadEncodedBytes = navEncoded + resourcesEncoded;
  const payloadDecodedBytes = (navigation?.decodedBodySize ?? 0) + resourcesDecoded;
  const payloadTransferBytes = (navigation?.transferSize ?? 0) + resourcesTransfer;

  let timings = null;
  let rendererInfo = null;
  let frameStats = null;
  let firstPlayableAtMs = null;
  let bootFirstPlayableAtMs = null;
  let firstFrameAfterAssetLoadMs = null;
  let assetLoad = null;
  if (target === "app") {
    const boot = state.boot ?? {};
    const appTimings = boot.timings ?? state.diagnostics?.bootInfo?.timings ?? null;
    firstPlayableAtMs = typeof boot.firstPlayableAtMs === "number" ? boot.firstPlayableAtMs : typeof boot.firstFrameAtMs === "number" ? boot.firstFrameAtMs : state.dataset?.firstFrameAt ?? null;
    bootFirstPlayableAtMs = typeof boot.bootFirstPlayableAtMs === "number" ? boot.bootFirstPlayableAtMs : appTimings?.bootCompletedAt ?? null;
    firstFrameAfterAssetLoadMs = typeof boot.firstFrameAfterAssetLoadMs === "number" ? boot.firstFrameAfterAssetLoadMs : appTimings && typeof state.dataset?.firstFrameAt === "number" && typeof appTimings.assetsLoadEndedAt === "number" ? state.dataset.firstFrameAt - appTimings.assetsLoadEndedAt : null;
    rendererInfo = state.diagnostics?.rendererInfo ?? null;
    frameStats = state.diagnostics?.frameStats ?? null;
    const lastAsset = appTimings?.assets?.[appTimings.assets.length - 1] ?? null;
    assetLoad = lastAsset ? { startedAt: lastAsset.startedAt, endedAt: lastAsset.endedAt, loadMs: lastAsset.loadMs, bytes: lastAsset.bytes } : null;
    const glbResponseEnd = assetResource?.responseEnd ?? null;
    timings = {
      navigationDocument: navigation,
      appBootStartedAtMs: appTimings?.bootStartedAt ?? null,
      hudMountMs: boot.hudMountMs ?? null,
      bootFirstPlayableAtMs: round(bootFirstPlayableAtMs),
      firstFrameAtMs: state.dataset?.firstFrameAt ?? (typeof boot.firstFrameAtMs === "number" ? boot.firstFrameAtMs : null),
      firstPlayableAtMs: round(firstPlayableAtMs),
      firstFrameAfterAssetLoadMs: round(firstFrameAfterAssetLoadMs),
      bootDurationMs: appTimings?.bootDurationMs ?? boot.firstPlayableMs ?? null,
      surfaceReadyAtMs: appTimings?.surfaceReadyAt ?? null,
      surfaceCreateMs: appTimings?.surfaceReadyAt !== null && appTimings?.bootStartedAt !== null && appTimings?.surfaceReadyAt !== undefined ? round(appTimings.surfaceReadyAt - appTimings.bootStartedAt) : null,
      assetsLoadStartedAtMs: appTimings?.assetsLoadStartedAt ?? null,
      assetsLoadEndedAtMs: appTimings?.assetsLoadEndedAt ?? null,
      assetsLoadMs: appTimings?.assetsLoadMs ?? null,
      assetLoad,
      assetDownload: assetResource
        ? {
            requestStartMs: assetResource.requestStart,
            responseStartMs: assetResource.responseStart,
            responseEndMs: assetResource.responseEnd,
            ttfbMs: round(assetResource.responseStart - assetResource.requestStart),
            downloadMs: round(assetResource.responseEnd - assetResource.responseStart),
            encodedBodySize: assetResource.encodedBodySize,
            decodedBodySize: assetResource.decodedBodySize,
            transferSize: assetResource.transferSize,
          }
        : null,
      decodeParseAfterDownloadMs: glbResponseEnd !== null && assetLoad ? round(assetLoad.endedAt - glbResponseEnd) : null,
      loadToFirstPlayableMs: assetLoad && firstPlayableAtMs !== null ? round(firstPlayableAtMs - assetLoad.endedAt) : null,
    };
  } else {
    const report = state.spike?.report ?? null;
    rendererInfo = report?.rendererInfo ?? null;
    frameStats = report?.frames ? { frames: report.frames.samples, p50Ms: report.frames.p50Ms, p95Ms: report.frames.p95Ms, maxMs: report.frames.maxMs, fps: report.frames.fps } : null;
    assetLoad = report?.assetLoad ?? null;
    firstPlayableAtMs = report?.firstPlayableAtMs ?? report?.firstPlayableMs ?? null;
    bootFirstPlayableAtMs = report?.firstPlayableAtMs ?? null;
    timings = {
      navigationDocument: navigation,
      firstPlayableAtMs: round(firstPlayableAtMs),
      assetLoad,
      assetDownload: assetResource
        ? {
            requestStartMs: assetResource.requestStart,
            responseStartMs: assetResource.responseStart,
            responseEndMs: assetResource.responseEnd,
            ttfbMs: round(assetResource.responseStart - assetResource.requestStart),
            downloadMs: round(assetResource.responseEnd - assetResource.responseStart),
            encodedBodySize: assetResource.encodedBodySize,
            decodedBodySize: assetResource.decodedBodySize,
            transferSize: assetResource.transferSize,
          }
        : null,
      decodeParseAfterDownloadMs: assetResource && assetLoad ? round(assetLoad.endedAt - assetResource.responseEnd) : null,
      loadToFirstPlayableMs: assetLoad && firstPlayableAtMs !== null ? round(firstPlayableAtMs - assetLoad.endedAt) : null,
    };
  }

  const timingMaxMs = kind === "warm" ? profileConfig.a5?.firstPlayableWarmMaxMs ?? null : profileConfig.a5?.firstPlayableColdMaxMs ?? null;
  const a5 = profileConfig.a5
    ? {
        profile: profileId,
        canonical: Boolean(profileConfig.canonical),
        kind,
        firstPlayableMs: round(firstPlayableAtMs),
        firstPlayableMaxMs: timingMaxMs,
        timingPass: timingMaxMs !== null ? firstPlayableAtMs !== null && firstPlayableAtMs <= timingMaxMs : null,
        payloadEncodedBytes,
        payloadTargetBytes: profileConfig.a5.payloadTargetBytes,
        payloadCeilingBytes: profileConfig.a5.payloadCeilingBytes,
        payloadTargetPass: payloadEncodedBytes <= profileConfig.a5.payloadTargetBytes,
        payloadCeilingPass: payloadEncodedBytes <= profileConfig.a5.payloadCeilingBytes,
        rules: profileConfig.a5,
      }
    : null;

  return {
    timings,
    payload: {
      firstPlayableEncodedBytes: payloadEncodedBytes,
      firstPlayableDecodedBytes: payloadDecodedBytes,
      firstPlayableTransferBytes: payloadTransferBytes,
      documentEncodedBytes: navEncoded,
      resourceEncodedBytes: resourcesEncoded,
      assetResource: assetResource
        ? { name: assetResource.name, encodedBodySize: assetResource.encodedBodySize, decodedBodySize: assetResource.decodedBodySize, transferSize: assetResource.transferSize }
        : null,
      assetBytesReported: target === "app" ? state.boot?.assetBytes ?? null : state.spike?.report?.assetBytes ?? null,
      resourcesCount: resources.length,
      cacheHitLikely: kind === "warm" && (navigation?.transferSize === 0 || resources.some((entry) => entry.transferSize === 0 && entry.decodedBodySize > 0)),
      serverRequests: serverLog,
      serverRawBytes: serverLog.reduce((sum, request) => sum + request.rawBytes, 0),
      serverEncodedBytes: serverLog.reduce((sum, request) => sum + request.encodedBytes, 0),
      serverEncodings: serverLog.reduce((counts, request) => {
        counts[request.encoding] = (counts[request.encoding] ?? 0) + 1;
        return counts;
      }, {}),
    },
    rendererInfo,
    frameStats,
    a5,
  };
}

const startedAt = new Date().toISOString();
let commit = null;
try {
  commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
} catch {
  commit = null;
}

function walkFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    return entry.isDirectory() ? walkFiles(full) : [full];
  });
}
// Precompress like a production static host so server compression time is not billed to the client.
const compressionStartedAt = Date.now();
for (const file of walkFiles(dist)) {
  if (file.endsWith(".map")) continue;
  await encodedVariants(file);
}
const compressionPrewarmMs = Date.now() - compressionStartedAt;

const browser = await chromium.launch({ headless: true, executablePath: chromePath, args: launchArgs, env: launchEnv });
const browserVersion = browser.version();
await mkdir(screenshotDir, { recursive: true });

async function runOne({ kind, index }) {
  const cacheDisabled = kind === "cold" ? true : false;
  const context = await browser.newContext({
    viewport: profile.viewport,
    deviceScaleFactor: profile.deviceScaleFactor,
    isMobile: profile.isMobile,
    hasTouch: profile.hasTouch,
    locale: "en-US",
    timezoneId: "UTC",
  });
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  page.on("pageerror", (error) => pageErrors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error" || message.type() === "warning") consoleErrors.push({ type: message.type(), text: message.text() });
  });
  const cdp = await context.newCDPSession(page);
  await applyEmulation(cdp, profile, cacheDisabled);
  let webglProbe = null;
  let warmPrime = null;
  // For a warm run, prime the HTTP cache with a full load first, then measure the next navigation.
  if (kind === "warm") {
    webglProbe = await probeWebGL(page);
    const primeStart = serverRequests.length;
    const primeUrl = target === "app" ? `${baseUrl}/index.html` : `${baseUrl}/spike/three-test/index.html?asset=${encodeURIComponent("/assets/hero_fighter.lod0.meshopt.glb")}&durationMs=${durationMs}`;
    await page.goto(primeUrl, { waitUntil: "domcontentloaded", timeout: waitMs });
    const primeState = await waitForReady(page);
    await new Promise((resolveWait) => setTimeout(resolveWait, 250));
    const primeSnapshot = await collectPageState(page);
    warmPrime = {
      ready: primeState.ready,
      error: primeState.error,
      serverRequests: serverRequests.slice(primeStart),
      firstPlayableMs: target === "app" ? primeSnapshot.boot?.firstPlayableAtMs ?? primeSnapshot.boot?.firstFrameAtMs ?? null : primeSnapshot.spike?.report?.firstPlayableMs ?? null,
    };
  } else {
    webglProbe = await probeWebGL(page);
  }
  const requestStartIndex = serverRequests.length;
  const targetUrl = target === "app" ? `${baseUrl}/index.html` : `${baseUrl}/spike/three-test/index.html?asset=${encodeURIComponent("/assets/hero_fighter.lod0.meshopt.glb")}&durationMs=${durationMs}`;
  const runStartedAt = new Date().toISOString();
  const navStartedWall = Date.now();
  await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: waitMs });
  const readyState = await waitForReady(page);
  const navigationWallMs = Date.now() - navStartedWall;
  // Let the first frame render and settle briefly for renderer.info/frame stats.
  await new Promise((resolveWait) => setTimeout(resolveWait, 350));
  const state = await collectPageState(page);
  const serverLog = serverRequests.slice(requestStartIndex);
  const breakdown = deriveBreakdown(state, serverLog, profile, kind);

  let heap = null;
  try {
    const usage = await cdp.send("Runtime.getHeapUsage");
    let metrics = null;
    try {
      await cdp.send("Performance.enable");
      const perf = await cdp.send("Performance.getMetrics");
      metrics = Object.fromEntries((perf.metrics ?? []).filter((metric) => /JSHeap|Nodes|Documents|LayoutCount|Frames/.test(metric.name)).map((metric) => [metric.name, metric.value]));
    } catch {
      metrics = null;
    }
    heap = { source: "CDP Runtime.getHeapUsage", usedBytes: usage.usedSize, totalBytes: usage.totalSize, performanceMetrics: metrics, pagePerformanceMemory: state.performanceMemory };
  } catch (error) {
    heap = { source: "CDP Runtime.getHeapUsage", error: String(error) };
  }

  let screenshot = null;
  try {
    const screenshotPath = join(screenshotDir, `${label}-${kind}-${index}.png`);
    const shot = await page.screenshot({ path: screenshotPath, type: "png" });
    screenshot = { path: relative(root, screenshotPath), bytes: shot.length, ...(pngSize(shot) ?? {}) };
  } catch (error) {
    screenshot = { error: String(error) };
  }

  let contextLoss = null;
  try {
    if (target === "app") {
      contextLoss = await page.evaluate(() => {
        const diag = window.__towerrpgDiagnostics;
        if (!diag?.runContextLossTest) return { supported: false, pass: false, reason: "diagnostics hook unavailable" };
        return diag.runContextLossTest();
      });
      contextLoss.datasetContextAfter = await page.evaluate(() => document.getElementById("app")?.dataset.context ?? null);
    } else {
      contextLoss = await page.evaluate(() => {
        const diag = window.__spikeDiagnostics;
        if (!diag?.runContextLossTest) return { supported: false, pass: false, reason: "spike diagnostics hook unavailable" };
        return diag.runContextLossTest();
      });
    }
  } catch (error) {
    contextLoss = { supported: false, pass: false, error: String(error) };
  }

  const report = state.spike?.report ?? null;
  const result = {
    kind,
    index,
    profile: profileId,
    target,
    cacheDisabled,
    startedAt: runStartedAt,
    runnerNavigationWallMs: round(navigationWallMs),
    ready: readyState.ready,
    error: readyState.error,
    pageErrors,
    consoleErrors,
    navigation: state.navigation,
    dataset: state.dataset,
    screen: state.screen,
    ua: state.ua,
    boot: sanitizeBootInfo(state.boot),
    bootDiagnostics: state.diagnostics ? { rendererInfo: state.diagnostics.rendererInfo, frameStats: state.diagnostics.frameStats } : null,
    ...breakdown,
    heap,
    contextLoss,
    screenshot,
    webglProbe,
    resources: state.resources,
    spikeReport: report,
    warmPrime,
  };
  await context.close();
  return result;
}

const runs = [];
try {
  for (let index = 1; index <= coldRuns; index += 1) {
    runs.push(await runOne({ kind: "cold", index }));
  }
  for (let index = 1; index <= warmRuns; index += 1) {
    runs.push(await runOne({ kind: "warm", index }));
  }
} finally {
  await browser.close();
  server.close();
}

const cold = runs.filter((run) => run.kind === "cold");
const warm = runs.filter((run) => run.kind === "warm");
const summarizeKind = (list) => ({
  count: list.length,
  firstPlayableMs: summarizeValues(list.map((run) => run.timings?.firstPlayableAtMs)),
  bootFirstPlayableAtMs: summarizeValues(list.map((run) => run.timings?.bootFirstPlayableAtMs)),
  payloadEncodedBytes: summarizeValues(list.map((run) => run.payload?.firstPlayableEncodedBytes)),
  assetResourceEncodedBytes: summarizeValues(list.map((run) => run.payload?.assetResource?.encodedBodySize)),
  decodeParseAfterDownloadMs: summarizeValues(list.map((run) => run.timings?.decodeParseAfterDownloadMs)),
  firstFrameAfterAssetLoadMs: summarizeValues(list.map((run) => run.timings?.firstFrameAfterAssetLoadMs)),
  rendererCalls: summarizeValues(list.map((run) => run.rendererInfo?.render?.calls)),
  rendererTriangles: summarizeValues(list.map((run) => run.rendererInfo?.render?.triangles)),
  heapUsedBytes: summarizeValues(list.map((run) => run.heap?.usedBytes)),
  contextLossPassCount: list.filter((run) => run.contextLoss?.pass === true).length,
});
const coldSummary = summarizeKind(cold);
const warmSummary = summarizeKind(warm);
const a5Summary = profile.a5
  ? {
      profile: profileId,
      canonical: Boolean(profile.canonical),
      rules: profile.a5,
      cold: cold.map((run) => run.a5),
      warm: warm.map((run) => run.a5),
      verdict: {
        coldTimingPass: cold.length > 0 ? cold.every((run) => run.a5?.timingPass === true) : null,
        coldTimingMedianPass: cold.length > 0 && coldSummary.firstPlayableMs !== null ? coldSummary.firstPlayableMs.median <= profile.a5.firstPlayableColdMaxMs : null,
        warmTimingPass: warm.length > 0 && typeof profile.a5.firstPlayableWarmMaxMs === "number" ? warm.every((run) => run.a5?.timingPass === true) : null,
        payloadCeilingPass: runs.every((run) => run.a5?.payloadCeilingPass === true),
        payloadTargetPass: runs.every((run) => run.a5?.payloadTargetPass === true),
        contextLossPass: runs.every((run) => run.contextLoss?.pass === true),
      },
    }
  : null;

const measuredRendererInfo = runs.map((run) => ({
  calls: run.rendererInfo?.render?.calls ?? null,
  triangles: run.rendererInfo?.render?.triangles ?? null,
  textures: run.rendererInfo?.memory?.textures ?? null,
}));

const output = {
  schema: "towerrpg.spike-browser/2",
  generatedAt: new Date().toISOString(),
  startedAt,
  commit,
  node: process.version,
  browser: { executable: chromePath, version: browserVersion, launchArgs, envDisplayStripped: true },
  target,
  profile: { id: profileId, ...profile, network: profile.network ? { ...profile.network, downloadThroughputBytesPerSecond: profile.network.downloadBytesPerSecond, uploadThroughputBytesPerSecond: profile.network.uploadBytesPerSecond } : null, cacheDisabled: "per-run (true for cold, false for warm)" },
  serving: { root: "dist/", compression: { brQuality: 11, gzipLevel: 9, preferred: ["br", "gzip", "identity"], prewarmedAtStartup: true, prewarmMs: compressionPrewarmMs }, cacheControl: { html: "no-cache", other: "public, max-age=3600" } },
  webglProbe: runs[0]?.webglProbe ?? null,
  runs,
  summary: {
    cold: coldSummary,
    warm: warmSummary,
    a5: a5Summary,
    representativeSceneDrawCalls: {
      status: "recorded-separately",
      measuredRendererInfo,
      note: "Measured renderer.info covers the Tier 1 crypt stage (hero LOD0 + crypt environment/enemies; 13-19 calls / 78,518-78,654 tris / 4 textures), not a representative A4 scene. The A4 representative-scene 100-200 draw-call budget is NOT validated here; record representative-scene draw calls separately.",
    },
  },
};
const text = `${JSON.stringify(output, null, 2)}\n`;
if (outFile) {
  await mkdir(resolve(outFile, ".."), { recursive: true });
  await writeFile(outFile, text);
}
process.stdout.write(text);
process.exit(0);
