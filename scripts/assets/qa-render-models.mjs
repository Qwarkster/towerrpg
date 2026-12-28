// Headless Three.js r188 WebGL2 visual QA renderer + numeric metrics for TowerRPG LOD derivatives.
// Mirrors the hero LOD QA method (identical camera/lights/material per source and derivative,
// 5 views at 640x800, fg MAE / PSNR / silhouette IoU). Uses SwiftShader headless Chromium via
// playwright-core; DISPLAY/WAYLAND_DISPLAY are stripped so ANGLE uses headless ozone.
//
// Usage:
//   node scripts/assets/qa-render-models.mjs --out <dir> [--models enemy_bonewalker,boss_spire_warden]
import http from "node:http";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { createReadStream } from "node:fs";
import { extname, join, resolve } from "node:path";
import { inflateSync } from "node:zlib";
import { chromium } from "playwright-core";

const root = resolve(new URL("../..", import.meta.url).pathname);
const argValue = (name) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
};
const outDir = resolve(argValue("--out") ?? join(root, "docs/assets-qa/archetype-raw"));
const modelList = (argValue("--models") ?? "enemy_bonewalker,boss_spire_warden").split(",");
mkdirSync(outDir, { recursive: true });

const MODELS = {
  enemy_bonewalker: {
    source: "assets/source/enemy_bonewalker.glb",
    lods: { lod0: "public/assets/enemy_bonewalker.lod0.meshopt.glb", lod1: "public/assets/enemy_bonewalker.lod1.meshopt.glb" },
  },
  boss_spire_warden: {
    source: "assets/source/boss_spire_warden.glb",
    lods: { lod0: "public/assets/boss_spire_warden.lod0.meshopt.glb", lod1: "public/assets/boss_spire_warden.lod1.meshopt.glb" },
  },
};
const VIEWS = ["front", "threequarter", "side", "back", "closeup"];
const WIDTH = 640;
const HEIGHT = 800;
const BG = [27, 30, 38];

// --- Source GLB JSON parsing (world-space bbox from accessor min/max + node transforms) ---
function readGlbJson(file) {
  const buffer = readFileSync(file);
  const jsonLength = buffer.readUInt32LE(12);
  return JSON.parse(buffer.subarray(20, 20 + jsonLength).toString("utf8"));
}
function mat4(node) {
  const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1];
  const sx = node.scale?.[0] ?? 1, sy = node.scale?.[1] ?? 1, sz = node.scale?.[2] ?? 1;
  const tx = node.translation?.[0] ?? 0, ty = node.translation?.[1] ?? 0, tz = node.translation?.[2] ?? 0;
  return [
    (1 - 2 * (y * y + z * z)) * sx, (2 * (x * y + z * w)) * sx, (2 * (x * z - y * w)) * sx, 0,
    (2 * (x * y - z * w)) * sy, (1 - 2 * (x * x + z * z)) * sy, (2 * (y * z + x * w)) * sy, 0,
    (2 * (x * z + y * w)) * sz, (2 * (y * z - x * w)) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
}
const mulMat = (a, b) => {
  const out = new Array(16).fill(0);
  for (let c = 0; c < 4; c += 1) for (let r = 0; r < 4; r += 1) {
    let sum = 0;
    for (let k = 0; k < 4; k += 1) sum += a[k * 4 + r] * b[c * 4 + k];
    out[c * 4 + r] = sum;
  }
  return out;
};
const applyMat = (m, v) => [m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12], m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13], m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14]];
function sourceBounds(gltf) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const visit = (nodeIndex, parent) => {
    const node = gltf.nodes[nodeIndex];
    const world = mulMat(parent, mat4(node));
    if (node.mesh !== undefined) {
      for (const prim of gltf.meshes[node.mesh].primitives) {
        const pos = gltf.accessors[prim.attributes.POSITION];
        if (!pos?.min || !pos?.max) continue;
        for (const x of [pos.min[0], pos.max[0]]) for (const y of [pos.min[1], pos.max[1]]) for (const z of [pos.min[2], pos.max[2]]) {
          const p = applyMat(world, [x, y, z]);
          for (let i = 0; i < 3; i += 1) { min[i] = Math.min(min[i], p[i]); max[i] = Math.max(max[i], p[i]); }
        }
      }
    }
    for (const child of node.children ?? []) visit(child, world);
  };
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  for (const sceneRoot of gltf.scenes[gltf.scene ?? 0].nodes) visit(sceneRoot, identity);
  const center = min.map((value, i) => (value + max[i]) / 2);
  const size = min.map((value, i) => max[i] - value);
  return { min, max, center, size, height: size[1], maxDim: Math.max(...size) };
}

// --- Minimal PNG decode/encode (canvas RGBA 8-bit non-interlaced) ---
function decodePng(buffer) {
  let offset = 8;
  let width = 0, height = 0;
  const idat = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("ascii", offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") { width = data.readUInt32BE(0); height = data.readUInt32BE(4); }
    else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const bpp = 4;
  const stride = width * bpp;
  const pixels = new Uint8Array(width * height * bpp);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const row = new Uint8Array(stride);
    for (let x = 0; x < stride; x += 1) {
      const a = x >= bpp ? row[x - bpp] : 0;
      const b = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      let value = line[x];
      if (filter === 1) value += a;
      else if (filter === 2) value += b;
      else if (filter === 3) value += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        value += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      row[x] = value & 0xff;
    }
    pixels.set(row, y * stride);
    prev = row;
  }
  return { width, height, data: pixels };
}
function compareImages(orig, lod) {
  const { width, height } = orig;
  const pixels = width * height;
  const origFg = new Uint8Array(pixels);
  const lodFg = new Uint8Array(pixels);
  const isFg = (data, i) => Math.abs(data[i] - BG[0]) + Math.abs(data[i + 1] - BG[1]) + Math.abs(data[i + 2] - BG[2]) > 12;
  for (let p = 0; p < pixels; p += 1) {
    origFg[p] = isFg(orig.data, p * 4) ? 1 : 0;
    lodFg[p] = isFg(lod.data, p * 4) ? 1 : 0;
  }
  let origCount = 0, inter = 0, union = 0;
  for (let p = 0; p < pixels; p += 1) {
    origCount += origFg[p];
    if (origFg[p] && lodFg[p]) inter += 1;
    if (origFg[p] || lodFg[p]) union += 1;
  }
  let totalAbs = 0, fgAbs = 0, fgSq = 0, fgChannels = 0;
  const fgDiffs = [];
  for (let p = 0; p < pixels; p += 1) {
    const i = p * 4;
    let maxDiff = 0;
    for (let c = 0; c < 3; c += 1) {
      const diff = Math.abs(orig.data[i + c] - lod.data[i + c]);
      totalAbs += diff;
      if (origFg[p] || lodFg[p]) {
        fgAbs += diff;
        fgSq += diff * diff;
        fgChannels += 1;
        if (diff > maxDiff) maxDiff = diff;
      }
    }
    if (origFg[p] || lodFg[p]) fgDiffs.push(maxDiff);
  }
  fgDiffs.sort((a, b) => a - b);
  const p95 = fgDiffs.length ? fgDiffs[Math.min(fgDiffs.length - 1, Math.floor(fgDiffs.length * 0.95))] : 0;
  const mse = fgChannels ? fgSq / fgChannels : 0;
  const psnr = mse > 0 ? 10 * Math.log10((255 * 255) / mse) : 99;
  return {
    mae: Number((totalAbs / (pixels * 3)).toFixed(3)),
    fgMae: Number((fgChannels ? fgAbs / fgChannels : 0).toFixed(3)),
    p95FgDiff: Number(p95.toFixed(1)),
    psnr: Number(psnr.toFixed(2)),
    silhouetteIoU: Number((union ? inter / union : 1).toFixed(4)),
    fgPixels: origCount,
    unionPixels: union,
  };
}

// --- Static server: /qa/index.html + /qa/main.js inline, /three/* from node_modules, /asset/* from repo ---
const html = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#12141a}canvas{display:block}</style>
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script>
</head><body><canvas id="c"></canvas><script type="module" src="/qa/main.js"></script></body></html>`;
const mainJs = `
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
const params = new URLSearchParams(location.search);
const asset = params.get('asset');
const center = new THREE.Vector3(...params.get('center').split(',').map(Number));
const height = Number(params.get('height'));
const radius = Number(params.get('radius'));
const width = Number(params.get('w') ?? 640);
const heightPx = Number(params.get('h') ?? 800);
const canvas = document.getElementById('c');
canvas.width = width; canvas.height = heightPx;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true, alpha: false });
renderer.setPixelRatio(1); renderer.setSize(width, heightPx, false);
renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.NoToneMapping;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1b1e26);
scene.add(new THREE.AmbientLight(0xffffff, 0.55));
const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(140, 260, 220); scene.add(key);
const fill = new THREE.DirectionalLight(0x9fc4ff, 0.9); fill.position.set(-220, 80, -120); scene.add(fill);
const rim = new THREE.DirectionalLight(0xffd08a, 0.8); rim.position.set(-60, 180, -240); scene.add(rim);
const camera = new THREE.PerspectiveCamera(32, width / heightPx, 0.005, 50);
const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);
const gltf = await loader.loadAsync('/asset/' + asset);
scene.add(gltf.scene);
gltf.scene.updateMatrixWorld(true);
const stats = { triangles: 0, vertices: 0, meshes: 0, materials: 0, textures: 0, images: [], normalAttr: 0, uvOk: false };
const box = new THREE.Box3().setFromObject(gltf.scene);
const materialsSeen = new Set();
gltf.scene.traverse((node) => {
  if (!node.isMesh) return;
  stats.meshes++;
  const g = node.geometry; const idx = g.getIndex(); const pos = g.getAttribute('position'); const nrm = g.getAttribute('normal'); const uv = g.getAttribute('uv');
  stats.triangles += (idx ? idx.count : pos.count) / 3;
  stats.vertices += pos.count;
  if (nrm) stats.normalAttr++;
  if (uv) stats.uvOk = true;
  const mats = Array.isArray(node.material) ? node.material : [node.material];
  for (const m of mats) {
    materialsSeen.add(m);
    for (const slot of ['map', 'normalMap', 'aoMap', 'roughnessMap', 'metalnessMap', 'emissiveMap']) {
      const t = m[slot];
      if (t && t.image) { stats.textures++; stats.images.push({ slot, w: t.image.width, h: t.image.height }); }
    }
  }
});
stats.materials = materialsSeen.size;
stats.bbox = { min: box.min.toArray(), max: box.max.toArray() };
stats.size = box.getSize(new THREE.Vector3()).toArray();
stats.threeRevision = THREE.REVISION;
stats.meshoptDecoder = typeof MeshoptDecoder.decodeMeshopt === 'function' || typeof MeshoptDecoder.decodeGltfBuffer === 'function';
const views = {
  front: { yaw: 12, pitch: 6, radius, target: center.clone() },
  threequarter: { yaw: 42, pitch: 10, radius, target: center.clone() },
  side: { yaw: 90, pitch: 6, radius, target: center.clone() },
  back: { yaw: 192, pitch: 8, radius, target: center.clone() },
  closeup: { yaw: 24, pitch: 8, radius: radius * 0.46, target: new THREE.Vector3(center.x, center.y + height * 0.16, center.z) },
};
window.__renderView = (name) => {
  const v = views[name];
  const yaw = THREE.MathUtils.degToRad(v.yaw), pitch = THREE.MathUtils.degToRad(v.pitch);
  camera.position.set(v.target.x + v.radius * Math.cos(pitch) * Math.sin(yaw), v.target.y + v.radius * Math.sin(pitch), v.target.z + v.radius * Math.cos(pitch) * Math.cos(yaw));
  camera.lookAt(v.target); camera.updateProjectionMatrix();
  renderer.render(scene, camera);
  return canvas.toDataURL('image/png');
};
window.__stats = stats; window.__views = Object.keys(views); window.__ready = true;
`;

const mime = { ".html": "text/html", ".js": "text/javascript", ".glb": "model/gltf-binary", ".json": "application/json" };
const server = http.createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (pathname === "/qa/index.html") return res.writeHead(200, { "content-type": "text/html" }).end(html);
  if (pathname === "/qa/main.js") return res.writeHead(200, { "content-type": "text/javascript" }).end(mainJs);
  let file;
  if (pathname.startsWith("/three/")) file = join(root, "node_modules/three", pathname.slice("/three/".length));
  else if (pathname.startsWith("/asset/")) file = resolve(root, pathname.slice("/asset/".length));
  else return res.writeHead(404).end("not found");
  if (!file.startsWith(root)) return res.writeHead(403).end("forbidden");
  try {
    const info = statSync(file);
    if (!info.isFile()) throw new Error("not file");
    res.writeHead(200, { "content-type": mime[extname(file)] ?? "application/octet-stream", "content-length": info.size });
    createReadStream(file).pipe(res);
  } catch { res.writeHead(404).end("not found"); }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;
const cache = join(process.env.HOME ?? "", ".cache/ms-playwright");
const exe = existsSync(cache)
  ? `${cache}/${readdirSync(cache).filter((n) => n.startsWith("chromium_headless_shell")).sort().pop()}/chrome-linux/headless_shell`
  : undefined;
const env = { ...process.env }; delete env.DISPLAY; delete env.WAYLAND_DISPLAY;
const browser = await chromium.launch({
  executablePath: existsSync(exe) ? exe : undefined,
  headless: true,
  env,
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--ozone-platform=headless", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--mute-audio"],
});

const report = { three: "", method: "Three.js r188 GLTFLoader + meshopt decoder, SwiftShader WebGL2, identical camera/lights/material per source and derivative; 5 views at 640x800", views: VIEWS, assets: {}, metrics: {}, errors: [] };
for (const model of modelList) {
  const spec = MODELS[model];
  if (!spec) throw new Error(`unknown model ${model}`);
  const bounds = sourceBounds(readGlbJson(join(root, spec.source)));
  const radius = Number((bounds.maxDim * 2.7).toFixed(4));
  const variants = { original: spec.source, ...spec.lods };
  const images = {};
  for (const [variant, relPath] of Object.entries(variants)) {
    const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    await page.goto(`http://127.0.0.1:${port}/qa/index.html?asset=${encodeURIComponent(relPath)}&center=${bounds.center.map((v) => v.toFixed(5)).join(",")}&height=${bounds.height.toFixed(5)}&radius=${radius}&w=${WIDTH}&h=${HEIGHT}`);
    await page.waitForFunction("window.__ready === true", null, { timeout: 180000 });
    const stats = await page.evaluate(() => window.__stats);
    report.three = stats.threeRevision;
    images[variant] = {};
    for (const view of VIEWS) {
      const dataUrl = await page.evaluate((v) => window.__renderView(v), view);
      const png = Buffer.from(dataUrl.split(",")[1], "base64");
      const file = join(outDir, `${model}.${variant}.${view}.png`);
      writeFileSync(file, png);
      images[variant][view] = decodePng(png);
    }
    report.assets[`${model}.${variant}`] = { sourceBounds: bounds, radius, stats, errors, shots: Object.fromEntries(VIEWS.map((view) => [view, join(outDir, `${model}.${variant}.${view}.png`)])) };
    if (errors.length) report.errors.push({ model, variant, errors });
    await page.close();
  }
  report.metrics[model] = {};
  for (const variant of Object.keys(spec.lods)) {
    report.metrics[model][variant] = {};
    for (const view of VIEWS) report.metrics[model][variant][view] = compareImages(images.original[view], images[variant][view]);
  }
}
await browser.close();
server.close();
writeFileSync(join(outDir, "qa-report.json"), JSON.stringify(report, null, 2) + "\n");
const summary = { models: {} };
for (const [model, lods] of Object.entries(report.metrics)) {
  summary.models[model] = {};
  for (const [variant, views] of Object.entries(lods)) {
    const entries = Object.entries(views);
    summary.models[model][variant] = {
      worstSilhouetteIoU: Math.min(...entries.map(([, m]) => m.silhouetteIoU)),
      worstPsnrDb: Math.min(...entries.map(([, m]) => m.psnr)),
      worstFgMae: Math.max(...entries.map(([, m]) => m.fgMae)),
      p95FgDiffMax: Math.max(...entries.map(([, m]) => m.p95FgDiff)),
      errors: report.assets[`${model}.${variant}`].errors.length,
      triangles: report.assets[`${model}.${variant}`].stats.triangles,
      vertices: report.assets[`${model}.${variant}`].stats.vertices,
      bboxSize: report.assets[`${model}.${variant}`].stats.size,
    };
  }
}
console.log(JSON.stringify({ summary, errors: report.errors, report: join(outDir, "qa-report.json") }, null, 2));
