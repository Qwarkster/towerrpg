#!/usr/bin/env node
// Deterministic TowerRPG LOD build wrapper for the landed A5 pipeline.
// Rebuilds:
//   - public/assets/hero_fighter.lod{0,1,2}.meshopt.glb from
//     assets/source/hero_fighter_textured.glb via scripts/assets/build-hero-lods.mjs
//   - public/assets/enemy_bonewalker.lod{0,1}.meshopt.glb and
//     public/assets/boss_spire_warden.lod{0,1}.meshopt.glb from the Package B
//     archetype sources under assets/source/ via scripts/assets/build-model-lods.mjs
// (merge-by-position + UV-seam-preserving / small-primitive-preserving meshoptimizer
//  decimation + crease-60 normals + meshopt level high), then verifies
// public/assets/manifest.json. Requires Node >= 20.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const argValue = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};

const SOURCES = {
  hero_fighter: {
    sha256: "7a7022a35a32781648c63aed8c005a8fd99eec15591d75cc0aca9a8fb07638e3",
    defaultPath: "assets/source/hero_fighter_textured.glb",
  },
  enemy_bonewalker: {
    sha256: "32cc36e3f52ead82c42b36df9bff716ee250144d4d0270027bc102290c539fa0",
    defaultPath: "assets/source/enemy_bonewalker.glb",
  },
  boss_spire_warden: {
    sha256: "eb37079f3cb49db673e3a156a7463ad94e803153714a114f9de81c4f376d5b72",
    defaultPath: "assets/source/boss_spire_warden.glb",
  },
};

const HERO_LODS = [
  { lod: 0, targetTris: 78000 },
  { lod: 1, targetTris: 31500 },
  { lod: 2, targetTris: 15000 },
];
const ARCHETYPE_LODS = {
  enemy_bonewalker: [
    { lod: 0, targetTris: 60000 },
    { lod: 1, targetTris: 16000 },
  ],
  boss_spire_warden: [
    { lod: 0, targetTris: 64000 },
    { lod: 1, targetTris: 20000 },
  ],
};

const major = Number(process.versions.node.split(".")[0]);
if (major < 20) throw new Error(`build-assets requires Node >= 20 (running ${process.versions.node})`);

const sourceRel = argValue("--source") ?? SOURCES.hero_fighter.defaultPath;
const outDirRel = argValue("--out-dir") ?? "public";

function verifySource(relPath, expectedSha256) {
  const sourcePath = resolve(root, relPath);
  const actual = createHash("sha256").update(readFileSync(sourcePath)).digest("hex");
  if (actual !== expectedSha256) throw new Error(`source sha256 mismatch for ${relPath}: ${actual} != ${expectedSha256}`);
  return sourcePath;
}

function parseReport(stdout) {
  const line = stdout.trim().split("\n").reverse().find((candidate) => candidate.startsWith("{"));
  if (!line) throw new Error("build script did not emit a JSON report line");
  return JSON.parse(line);
}

// 1) Hero LODs (single textured mesh; existing Step 1 pipeline unchanged).
const heroSourcePath = verifySource(sourceRel, SOURCES.hero_fighter.sha256);
const heroBuildScript = resolve(root, "scripts/assets/build-hero-lods.mjs");
for (const { lod, targetTris } of HERO_LODS) {
  const outPath = resolve(root, outDirRel, `assets/hero_fighter.lod${lod}.meshopt.glb`);
  mkdirSync(dirname(outPath), { recursive: true });
  const stdout = execFileSync(
    process.execPath,
    [heroBuildScript, heroSourcePath, outPath, String(targetTris), "--normal=crease", "--angle=60", "--uvweight=0.05", "--level=high"],
    { cwd: root, encoding: "utf8" },
  );
  const report = parseReport(stdout);
  console.log(`hero_fighter LOD${lod}: ${report.triangles} tris / ${report.vertices} verts / ${report.bytes} B raw / ${report.sha256}`);
}

// 2) Tier 1 archetype LODs (multi-body CAD assemblies; proportional per-primitive budget).
const modelBuildScript = resolve(root, "scripts/assets/build-model-lods.mjs");
for (const [model, lods] of Object.entries(ARCHETYPE_LODS)) {
  const sourcePath = verifySource(SOURCES[model].defaultPath, SOURCES[model].sha256);
  for (const { lod, targetTris } of lods) {
    const outPath = resolve(root, outDirRel, `assets/${model}.lod${lod}.meshopt.glb`);
    mkdirSync(dirname(outPath), { recursive: true });
    const stdout = execFileSync(
      process.execPath,
      [modelBuildScript, sourcePath, outPath, String(targetTris), "--normal=crease", "--angle=60", "--level=high"],
      { cwd: root, encoding: "utf8" },
    );
    const report = parseReport(stdout);
    console.log(`${model} LOD${lod}: ${report.triangles} tris / ${report.vertices} verts / ${report.bytes} B raw / ${report.sha256}`);
  }
}

if (outDirRel === "public") {
  execFileSync(process.execPath, [resolve(root, "scripts/assets/verify-manifest.mjs")], { cwd: root, stdio: "inherit" });
  console.log("Deterministic LOD build confirmed against public/assets/manifest.json");
} else {
  console.log(`Wrote LODs to ${outDirRel}; skipped manifest verification for non-default --out-dir`);
}
