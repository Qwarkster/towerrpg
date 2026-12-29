#!/usr/bin/env node
// Reproducible payload arithmetic for the Phase 2 slice 7 performance re-measurement.
// Reads the built dist/, public/assets/manifest.json and the committed spike-browser
// JSON reports, then recomputes brotli q11 and `gzip -9 -c` bytes for the exact
// first-playable page responses and runtime LOD0 assets. Writes a JSON evidence file.
//
// Usage: node scripts/perf-payload-arithmetic.mjs [--out spike/three-test/results/payload-arithmetic-slice7.json]
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { brotliCompressSync, constants as zlibConstants } from "node:zlib";

const root = resolve(new URL("..", import.meta.url).pathname);
const args = process.argv.slice(2);
const argValue = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const outFile = resolve(root, argValue("--out") ?? "spike/three-test/results/payload-arithmetic-slice7.json");
const referencePath = join(root, "spike/three-test/results/reference-4g-three-r188.json");
const stressPath = join(root, "spike/three-test/results/stress-4g-three-r188.json");
const manifestPath = join(root, "public/assets/manifest.json");

const reference = JSON.parse(readFileSync(referencePath, "utf8"));
const stress = JSON.parse(readFileSync(stressPath, "utf8"));
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));

function measureDistPath(urlPath) {
  const relative = urlPath === "/" || urlPath === "/index.html" ? "index.html" : urlPath.replace(/^\//, "");
  const file = join(root, "dist", relative);
  if (!existsSync(file)) return { path: urlPath, distFile: relative, exists: false };
  const raw = readFileSync(file);
  const gzip9 = Number.parseInt(execFileSync("gzip", ["-9", "-c", file], { maxBuffer: 64 * 1024 * 1024 }).length.toString(), 10);
  const br11 = brotliCompressSync(raw, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 11 } }).length;
  return { path: urlPath, distFile: relative, exists: true, rawBytes: raw.length, gzip9Bytes: gzip9, brotli11Bytes: br11 };
}

const refCold = reference.runs.find((run) => run.kind === "cold");
if (!refCold) throw new Error("reference-4g JSON has no cold run");
const pageResources = [...new Set(refCold.resources.map((entry) => entry.name))];
const pageRows = ["/index.html", ...pageResources].map(measureDistPath);
const presentRows = pageRows.filter((row) => row.exists);
const total = (rows, key) => rows.reduce((sum, row) => sum + (row[key] ?? 0), 0);

const serverChosen = new Map();
for (const request of refCold.payload.serverRequests) {
  if (request.status === 200 && request.encodedBytes > 0 && !serverChosen.has(request.path)) serverChosen.set(request.path, request);
}
const pageServerLog = presentRows.map((row) => {
  const chosen = serverChosen.get(row.path);
  return {
    path: row.path,
    serverEncoding: chosen?.encoding ?? null,
    serverEncodedBytes: chosen?.encodedBytes ?? null,
    computedBrotli11Bytes: row.brotli11Bytes,
    matchesComputedBrotli: chosen?.encoding === "br" && chosen?.encodedBytes === row.brotli11Bytes,
  };
});
const missingFromDist = pageRows.filter((row) => !row.exists).map((row) => row.path);
const guest404Bytes = refCold.resources.find((entry) => entry.name === "/api/auth/guest")?.encodedBodySize ?? 0;

const runtimeAssets = manifest.assets.filter(
  (asset) => asset.lod === "LOD0" && (asset.role === "hero" || asset.role === "enemy" || asset.role === "guardian"),
);
const runtimeLod0Rows = runtimeAssets.map((asset) => {
  const urlPath = `/${asset.path.replace(/^public\//, "")}`;
  const measured = measureDistPath(urlPath);
  return {
    id: asset.id,
    path: urlPath,
    rawBytes: asset.bytes ?? asset.rawBytes,
    manifestGzipBytes: asset.gzipBytes,
    measuredRawBytes: measured.rawBytes ?? null,
    measuredGzip9Bytes: measured.gzip9Bytes ?? null,
    measuredBrotli11Bytes: measured.brotli11Bytes ?? null,
    sha256: asset.sha256,
    matchesManifest: measured.rawBytes === (asset.bytes ?? asset.rawBytes) && measured.gzip9Bytes === asset.gzipBytes,
  };
});

const assetsByRaw = [...manifest.assets].sort((a, b) => (b.bytes ?? b.rawBytes ?? 0) - (a.bytes ?? a.rawBytes ?? 0));
const assetsByGzip = [...manifest.assets].sort((a, b) => b.gzipBytes - a.gzipBytes);
const largeAssets = manifest.assets
  .filter((asset) => (asset.bytes ?? asset.rawBytes ?? 0) > 2_000_000 || asset.gzipBytes > 1_500_000)
  .map((asset) => asset.id);

const output = {
  schema: "towerrpg.payload-arithmetic/1",
  generatedAt: new Date().toISOString(),
  measuredSha: reference.commit,
  stressMeasuredSha: stress.commit,
  node: process.version,
  method: {
    brotli: "zlib.brotliCompressSync quality 11 (matches spike-browser server encoding)",
    gzip: "system `gzip -9 -c <file> | wc -c` (matches manifest/gate)",
    firstPlayableSet: "index.html document + the 10 page resource entries in the reference-4g cold run; /api/auth/guest is a 404 placeholder in the static-only spike harness (9 B identity), excluded from dist arithmetic",
  },
  sources: {
    reference: "spike/three-test/results/reference-4g-three-r188.json",
    stress: "spike/three-test/results/stress-4g-three-r188.json",
    manifest: "public/assets/manifest.json",
    dist: "npm run build on measured tree deed6e59b52eb2ec88cf44cd0c1722afca91bbc7 (runtime source identical to exit squash 8b90fcc2ab72faaf48062e06da99187ff66a05fe; rebuilding on 8b90fcc yields identical hashed chunks and bytes)",
  },
  firstPlayablePageResponses: {
    rows: pageRows,
    missingFromDist,
    guest404PlaceholderBytes: guest404Bytes,
    totalRawBytes: total(presentRows, "rawBytes"),
    totalGzip9Bytes: total(presentRows, "gzip9Bytes"),
    totalBrotli11Bytes: total(presentRows, "brotli11Bytes"),
    serverLogCheck: pageServerLog,
    serverLogChosenBrotliBytes: pageServerLog.reduce((sum, row) => sum + (row.serverEncodedBytes ?? 0), 0),
    matchesServerLog: pageServerLog.every((row) => row.matchesComputedBrotli),
  },
  runtimeLod0Trio: {
    rows: runtimeLod0Rows,
    totalRawBytes: runtimeLod0Rows.reduce((sum, row) => sum + (row.rawBytes ?? 0), 0),
    totalManifestGzip9Bytes: runtimeLod0Rows.reduce((sum, row) => sum + (row.manifestGzipBytes ?? 0), 0),
    totalGzip9Bytes: runtimeLod0Rows.reduce((sum, row) => sum + (row.measuredGzip9Bytes ?? 0), 0),
    totalBrotli11Bytes: runtimeLod0Rows.reduce((sum, row) => sum + (row.measuredBrotli11Bytes ?? 0), 0),
    allMatchManifest: runtimeLod0Rows.every((row) => row.matchesManifest),
  },
  manifestTotals: manifest.totals,
  singleAssetPolicy: {
    thresholdRawBytes: 2_000_000,
    thresholdGzipBytes: 1_500_000,
    anySingleAssetNeedsPmApproval: manifest.totals.anySingleAssetNeedsPmApproval,
    assetsOverThreshold: largeAssets,
    largestRaw: {
      id: assetsByRaw[0]?.id,
      rawBytes: assetsByRaw[0]?.bytes ?? assetsByRaw[0]?.rawBytes,
      gzipBytes: assetsByRaw[0]?.gzipBytes,
      sha256: assetsByRaw[0]?.sha256,
    },
    largestGzip: {
      id: assetsByGzip[0]?.id,
      rawBytes: assetsByGzip[0]?.bytes ?? assetsByGzip[0]?.rawBytes,
      gzipBytes: assetsByGzip[0]?.gzipBytes,
      sha256: assetsByGzip[0]?.sha256,
    },
  },
  harnessMeasured: {
    reference4g: {
      commit: reference.commit,
      coldFirstPlayableMs: reference.summary.cold.firstPlayableMs,
      warmFirstPlayableMs: reference.summary.warm.firstPlayableMs,
      coldPayloadEncodedBytes: reference.summary.cold.payloadEncodedBytes,
      warmPayloadEncodedBytes: reference.summary.warm.payloadEncodedBytes,
      verdict: reference.summary.a5?.verdict ?? null,
      rendererInfo: reference.summary.representativeSceneDrawCalls?.measuredRendererInfo ?? null,
    },
    stress4g: {
      commit: stress.commit,
      coldFirstPlayableMs: stress.summary.cold.firstPlayableMs,
      warmFirstPlayableMs: stress.summary.warm.firstPlayableMs,
      coldPayloadEncodedBytes: stress.summary.cold.payloadEncodedBytes,
      warmPayloadEncodedBytes: stress.summary.warm.payloadEncodedBytes,
      verdict: stress.summary.a5?.verdict ?? null,
      rendererInfo: stress.summary.representativeSceneDrawCalls?.measuredRendererInfo ?? null,
      coldPerRun: (stress.summary.a5?.cold ?? []).map((run) => ({
        firstPlayableMs: run.firstPlayableMs,
        payloadEncodedBytes: run.payloadEncodedBytes,
        payloadTargetPass: run.payloadTargetPass,
        payloadCeilingPass: run.payloadCeilingPass,
        timingPass: run.timingPass,
      })),
    },
  },
  swPrecacheServerLog: {
    note: "The PWA service worker (slice 3) installs and precaches the 22-file app shell in the background (all 7 GLBs, icons, manifest, shell). The spike server log includes those requests; firstPlayablePageResponses counts only the page's first-playable resource entries.",
    referenceColdRequests: refCold.payload.serverRequests.length,
    referenceColdServerEncodedBytes: refCold.payload.serverEncodedBytes,
    referenceColdServerRawBytes: refCold.payload.serverRawBytes,
    stressColdRequests: stress.runs.find((run) => run.kind === "cold")?.payload.serverRequests?.length ?? null,
    stressColdServerEncodedBytes: stress.runs.find((run) => run.kind === "cold")?.payload.serverEncodedBytes ?? null,
  },
};

mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, `${JSON.stringify(output, null, 2)}\n`);
process.stdout.write(
  `${JSON.stringify(
    {
      ok: output.firstPlayablePageResponses.matchesServerLog && output.runtimeLod0Trio.allMatchManifest,
      out: outFile,
      firstPlayable: {
        rawBytes: output.firstPlayablePageResponses.totalRawBytes,
        gzip9Bytes: output.firstPlayablePageResponses.totalGzip9Bytes,
        brotli11Bytes: output.firstPlayablePageResponses.totalBrotli11Bytes,
        matchesServerLog: output.firstPlayablePageResponses.matchesServerLog,
      },
      runtimeLod0Trio: output.runtimeLod0Trio,
      singleAssetPolicy: output.singleAssetPolicy,
    },
    null,
    2,
  )}\n`,
);
process.exit(output.firstPlayablePageResponses.matchesServerLog && output.runtimeLod0Trio.allMatchManifest ? 0 : 1);
