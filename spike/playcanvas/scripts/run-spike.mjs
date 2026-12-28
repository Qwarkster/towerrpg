#!/usr/bin/env node
// Headless measurement driver for the isolated PlayCanvas spike.
// Serves the spike page, launches headless Chromium (WebGL2 via SwiftShader by
// default), applies the requested device/network profile, and writes a JSON
// result file under results/ plus a screenshot for visual verification.
import { existsSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import sharp from "sharp";
import { startServer } from "./server.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const spikeRoot = path.resolve(here, "..");
const defaultChrome = "/home/dave/.cache/ms-playwright/chromium_headless_shell-1148/chrome-linux/headless_shell";
const chromePath = process.env.CHROME || process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || defaultChrome;

const profiles = {
  desktop: {
    description: "desktop viewport, DPR 1, no network or CPU throttling",
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
    network: null,
    cpuThrottle: 1,
  },
  mobile: {
    description: "mobile portrait viewport 390x844, DPR 2 (capped at 2), no network or CPU throttling",
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    network: null,
    cpuThrottle: 1,
  },
  "mobile-4g": {
    description: "mobile portrait viewport 390x844, DPR 2, emulated 4G (9 Mbps down / 1.5 Mbps up / 40 ms RTT) and 4x CPU throttle",
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    network: { latencyMs: 40, downloadMbps: 9, uploadMbps: 1.5 },
    cpuThrottle: 4,
  },
};

const assets = {
  meshopt: {
    file: path.join(spikeRoot, "assets/hero_fighter_textured.meshopt.glb"),
    description: "weld + meshopt (EXT_meshopt_compression, QUANTIZE) compressed copy built by scripts/optimize-asset.mjs",
  },
  original: {
    file: path.join(spikeRoot, "assets/hero_fighter_textured.glb"),
    description: "original package B hero_fighter_textured.glb (33,981,712 bytes), prepared by scripts/prepare-asset.mjs",
  },
};

function parseArgs(argv) {
  const opts = {
    profile: "desktop",
    asset: "meshopt",
    runs: 1,
    frames: 10,
    label: null,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") opts.help = true;
    else if (a === "--profile") opts.profile = argv[++i];
    else if (a === "--asset") opts.asset = argv[++i];
    else if (a === "--runs") opts.runs = Number.parseInt(argv[++i], 10);
    else if (a === "--frames") opts.frames = Number.parseInt(argv[++i], 10);
    else if (a === "--label") opts.label = argv[++i];
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!profiles[opts.profile]) throw new Error(`Unknown profile "${opts.profile}" (choose: ${Object.keys(profiles).join(", ")})`);
  if (!assets[opts.asset]) throw new Error(`Unknown asset "${opts.asset}" (choose: ${Object.keys(assets).join(", ")})`);
  if (!Number.isInteger(opts.runs) || opts.runs < 1) throw new Error("--runs must be a positive integer");
  if (!Number.isInteger(opts.frames) || opts.frames < 5) throw new Error("--frames must be >= 5");
  opts.label ||= `${opts.profile}-${opts.asset}`;
  return opts;
}

const gzipCache = new Map();
async function compressedSizes(file) {
  if (gzipCache.has(file)) return gzipCache.get(file);
  const buf = await readFile(file);
  const info = {
    bytes: buf.length,
    gzipBytes: zlib.gzipSync(buf, { level: 9 }).length,
    brotliBytes: zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }).length,
  };
  gzipCache.set(file, info);
  return info;
}

async function fileSizes(relPath) {
  const abs = path.resolve(spikeRoot, relPath);
  if (!existsSync(abs)) return null;
  const sizes = await compressedSizes(abs);
  return { path: relPath, ...sizes };
}

function rel(abs) {
  return path.relative(spikeRoot, abs);
}

async function analyzeGlb(file) {
  const buf = await readFile(file);
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error(`${file} is not a binary glTF (GLB)`);
  const jsonLength = buf.readUInt32LE(12);
  const jsonType = buf.readUInt32LE(16);
  if (jsonType !== 0x4e4f534a) throw new Error("GLB first chunk is not JSON");
  const json = JSON.parse(buf.subarray(20, 20 + jsonLength).toString("utf8"));
  const accessors = json.accessors || [];
  const meshes = json.meshes || [];
  let primitives = 0;
  let triangles = 0;
  let vertices = 0;
  for (const mesh of meshes) {
    for (const prim of mesh.primitives || []) {
      primitives++;
      const posAccessor = prim.attributes?.POSITION;
      const pos = posAccessor !== undefined ? accessors[posAccessor] : null;
      if (prim.indices !== undefined) {
        const idx = accessors[prim.indices];
        triangles += Math.floor((idx?.count || 0) / 3);
      } else if (pos) {
        triangles += Math.floor(pos.count / 3);
      }
      if (pos) vertices += pos.count;
    }
  }
  const imageBytes = (json.images || []).reduce((sum, img) => {
    const bv = img.bufferView !== undefined ? json.bufferViews?.[img.bufferView] : null;
    return sum + (bv?.byteLength || 0);
  }, 0);
  return {
    bytes: buf.length,
    generator: json.asset?.generator || null,
    version: json.asset?.version || null,
    extensionsUsed: json.extensionsUsed || [],
    extensionsRequired: json.extensionsRequired || [],
    scenes: (json.scenes || []).length,
    nodes: (json.nodes || []).length,
    meshes: meshes.length,
    primitives,
    materials: (json.materials || []).length,
    textures: (json.textures || []).length,
    images: (json.images || []).length,
    imageBytes,
    accessors: accessors.length,
    vertices,
    triangles,
    animations: (json.animations || []).length,
  };
}

function round(value, digits = 3) {
  return typeof value === "number" && Number.isFinite(value) ? Number(value.toFixed(digits)) : null;
}

function getPath(obj, dotted) {
  return dotted.split(".").reduce((cur, key) => (cur == null ? undefined : cur[key]), obj);
}

const summaryPaths = [
  "timeline.navigationToHtmlScriptMs",
  "timeline.navigationToModuleEvaluatedMs",
  "timeline.appInitMs",
  "timeline.appStartedAtMs",
  "timeline.assetRequestStartAtMs",
  "timeline.assetLoadedAtMs",
  "timeline.firstHeroFrameAtMs",
  "timeline.firstFrameAfterAssetLoadedMs",
  "timeline.instantiateAndFrameMs",
  "assetTiming.firstByteMs",
  "assetTiming.responseEndMs",
  "assetTiming.downloadMs",
  "assetTiming.parseInstantiateUploadMs",
  "assetTiming.requestToLoadedMs",
  "frameTime.intervals.meanMs",
  "frameTime.intervals.medianMs",
  "frameTime.intervals.p95Ms",
  "frameTime.intervals.minMs",
  "frameTime.intervals.maxMs",
  "frameTime.intervals.fpsFromMean",
  "frameTime.renderTime.medianMs",
  "frameTime.renderTime.p95Ms",
  "frameTime.renderTime.meanMs",
  "frameTime.frameMs.medianMs",
  "finalStats.drawCallCount",
  "finalStats.drawCalls.total",
  "finalStats.drawCalls.forward",
  "finalStats.frame.primitives",
  "finalStats.vram.geom",
  "finalStats.vram.buffers",
];

function summarizeRuns(runs) {
  const summary = {};
  for (const p of summaryPaths) {
    const vals = runs.map((r) => getPath(r, p)).filter((v) => typeof v === "number" && Number.isFinite(v));
    if (!vals.length) {
      summary[p] = null;
      continue;
    }
    const sorted = vals.slice().sort((a, b) => a - b);
    const mid = sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
    summary[p] = {
      median: round(mid),
      min: round(sorted[0]),
      max: round(sorted[sorted.length - 1]),
      values: vals.map((v) => round(v)),
    };
  }
  return summary;
}

async function runOnce({ opts, url, server }) {
  const profile = profiles[opts.profile];
  server.spikeRequests.length = 0;
  const launchArgs = [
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
  const env = { ...process.env };
  delete env.DISPLAY;
  delete env.WAYLAND_DISPLAY;
  const launchOptions = { headless: true, args: launchArgs, env };
  if (existsSync(chromePath)) launchOptions.executablePath = chromePath;

  const browser = await chromium.launch(launchOptions);
  try {
    const context = await browser.newContext({
      viewport: profile.viewport,
      deviceScaleFactor: profile.deviceScaleFactor,
      isMobile: profile.isMobile,
      hasTouch: profile.hasTouch,
      locale: "en-US",
      timezoneId: "UTC",
    });
    const page = await context.newPage();
    const consoleMessages = [];
    const pageErrors = [];
    page.on("console", (msg) => {
      if (msg.type() === "error" || msg.type() === "warning") consoleMessages.push({ type: msg.type(), text: msg.text() });
    });
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    if (profile.network) {
      await cdp.send("Network.emulateNetworkConditions", {
        offline: false,
        latency: profile.network.latencyMs,
        downloadThroughput: (profile.network.downloadMbps * 1024 * 1024) / 8,
        uploadThroughput: (profile.network.uploadMbps * 1024 * 1024) / 8,
        connectionType: "cellular4g",
      });
    }
    if (profile.cpuThrottle > 1) {
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: profile.cpuThrottle });
    }

    const pageUrl = `${url}/?asset=${encodeURIComponent(opts.asset)}&frames=${opts.frames}`;
    const tNavStart = performance.now();
    await page.goto(pageUrl, { waitUntil: "domcontentloaded", timeout: 120000 });
    await page.waitForFunction(() => Boolean(window.__SPIKE_RESULT__), null, { timeout: 300000, polling: 100 });
    const runnerNavigationWallMs = performance.now() - tNavStart;
    const result = await page.evaluate(() => window.__SPIKE_RESULT__);
    if (!result || result.error) throw new Error(`Page reported error: ${result?.error || "missing result"}`);

    let screenshot = null;
    const shotPath = path.join(spikeRoot, "results", `${opts.label}-screenshot.png`);
    try {
      const png = await page.screenshot({ type: "png", path: shotPath });
      const [meta, stats, raw] = await Promise.all([
        sharp(png).metadata(),
        sharp(png).stats(),
        sharp(png).raw().toBuffer({ resolveWithObject: true }),
      ]);
      const channelStdevs = stats.channels.map((c) => round(c.stdev, 2));
      const channelMeans = stats.channels.map((c) => round(c.mean, 2));
      const { data, info } = raw;
      const channels = info.channels;
      const bgIndex = (info.width - 1) * channels + (info.height - 1) * info.width * channels; // bottom-right pixel
      const bg = Array.from({ length: channels }, (_, c) => data[bgIndex + c]);
      let foreground = 0;
      const totalPixels = info.width * info.height;
      for (let i = 0; i < data.length; i += channels) {
        let diff = 0;
        for (let c = 0; c < 3; c++) diff = Math.max(diff, Math.abs(data[i + c] - bg[c]));
        if (diff > 20) foreground++;
      }
      screenshot = {
        path: rel(shotPath),
        width: meta.width,
        height: meta.height,
        format: meta.format,
        bytes: png.length,
        channelMeans,
        channelStdevs,
        backgroundRgb: bg.slice(0, 3),
        foregroundFraction: round(foreground / totalPixels, 4),
        nonBlank: channelStdevs.some((v) => v !== null && v > 2),
      };
    } catch (err) {
      screenshot = { path: rel(shotPath), error: String(err) };
    }

    result.runnerNavigationWallMs = round(runnerNavigationWallMs);
    result.browserVersion = browser.version();
    result.consoleMessages = consoleMessages;
    result.pageErrors = pageErrors;
    result.screenshot = screenshot;
    result.network = {
      serverRequests: server.spikeRequests.map((r) => ({ ...r })),
      serverTotalBytes: server.spikeRequests.reduce((sum, r) => sum + r.bytes, 0),
    };
    const resources = result.resourceTiming || [];
    result.network.resourceTransferBytes = resources.reduce((sum, r) => sum + (r.transferSizeBytes || 0), 0);
    result.network.resourceDecodedBytes = resources.reduce((sum, r) => sum + (r.decodedBodySizeBytes || 0), 0);
    return result;
  } finally {
    await browser.close();
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(`Usage: node scripts/run-spike.mjs [options]

Options:
  --profile <desktop|mobile|mobile-4g>  device/network profile (default: desktop)
  --asset <meshopt|original>             hero asset variant (default: meshopt)
  --runs <n>                             repeat cold runs and summarize (default: 1)
  --frames <n>                           measured frames after warmup (default: 10)
  --label <name>                         output label (default: <profile>-<asset>)
  --help                                 show this help

Profiles:
${Object.entries(profiles).map(([k, v]) => `  ${k}: ${v.description}`).join("\n")}

Assets:
${Object.entries(assets).map(([k, v]) => `  ${k}: ${rel(v.file)} — ${v.description}`).join("\n")}

Environment:
  CHROME (or PLAYWRIGHT_CHROMIUM_EXECUTABLE): browser executable to launch; default ${defaultChrome}`);
    return;
  }
  const assetFile = assets[opts.asset].file;
  if (!existsSync(assetFile)) {
    throw new Error(`Asset ${rel(assetFile)} is missing. Run "npm run prepare-asset" for the original asset, or omit --asset original to use the committed meshopt copy.`);
  }
  const resultsDir = path.join(spikeRoot, "results");
  await mkdir(resultsDir, { recursive: true });

  const bundleFiles = [
    ["engine", "node_modules/playcanvas/build/playcanvas.min.mjs"],
    ["app", "public/main.js"],
    ["html", "public/index.html"],
    ["meshoptDecoder", "node_modules/meshoptimizer/meshopt_decoder.mjs"],
  ];
  const bundle = {};
  for (const [name, relPath] of bundleFiles) bundle[name] = await fileSizes(relPath);
  const chosenAssetSizes = await fileSizes(rel(assetFile));
  const originalAssetFile = path.join(spikeRoot, "assets/hero_fighter_textured.glb");
  const originalAssetSizes = existsSync(originalAssetFile) ? await fileSizes(rel(originalAssetFile)) : null;

  const { server, url } = await startServer({ port: 0 });
  const runs = [];
  try {
    for (let i = 0; i < opts.runs; i++) {
      process.stderr.write(`[spike] ${opts.label} run ${i + 1}/${opts.runs} (${opts.profile}, asset=${opts.asset}, frames=${opts.frames})…\n`);
      const result = await runOnce({ opts, url, server });
      runs.push(result);
      process.stderr.write(`[spike] run ${i + 1} done: first hero frame ${result.timeline.firstHeroFrameAtMs} ms, median frame ${result.frameTime.intervals?.medianMs} ms, draw calls ${result.finalStats.drawCallCount}\n`);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  const output = {
    label: opts.label,
    generatedAt: new Date().toISOString(),
    profile: { name: opts.profile, ...profiles[opts.profile] },
    asset: { key: opts.asset, file: rel(assetFile), description: assets[opts.asset].description, sizes: chosenAssetSizes, glb: await analyzeGlb(assetFile) },
    optionalOriginalAsset: originalAssetSizes
      ? { file: rel(originalAssetFile), sizes: originalAssetSizes, glb: await analyzeGlb(originalAssetFile) }
      : null,
    bundle: {
      files: bundle,
      initialJsWithoutDecoder: {
        bytes: (bundle.engine?.bytes || 0) + (bundle.app?.bytes || 0),
        gzipBytes: (bundle.engine?.gzipBytes || 0) + (bundle.app?.gzipBytes || 0),
        brotliBytes: (bundle.engine?.brotliBytes || 0) + (bundle.app?.brotliBytes || 0),
      },
      initialJsWithMeshoptDecoder: {
        bytes: (bundle.engine?.bytes || 0) + (bundle.app?.bytes || 0) + (bundle.meshoptDecoder?.bytes || 0),
        gzipBytes: (bundle.engine?.gzipBytes || 0) + (bundle.app?.gzipBytes || 0) + (bundle.meshoptDecoder?.gzipBytes || 0),
        brotliBytes: (bundle.engine?.brotliBytes || 0) + (bundle.app?.brotliBytes || 0) + (bundle.meshoptDecoder?.brotliBytes || 0),
      },
    },
    environment: {
      host: {
        platform: process.platform,
        arch: process.arch,
        release: os.release(),
        cpuModel: os.cpus()[0]?.model || null,
        cpuCount: os.cpus().length,
        totalMemoryGb: round(os.totalmem() / 1024 ** 3, 2),
        loadAverage: os.loadavg().map((v) => round(v, 2)),
        nodeVersion: process.version,
      },
      browser: {
        name: "headless Chromium (Playwright chromium.launch headless)",
        executablePath: existsSync(chromePath) ? chromePath : "(Playwright default)",
        version: runs[0]?.browserVersion || null,
      },
      launchArgs: [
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
      ],
      note: "Headless Chromium uses ANGLE + SwiftShader software Vulkan rendering on this host; see webgl.renderer in each run and notes/SPIKE-ENGINE-PLAYCANVAS.md caveats.",
      framesRequested: opts.frames,
    },
    runs,
    summary: summarizeRuns(runs),
  };

  const outPath = path.join(resultsDir, `${opts.label}.json`);
  await writeFile(outPath, JSON.stringify(output, null, 2) + "\n");
  console.log(JSON.stringify({
    label: output.label,
    output: rel(outPath),
    profile: output.profile.name,
    asset: output.asset.key,
    runs: runs.length,
    summary: Object.fromEntries(Object.entries(output.summary).filter(([, v]) => v !== null).map(([k, v]) => [k, { median: v.median, min: v.min, max: v.max }])),
  }, null, 2));
}

main().catch((err) => {
  console.error(err?.stack || String(err));
  process.exit(1);
});
