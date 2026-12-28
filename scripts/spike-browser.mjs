import http from "node:http";
import { readFile, stat, mkdir, writeFile } from "node:fs/promises";
import { existsSync, readdirSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { gzipSync } from "node:zlib";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const createWebSocket = (() => {
  if (typeof globalThis.WebSocket === "function") return (url) => new globalThis.WebSocket(url);
  return (url) => {
    try {
      return new (require("ws"))(url);
    } catch {
      throw new Error("spike-browser needs Node 22+ (global WebSocket) or the ws package");
    }
  };
})();

const root = resolve(new URL("..", import.meta.url).pathname);
const dist = join(root, "dist");
const throttled = process.argv.includes("--throttle");

const chromeCandidates = [
  process.env.CHROME_PATH,
  ...((() => {
    try {
      const cache = join(process.env.HOME ?? "", ".cache/ms-playwright");
      return readdirSync(cache)
        .filter((name) => name.startsWith("chromium_headless_shell"))
        .sort()
        .map((name) => join(cache, name, "chrome-linux/headless_shell"));
    } catch {
      return [];
    }
  })()),
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/google-chrome",
].filter(Boolean);
const chromePath = chromeCandidates.find((candidate) => existsSync(candidate));
if (!chromePath) {
  console.error(`spike-browser: no headless Chromium found; checked ${chromeCandidates.join(", ")}`);
  process.exit(2);
}

const mime = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".glb": "model/gltf-binary", ".map": "application/json", ".png": "image/png" };
const server = http.createServer(async (request, response) => {
  const urlPath = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
  let filePath = join(dist, urlPath === "/" ? "index.html" : urlPath);
  try {
    const info = await stat(filePath);
    if (info.isDirectory()) filePath = join(filePath, "index.html");
    const body = await readFile(filePath);
    const headers = { "content-type": mime[extname(filePath)] ?? "application/octet-stream", "cache-control": "no-store", "x-gzip-bytes": String(gzipSync(body, { level: 9 }).length) };
    response.writeHead(200, headers);
    response.end(body);
  } catch {
    response.writeHead(404);
    response.end("not found");
  }
});
await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}`;

const browser = spawn(chromePath, [
  "--headless",
  "--no-sandbox",
  "--disable-gpu-sandbox",
  ...(process.env.SPIKE_GL_FLAGS ? process.env.SPIKE_GL_FLAGS.split(" ") : ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"]),
  "--remote-debugging-port=0",
  `--user-data-dir=${join("/tmp", `towerrpg-spike-${process.pid}`)}`,
  "about:blank",
], { stdio: ["ignore", "ignore", "pipe"] });

const browserWs = await new Promise((resolveWs, rejectWs) => {
  let buffer = "";
  const timer = setTimeout(() => rejectWs(new Error("Timed out waiting for browser CDP endpoint")), 15000);
  browser.stderr.on("data", (chunk) => {
    buffer += chunk.toString();
    const match = buffer.match(/ws:\/\/[^\s]+/);
    if (match) {
      clearTimeout(timer);
      resolveWs(match[0]);
    }
  });
  browser.on("exit", (code) => rejectWs(new Error(`browser exited before CDP endpoint (code ${code})`)));
});

const socket = await new Promise((resolveSocket, rejectSocket) => {
  const ws = createWebSocket(browserWs);
  ws.once("open", () => resolveSocket(ws));
  ws.on("error", (error) => rejectSocket(error));
});

const pendingCalls = new Map();
let commandId = 1;
const protocolEvents = [];
socket.on("message", (data) => {
  const message = JSON.parse(data.toString());
  if (message.id && pendingCalls.has(message.id)) {
    const call = pendingCalls.get(message.id);
    pendingCalls.delete(message.id);
    if (message.error) call.reject(new Error(message.error.message ?? "CDP error"));
    else call.resolve(message.result);
  } else if (message.method) {
    protocolEvents.push(message);
  }
});
const cdp = (method, params = {}, sessionId) => new Promise((resolveCall, rejectCall) => {
  const id = commandId++;
  pendingCalls.set(id, { resolve: resolveCall, reject: rejectCall });
  socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
});

const evaluate = async (sessionId, expression) => {
  const result = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? "evaluation failed");
  return result.result?.value;
};

const waitFor = async (sessionId, expression, timeoutMs) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await evaluate(sessionId, expression)) return true;
    await new Promise((resolveWait) => setTimeout(resolveWait, 100));
  }
  return false;
};

const results = [];
let webglProbe = null;
const outDir = join(root, "spike/three-test/out");
await mkdir(outDir, { recursive: true });

const { targetId } = await cdp("Target.createTarget", { url: "about:blank" });
const { sessionId } = await cdp("Target.attachToTarget", { targetId, flatten: true });
try {
  await cdp("Page.enable", {}, sessionId);
  await cdp("Runtime.enable", {}, sessionId);
  await cdp("Network.enable", {}, sessionId);
  await cdp("Network.setCacheDisabled", { cacheDisabled: true }, sessionId);
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }, sessionId);
  if (throttled) {
    await cdp("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8, connectionType: "cellular4g" }, sessionId);
    await cdp("Emulation.setCPUThrottlingRate", { rate: 4 }, sessionId);
  }
  await cdp("Page.navigate", { url: `data:text/html,<!doctype html><title>probe</title><canvas id="c"></canvas>` }, sessionId);
  await waitFor(sessionId, "document.readyState === 'complete'", 10000);
  webglProbe = await evaluate(sessionId, `(() => {
    const canvas = document.querySelector("canvas");
    let context = null;
    let error = null;
    try { context = canvas.getContext("webgl2"); } catch (caught) { error = String(caught); }
    if (!context) return { available: false, error };
    const debug = context.getExtension("WEBGL_debug_renderer_info");
    const gl = (name) => { try { return context.getParameter(name); } catch { return null; } };
    const type = gl(context.VERSION);
    const vendor = gl(debug ? debug.UNMASKED_VENDOR_WEBGL : context.VENDOR);
    const renderer = gl(debug ? debug.UNMASKED_RENDERER_WEBGL : context.RENDERER);
    const maxTexture = gl(context.MAX_TEXTURE_SIZE);
    const maxAniso = (() => { const ext = context.getExtension("EXT_texture_filter_anisotropic"); return ext ? gl(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT) : null; })();
    const halfFloat = Boolean(context.getExtension("EXT_color_buffer_half_float"));
    return { available: true, type, vendor, renderer, maxTexture, maxAniso, halfFloat };
  })()`);
  const asset = "./assets/hero_fighter_textured.glb";
  await cdp("Page.navigate", { url: `${baseUrl}/spike/three-test/index.html?asset=${asset}&durationMs=4000` }, sessionId);
  const waitMs = Number(process.env.SPIKE_WAIT_MS ?? "20000");
  const startedAt = Date.now();
  try {
    await waitFor(sessionId, `(document.documentElement?.dataset.spikeReady === "true" || Boolean(document.documentElement?.dataset.spikeError))`, waitMs);
  } catch {
    // navigation can replace the execution context while polling; the retry below reads the final state
  }
  await new Promise((resolveWait) => setTimeout(resolveWait, 250));
  const ready = await waitFor(sessionId, `(document.documentElement?.dataset.spikeReady === "true" || Boolean(document.documentElement?.dataset.spikeError))`, Math.max(0, waitMs - (Date.now() - startedAt)));
  const errorText = ready ? await evaluate(sessionId, "document.documentElement?.dataset.spikeError || null") : null;
  if (!ready || errorText) {
    const pageErrors = protocolEvents.filter((event) => event.sessionId === sessionId && event.method === "Runtime.exceptionThrown").map((event) => event.params.exceptionDetails?.exception?.description ?? event.params.exceptionDetails?.text ?? "unknown error");
    results.push({ error: errorText ?? "spike page did not become ready", pageErrors, panel: await evaluate(sessionId, "document.getElementById('spike-panel')?.textContent ?? ''") });
  } else {
    const pageErrors = protocolEvents.filter((event) => event.sessionId === sessionId && event.method === "Runtime.exceptionThrown").map((event) => event.params.exceptionDetails?.exception?.description ?? event.params.exceptionDetails?.text ?? "unknown error");
    const report = JSON.parse(await evaluate(sessionId, "document.getElementById('spike-panel').textContent"));
    const resources = JSON.parse(await evaluate(sessionId, `JSON.stringify(performance.getEntriesByType('resource').map((entry) => ({ name: entry.name.replace(location.origin, ''), encoded: Math.round(entry.encodedBodySize), decoded: Math.round(entry.decodedBodySize), duration: Math.round(entry.duration) })))`));
    try {
      const shot = await cdp("Page.captureScreenshot", { format: "png" }, sessionId);
      await writeFile(join(outDir, `hero_fighter_textured${throttled ? "-throttled" : ""}.png`), Buffer.from(shot.data, "base64"));
    } catch {
      // screenshot support is optional in headless shell
    }
    const transfer = resources.filter((entry) => !entry.name.endsWith(".map"));
    results.push({
      ...report,
      pageErrors,
      throttled,
      networkProfile: throttled ? "CDP cellular4g 1.6 Mbps down / 750 kbps up / 150 ms RTT + 4x CPU throttle" : "loopback, no throttle",
      totalEncodedBodyBytes: transfer.reduce((sum, entry) => sum + entry.encoded, 0),
      resources: transfer,
    });
  }
} finally {
  await cdp("Target.closeTarget", { targetId }).catch(() => {});
  socket.close();
  browser.kill("SIGTERM");
  await new Promise((resolveExit) => browser.once("exit", resolveExit));
  server.close();
}
console.log(JSON.stringify({ browser: chromePath, measuredAt: new Date().toISOString(), webglProbe, results }, null, 2));
process.exit(0);
