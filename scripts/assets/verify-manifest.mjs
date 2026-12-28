// Local, network-free verification of public/assets/manifest.json (A5 pipeline).
// Covers hero LOD0/1/2 (Step 1) and Tier 1 crypt enemy/guardian archetype LOD0/LOD1.
// Usage: node scripts/assets/verify-manifest.mjs
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const HERO_SOURCE_PATH = 'assets/source/hero_fighter_textured.glb';
const HERO_SOURCE_SHA256 = '7a7022a35a32781648c63aed8c005a8fd99eec15591d75cc0aca9a8fb07638e3';
const TOTAL_HERO_MAX_RAW_BYTES = 3_000_000;
const PUBLIC_ASSETS_MAX_RAW_BYTES = 3_500_000;
const SINGLE_MAX_RAW_BYTES = 2_000_000;
const SINGLE_MAX_GZIP_BYTES = 1_500_000;
const REQUIRED_EXTENSIONS = ['EXT_meshopt_compression', 'KHR_mesh_quantization'];

const manifest = JSON.parse(readFileSync('public/assets/manifest.json', 'utf8'));
const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const canon = (value) => {
  if (Array.isArray(value)) return `[${value.map(canon).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canon(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
};
function readGlb(file) {
  const buf = readFileSync(file);
  if (buf.readUInt32LE(0) !== 0x46546c67 || buf.readUInt32LE(4) !== 2) throw new Error(`${file}: not a GLB v2`);
  const jsonLength = buf.readUInt32LE(12);
  return { buf, gltf: JSON.parse(buf.subarray(20, 20 + jsonLength).toString('utf8')) };
}
function glbCounts(gltf) {
  const accessors = gltf.accessors ?? [];
  let triangles = 0;
  let vertices = 0;
  for (const mesh of gltf.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      if (prim.mode !== undefined && prim.mode !== 4) continue;
      const pos = accessors[prim.attributes?.POSITION];
      if (pos) vertices += pos.count ?? 0;
      triangles += prim.indices !== undefined ? Math.floor((accessors[prim.indices]?.count ?? 0) / 3) : Math.floor((pos?.count ?? 0) / 3);
    }
  }
  return { triangles, vertices };
}

if (manifest.schema !== 'towerrpg.asset-manifest/v1') throw new Error(`unexpected schema ${manifest.schema}`);
if (!manifest.pipeline?.script || !existsSync(manifest.pipeline.script)) throw new Error('hero pipeline script missing');
if (!manifest.archetypePipeline?.script || !existsSync(manifest.archetypePipeline.script)) throw new Error('archetype pipeline script missing');
if (!existsSync('scripts/assets/verify-manifest.mjs')) throw new Error('manifest verifier missing');
if (manifest.source.path !== HERO_SOURCE_PATH) throw new Error(`source.path ${manifest.source.path} != ${HERO_SOURCE_PATH}`);
if (manifest.source.runtimeShipped !== false) throw new Error('source.runtimeShipped must be false');
const heroSource = readFileSync(manifest.source.path);
if (heroSource.length !== manifest.source.bytes) throw new Error('hero source bytes mismatch');
if (sha(heroSource) !== manifest.source.sha256 || sha(heroSource) !== HERO_SOURCE_SHA256) throw new Error('hero source sha256 mismatch');

const sources = new Map();
sources.set(manifest.source.sha256, { descriptor: manifest.source, gltf: readGlb(manifest.source.path).gltf, kind: 'hero' });
if (!manifest.archetypeSources || Object.keys(manifest.archetypeSources).length === 0) throw new Error('archetypeSources missing');
const archetypeSourceMeta = new Map();
for (const [model, source] of Object.entries(manifest.archetypeSources)) {
  if (!source.path.startsWith('assets/source/')) throw new Error(`${model}: source must live under assets/source/`);
  if (source.runtimeShipped !== false) throw new Error(`${model}: runtimeShipped must be false`);
  if (!source.canonicalPackagePath) throw new Error(`${model}: canonicalPackagePath missing`);
  if (!existsSync(source.path)) throw new Error(`${model}: source file missing at ${source.path}`);
  const buf = readFileSync(source.path);
  if (buf.length !== source.bytes) throw new Error(`${model}: source bytes mismatch`);
  if (sha(buf) !== source.sha256) throw new Error(`${model}: source sha256 mismatch`);
  const gltf = readGlb(source.path).gltf;
  const counts = glbCounts(gltf);
  if (counts.triangles !== source.triangles || counts.vertices !== source.vertices) throw new Error(`${model}: source triangle/vertex mismatch`);
  if ((gltf.meshes ?? []).length !== source.meshes || (gltf.materials ?? []).length !== source.materials || (gltf.images ?? []).length !== source.textures) {
    throw new Error(`${model}: source mesh/material/texture count mismatch`);
  }
  sources.set(source.sha256, { descriptor: source, gltf, kind: 'archetype' });
  archetypeSourceMeta.set(model, { source, gltf });
}

let totalRaw = 0;
let totalGzip = 0;
let totalTriangles = 0;
let totalVertices = 0;
const roleTotals = { hero: { raw: 0, assets: 0 }, archetype: { raw: 0, assets: 0 } };
for (const asset of manifest.assets) {
  const { buf, gltf } = readGlb(asset.path);
  totalRaw += buf.length;
  totalGzip += asset.gzipBytes;
  totalTriangles += asset.triangles;
  totalVertices += asset.vertices;
  if (buf.length !== asset.bytes) throw new Error(`${asset.id}: bytes mismatch`);
  if (sha(buf) !== asset.sha256) throw new Error(`${asset.id}: sha256 mismatch`);
  if (!asset.sourceSha256 || !sources.has(asset.sourceSha256)) throw new Error(`${asset.id}: sourceSha256 not declared in manifest sources`);
  if (asset.role === 'hero') {
    if (asset.sourceSha256 !== manifest.source.sha256) throw new Error(`${asset.id}: hero sourceSha256 mismatch`);
    roleTotals.hero.raw += buf.length;
    roleTotals.hero.assets += 1;
  } else {
    const meta = archetypeSourceMeta.get(asset.model);
    if (!meta) throw new Error(`${asset.id}: archetype model ${asset.model} has no source descriptor`);
    if (asset.sourceSha256 !== meta.source.sha256) throw new Error(`${asset.id}: archetype sourceSha256 mismatch`);
    if (asset.archetype !== (asset.role === 'enemy' ? 'crypt' : 'guardian')) throw new Error(`${asset.id}: unexpected archetype mapping`);
    roleTotals.archetype.raw += buf.length;
    roleTotals.archetype.assets += 1;
  }
  const gzipBytes = execFileSync('gzip', ['-9', '-c', asset.path]).length;
  if (gzipBytes !== asset.gzipBytes) throw new Error(`${asset.id}: gzip -9 bytes ${gzipBytes} != ${asset.gzipBytes}`);
  const ceilings = asset.budget?.ceilings;
  if (!ceilings) throw new Error(`${asset.id}: missing ceilings`);
  if (asset.triangles > ceilings.triangles || asset.vertices > ceilings.vertices || asset.bytes > ceilings.rawBytes || gzipBytes > ceilings.gzipBytes) throw new Error(`${asset.id}: budget ceiling exceeded`);
  if (asset.budget.verdict !== 'pass') throw new Error(`${asset.id}: verdict not pass`);
  if (asset.budget.measured.triangles !== asset.triangles || asset.budget.measured.vertices !== asset.vertices || asset.budget.measured.rawBytes !== asset.bytes || asset.budget.measured.gzipBytes !== asset.gzipBytes) throw new Error(`${asset.id}: measured block mismatch`);
  if (!Object.values(asset.budget.checks ?? {}).every(Boolean)) throw new Error(`${asset.id}: budget checks not all true`);
  if ((buf.length > SINGLE_MAX_RAW_BYTES || gzipBytes > SINGLE_MAX_GZIP_BYTES) && !asset.pmApproval?.note) throw new Error(`${asset.id}: over single-binary pm approval threshold without manifest note`);
  for (const ext of REQUIRED_EXTENSIONS) {
    if (!(gltf.extensionsUsed || []).includes(ext)) throw new Error(`${asset.id}: missing extensionsUsed ${ext}`);
    if (!(gltf.extensionsRequired || []).includes(ext)) throw new Error(`${asset.id}: missing required extension ${ext}`);
  }
  const counts = glbCounts(gltf);
  if (counts.triangles !== asset.triangles || counts.vertices !== asset.vertices) throw new Error(`${asset.id}: triangle/vertex counts mismatch GLB`);
  if (asset.role === 'hero') {
    if ((gltf.images || []).length !== 3) throw new Error(`${asset.id}: expected 3 embedded PNG textures`);
    if ((gltf.textures || []).length !== 3) throw new Error(`${asset.id}: expected 3 texture slots`);
    if ((gltf.materials || []).length !== 1 || gltf.materials[0].name !== 'Default') throw new Error(`${asset.id}: expected 1 material named Default`);
  } else {
    const { source, gltf: srcGltf } = archetypeSourceMeta.get(asset.model);
    if ((gltf.images || []).length !== 0 || (gltf.textures || []).length !== 0 || asset.textures !== 0) throw new Error(`${asset.id}: archetype should have no textures`);
    if ((gltf.meshes || []).length !== source.meshes || asset.meshes !== source.meshes) throw new Error(`${asset.id}: mesh count changed`);
    if ((gltf.materials || []).length !== source.materials || asset.materials !== source.materials) throw new Error(`${asset.id}: material count changed`);
    if (canon(gltf.materials) !== canon(srcGltf.materials)) throw new Error(`${asset.id}: PBR material values changed from source`);
    if (canon((gltf.nodes || []).map((node) => node.name)) !== canon((srcGltf.nodes || []).map((node) => node.name))) throw new Error(`${asset.id}: node hierarchy names changed`);
    const slots = (json) => json.meshes.map((mesh) => ({ name: mesh.name, materials: mesh.primitives.map((prim) => prim.material) }));
    if (canon(slots(gltf)) !== canon(slots(srcGltf))) throw new Error(`${asset.id}: mesh/material slots changed`);
    let prims = 0;
    for (const mesh of gltf.meshes) {
      for (const prim of mesh.primitives) {
        prims += 1;
        if (!prim.attributes?.POSITION || !prim.attributes?.NORMAL) throw new Error(`${asset.id}: missing POSITION/NORMAL`);
        if (prim.attributes?.TEXCOORD_0 !== undefined) throw new Error(`${asset.id}: unexpected TEXCOORD_0`);
      }
    }
    if (prims !== source.meshes) throw new Error(`${asset.id}: primitive count mismatch`);
  }
  if (asset.qa) {
    for (const key of ['sideBySide', 'diffHeatmap', 'metricsJson']) {
      const target = asset.qa[key];
      if (!target) throw new Error(`${asset.id}: missing QA artifact path ${key}`);
      if (target.startsWith('agents/')) continue;
      if (!existsSync(target)) throw new Error(`${asset.id}: missing QA artifact ${key}=${target}`);
    }
  }
}

const expectedFiles = ['manifest.json', ...manifest.assets.map((asset) => asset.path.replace('public/assets/', ''))].sort();
const actualFiles = readdirSync('public/assets').sort();
if (JSON.stringify(actualFiles) !== JSON.stringify(expectedFiles)) throw new Error(`unexpected public/assets contents: ${actualFiles.join(', ')}`);
if (existsSync('public/assets/hero_fighter_textured.glb')) throw new Error('34 MB hero source shipped from public/assets');
const publicRawBytes = actualFiles.reduce((sum, file) => sum + statSync(join('public/assets', file)).size, 0);
if (publicRawBytes > PUBLIC_ASSETS_MAX_RAW_BYTES) throw new Error(`public/assets raw ${publicRawBytes} > ${PUBLIC_ASSETS_MAX_RAW_BYTES}`);
if (totalRaw !== manifest.totals.rawBytes || totalRaw > manifest.budgetPolicy.totalNewRuntimeRawBytesMax) throw new Error('totals raw mismatch / over total runtime budget');
if (roleTotals.hero.raw !== manifest.totals.hero.rawBytes || roleTotals.hero.raw > manifest.budgetPolicy.totalNewProductionHeroRawBytesMax || roleTotals.hero.raw > TOTAL_HERO_MAX_RAW_BYTES) throw new Error('hero raw total mismatch / over budget');
if (roleTotals.archetype.raw !== manifest.totals.archetypes.rawBytes || roleTotals.archetype.raw > manifest.budgetPolicy.totalNewProductionArchetypeRawBytesMax) throw new Error('archetype raw total mismatch / over budget');
if (manifest.totals.rawBytes !== manifest.totals.hero.rawBytes + manifest.totals.archetypes.rawBytes) throw new Error('totals split mismatch');
if (totalGzip !== manifest.totals.gzipBytes || totalTriangles !== manifest.totals.triangles || totalVertices !== manifest.totals.vertices) throw new Error('totals mismatch');
if (manifest.totals.assets !== manifest.assets.length) throw new Error('totals asset count mismatch');
if (!manifest.totals.allWithinBudgets || !manifest.totals.within3MBRawBudget || !manifest.totals.archetypesWithin1MBRawBudget) throw new Error('totals budget flags not set');
if (manifest.totals.anySingleAssetNeedsPmApproval !== manifest.assets.some((a) => a.bytes > SINGLE_MAX_RAW_BYTES || a.gzipBytes > SINGLE_MAX_GZIP_BYTES)) throw new Error('totals anySingleAssetNeedsPmApproval mismatch');
for (const [model, qa] of Object.entries(manifest.archetypeQa?.sideBySide ?? {})) {
  if (!existsSync(qa) || !existsSync(manifest.archetypeQa.diffHeatmap[model]) || !existsSync(manifest.archetypeQa.metricsJson)) throw new Error(`archetype QA artifact missing for ${model}`);
}
console.log(`A5 manifest verified: ${manifest.assets.length} LODs (${roleTotals.hero.assets} hero + ${roleTotals.archetype.assets} archetype), ${totalRaw} B raw total, ${totalGzip} B gzip -9, all ceilings pass; public/assets ships only manifest + LODs (${publicRawBytes} B)`);
