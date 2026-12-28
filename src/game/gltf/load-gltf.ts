import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";

export interface LoadedGltf {
  readonly gltf: GLTF;
  readonly bytes: number;
  readonly loadMs: number;
  readonly url: string;
  readonly startedAt: number;
  readonly endedAt: number;
}

export interface LoadGltfOptions {
  readonly onProgress?: (loaded: number, total: number) => void;
  readonly maxTextureSize?: number;
  readonly disposeAfterMeasure?: boolean;
}

export async function loadGltf(url: string, options: LoadGltfOptions = {}): Promise<LoadedGltf> {
  const started = performance.now();
  const loader = new GLTFLoader();
  // Self-hosted r188 decoder bundled by Vite; required for EXT_meshopt_compression + KHR_mesh_quantization assets.
  loader.setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync(url, options.onProgress ? (event) => options.onProgress?.(event.loaded, event.total) : undefined);
  const endedAt = performance.now();
  const loadMs = endedAt - started;
  const bytes = responseBytes(url);
  if (options.maxTextureSize) clampTextureSize(gltf.scene, options.maxTextureSize);
  return { gltf, bytes, loadMs, url, startedAt: started, endedAt };
}

function responseBytes(url: string): number {
  const entries = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
  const entry = entries.find((candidate) => candidate.name.endsWith(url.replace(/^\.?\//, "")));
  return entry?.encodedBodySize ?? entry?.transferSize ?? 0;
}

export function clampTextureSize(root: THREE.Object3D, maxSize: number): void {
  root.traverse((node) => {
    const material = (node as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    if (!material) return;
    const materials = Array.isArray(material) ? material : [material];
    for (const item of materials) {
      for (const value of Object.values(item)) {
        if (value instanceof THREE.Texture && value.image) {
          const image = value.image as { width?: number; height?: number };
          if ((image.width ?? 0) > maxSize || (image.height ?? 0) > maxSize) {
            value.minFilter = THREE.LinearMipmapLinearFilter;
            value.magFilter = THREE.LinearFilter;
            value.needsUpdate = true;
          }
        }
      }
    }
  });
}

export function countScene(stats: { meshes: number; materials: number; textures: number; triangles: number; bones: number; skinnedMeshes: number; animations: number }, scene: THREE.Object3D): void {
  scene.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (mesh.isMesh) {
      stats.meshes += 1;
      const geometry = mesh.geometry as THREE.BufferGeometry | undefined;
      if (geometry) {
        const position = geometry.getAttribute("position");
        const index = geometry.getIndex();
        stats.triangles += index ? index.count / 3 : (position ? position.count / 3 : 0);
      }
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const material of materials) {
        stats.materials += 1;
        for (const value of Object.values(material)) {
          if (value instanceof THREE.Texture) stats.textures += 1;
        }
      }
      if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) stats.skinnedMeshes += 1;
    }
    if ((node as THREE.Bone).isBone) stats.bones += 1;
  });
}

export function summarizeGltf(gltf: GLTF): { readonly meshes: number; readonly materials: number; readonly textures: number; readonly triangles: number; readonly bones: number; readonly skinnedMeshes: number; readonly animations: number; readonly images: string[] } {
  const stats = { meshes: 0, materials: 0, textures: 0, triangles: 0, bones: 0, skinnedMeshes: 0, animations: gltf.animations.length, images: [] as string[] };
  countScene(stats, gltf.scene);
  return stats;
}

export function disposeScene(scene: THREE.Object3D): void {
  scene.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry?.dispose();
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of materials) {
      for (const value of Object.values(material)) {
        if (value instanceof THREE.Texture) value.dispose();
      }
      material.dispose();
    }
  });
}
