import * as THREE from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";

export interface Stage {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly lights: readonly THREE.Light[];
  readonly addModel: (gltf: GLTF) => THREE.Object3D;
  readonly update: (elapsedMs: number) => void;
  readonly dispose: () => void;
}

export function createStage(scene: THREE.Scene): Stage {
  const camera = new THREE.PerspectiveCamera(42, 9 / 16, 0.05, 200);
  const ambient = new THREE.HemisphereLight(0x9fb4ff, 0x1a1420, 0.9);
  const key = new THREE.DirectionalLight(0xffd9a0, 2.4);
  key.position.set(4, 7, 5);
  const rim = new THREE.DirectionalLight(0x4fe0d0, 1.6);
  rim.position.set(-4, 3, -5);
  scene.add(ambient, key, rim);
  scene.background = new THREE.Color(0x0d1018);
  const float = new THREE.Group();
  scene.add(float);
  let model: THREE.Object3D | null = null;

  const stage: Stage = {
    scene,
    camera,
    lights: [ambient, key, rim],
    addModel: (gltf: GLTF) => {
      const box = new THREE.Box3().setFromObject(gltf.scene);
      const size = box.getSize(new THREE.Vector3());
      const height = Math.max(size.y, 0.001);
      const center = box.getCenter(new THREE.Vector3());
      const normalized = gltf.scene;
      normalized.position.sub(center);
      normalized.position.y += height / 2;
      normalized.scale.setScalar(1 / height);
      float.add(normalized);
      model = normalized;
      camera.position.set(0.95, 0.75, 1.75);
      camera.lookAt(0, 0.42, 0);
      return normalized;
    },
    update: (elapsedMs: number) => {
      const t = elapsedMs / 1000;
      if (model) model.rotation.y = t * 0.45;
      float.position.y = Math.sin(t * 1.8) * 0.015;
    },
    dispose: () => {
      scene.remove(ambient, key, rim, float);
    },
  };
  return stage;
}
