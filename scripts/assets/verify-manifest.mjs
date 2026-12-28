// Local, network-free verification of public/assets/manifest.json (A5 Step 1).
// Usage: node scripts/assets/verify-manifest.mjs
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const manifest = JSON.parse(readFileSync('public/assets/manifest.json', 'utf8'));
const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const source = readFileSync(manifest.source.path);
if (sha(source) !== manifest.source.sha256 || source.length !== manifest.source.bytes) throw new Error('source mismatch');
let totalRaw = 0;
for (const asset of manifest.assets) {
  const buf = readFileSync(asset.path);
  totalRaw += buf.length;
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
    if (!(gltf.extensionsRequired || []).includes(ext)) throw new Error(`${asset.id}: missing required extension ${ext}`);
  }
  if ((gltf.images || []).length !== 3) throw new Error(`${asset.id}: expected 3 embedded PNG textures`);
  if ((gltf.materials || []).length !== 1) throw new Error(`${asset.id}: expected 1 material`);
}
if (totalRaw !== manifest.totals.rawBytes || totalRaw > 3_000_000 || !manifest.totals.allWithinBudgets) throw new Error('totals mismatch / over budget');
console.log(`A5 manifest verified: ${manifest.assets.length} LODs, ${totalRaw} B raw total, all ceilings pass`);
