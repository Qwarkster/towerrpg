import * as THREE from "three";

/** Scene-graph inventory used for the A4 representative-scene budget note. */
export interface StageStats {
  /** Estimated draw calls: visible meshes x materials/groups (WebGLRenderer draw count). */
  readonly drawCalls: number;
  readonly meshes: number;
  readonly visibleMeshes: number;
  readonly triangles: number;
  readonly visibleTriangles: number;
  readonly textures: number;
  readonly points: number;
  readonly lights: number;
  readonly maxTextureDimension: number;
}

export function triangleCount(geometry: THREE.BufferGeometry): number {
  const index = geometry.getIndex();
  if (index) return Math.round(index.count / 3);
  const position = geometry.getAttribute("position");
  return position ? Math.round(position.count / 3) : 0;
}

function collectTextures(material: THREE.Material, textures: Set<THREE.Texture>): void {
  for (const value of Object.values(material)) {
    if (value instanceof THREE.Texture) textures.add(value);
  }
}

export function drawCallsForMesh(mesh: THREE.Mesh): number {
  // A single-material mesh is one draw call in WebGLRenderer regardless of geometry groups;
  // multi-material meshes draw one call per material/group.
  if (!Array.isArray(mesh.material)) return 1;
  const groups = mesh.geometry?.groups?.length ?? 0;
  return Math.max(1, Math.max(mesh.material.length, groups));
}

/**
 * Counts meshes/triangles/textures in a scene graph (visible and total) without needing a
 * WebGL context, so the representative stage can be budget-checked under node:test.
 */
export function collectStageStats(root: THREE.Object3D): StageStats {
  const textures = new Set<THREE.Texture>();
  let drawCalls = 0;
  let meshes = 0;
  let visibleMeshes = 0;
  let triangles = 0;
  let visibleTriangles = 0;
  let points = 0;
  let lights = 0;
  let maxTextureDimension = 0;

  const visit = (node: THREE.Object3D, parentVisible: boolean): void => {
    const visible = parentVisible && node.visible;
    if ((node as THREE.Light).isLight && visible) lights += 1;
    const pointCloud = node as THREE.Points;
    if (pointCloud.isPoints && visible) {
      points += 1;
      drawCalls += 1;
    }
    const line = node as THREE.Line;
    if (line.isLine && visible) drawCalls += 1;
    const mesh = node as THREE.Mesh;
    if (mesh.isMesh) {
      meshes += 1;
      const tris = mesh.geometry ? triangleCount(mesh.geometry) : 0;
      triangles += tris;
      if (visible) {
        visibleMeshes += 1;
        visibleTriangles += tris;
        drawCalls += drawCallsForMesh(mesh);
      }
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const material of materials) {
        if (material) collectTextures(material, textures);
      }
    }
    for (const child of node.children) visit(child, visible);
  };
  visit(root, true);

  for (const texture of textures) {
    const image = texture.image as { width?: number; height?: number } | undefined;
    if (image) maxTextureDimension = Math.max(maxTextureDimension, image.width ?? 0, image.height ?? 0);
  }

  return {
    drawCalls,
    meshes,
    visibleMeshes,
    triangles,
    visibleTriangles,
    textures: textures.size,
    points,
    lights,
    maxTextureDimension,
  };
}
