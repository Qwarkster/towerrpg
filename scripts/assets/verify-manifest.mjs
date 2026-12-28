// Local, network-free verification of public/assets/manifest.json (A5 Step 1/2).
// Usage: node scripts/assets/verify-manifest.mjs
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const SOURCE_PATH = 'assets/source/hero_fighter_textured.glb';
const SOURCE_SHA256 = '7a7022a35a32781648c63aed8c005a8fd99eec15591d75cc0aca9a8fb07638e3';
const TOTAL_HERO_MAX_RAW_BYTES = 3_000_000;
const PUBLIC_ASSETS_MAX_RAW_BYTES = 3_500_000;

const manifest = JSON.parse(readFileSync('public/assets/manifest.json', 'utf8'));
const sha = (buf) => createHash('sha256').update(buf).digest('hex');
if (manifest.schema !== 'towerrpg.asset-manifest/v1') throw new Error(`unexpected schema ${manifest.schema}`);
if (manifest.source.path !== SOURCE_PATH) throw new Error(`source.path ${manifest.source.path} != ${SOURCE_PATH}`);
if (manifest.source.runtimeShipped !== false) throw new Error('source.runtimeShipped must be false');
const source = readFileSync(manifest.source.path);
if (source.length !== manifest.source.bytes) throw new Error('source bytes mismatch');
if (sha(source) !== manifest.source.sha256 || sha(source) !== SOURCE_SHA256) throw new Error('source sha256 mismatch');
let totalRaw = 0;
let totalGzip = 0;
let totalTriangles = 0;
let totalVertices = 0;
for (const asset of manifest.assets) {
  const buf = readFileSync(asset.path);
  totalRaw += buf.length;
  totalGzip += asset.gzipBytes;
  totalTriangles += asset.triangles;
  totalVertices += asset.vertices;
  if (buf.length !== asset.bytes) throw new Error(`${asset.id}: bytes mismatch`);
  if (sha(buf) !== asset.sha256) throw new Error(`${asset.id}: sha256 mismatch`);
  if (asset.sourceSha256 !== manifest.source.sha256) throw new Error(`${asset.id}: sourceSha256 mismatch`);
  const gzipBytes = execFileSync('gzip', ['-9', '-c', asset.path]).length;
  if (gzipBytes !== asset.gzipBytes) throw new Error(`${asset.id}: gzip -9 bytes ${gzipBytes} != ${asset.gzipBytes}`);
  const c = asset.budget.ceilings;
  if (asset.triangles > c.triangles || asset.vertices > c.vertices || asset.bytes > c.rawBytes || gzipBytes > c.gzipBytes) throw new Error(`${asset.id}: budget ceiling exceeded`);
  if (asset.budget.verdict !== 'pass') throw new Error(`${asset.id}: verdict not pass`);
  const jsonLength = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLength).toString('utf8'));
  for (const ext of ['EXT_meshopt_compression', 'KHR_mesh_quantization']) {
    if (!(gltf.extensionsUsed || []).includes(ext)) throw new Error(`${asset.id}: missing extensionsUsed ${ext}`);
    if (!(gltf.extensionsRequired || []).includes(ext)) throw new Error(`${asset.id}: missing required extension ${ext}`);
  }
  if ((gltf.images || []).length !== 3) throw new Error(`${asset.id}: expected 3 embedded PNG textures`);
  if ((gltf.textures || []).length !== 3) throw new Error(`${asset.id}: expected 3 texture slots`);
  if ((gltf.materials || []).length !== 1 || gltf.materials[0].name !== 'Default') throw new Error(`${asset.id}: expected 1 material named Default`);
}
const expectedFiles = ['manifest.json', ...manifest.assets.map((asset) => asset.path.replace('public/assets/', ''))].sort();
const actualFiles = readdirSync('public/assets').sort();
if (JSON.stringify(actualFiles) !== JSON.stringify(expectedFiles)) throw new Error(`unexpected public/assets contents: ${actualFiles.join(', ')}`);
if (existsSync('public/assets/hero_fighter_textured.glb')) throw new Error('34 MB source shipped from public/assets');
const publicRawBytes = actualFiles.reduce((sum, file) => sum + statSync(join('public/assets', file)).size, 0);
if (publicRawBytes > PUBLIC_ASSETS_MAX_RAW_BYTES) throw new Error(`public/assets raw ${publicRawBytes} > ${PUBLIC_ASSETS_MAX_RAW_BYTES}`);
if (totalRaw !== manifest.totals.rawBytes || totalRaw > TOTAL_HERO_MAX_RAW_BYTES || totalRaw > manifest.budgetPolicy.totalNewProductionHeroRawBytesMax) throw new Error('totals raw mismatch / over budget');
if (totalGzip !== manifest.totals.gzipBytes || totalTriangles !== manifest.totals.triangles || totalVertices !== manifest.totals.vertices) throw new Error('totals mismatch');
if (!manifest.totals.allWithinBudgets || !manifest.totals.within3MBRawBudget) throw new Error('totals budget flags not set');
console.log(`A5 manifest verified: ${manifest.assets.length} LODs, ${totalRaw} B raw total, ${totalGzip} B gzip -9, all ceilings pass; public/assets ships only manifest + LODs (${publicRawBytes} B)`);
