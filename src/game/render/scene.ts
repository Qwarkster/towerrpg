import * as THREE from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { StagePose } from "../../app/stage-pose";

export interface Stage {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly lights: readonly THREE.Light[];
  readonly addModel: (gltf: GLTF) => THREE.Object3D;
  readonly applyPose: (pose: StagePose) => void;
  readonly update: (elapsedMs: number) => void;
  readonly lastElapsedMs: () => number;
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
  scene.fog = new THREE.Fog(0x0b0e22, 6, 22);
  const float = new THREE.Group();
  scene.add(float);
  let model: THREE.Object3D | null = null;
  let elapsedMs = 0;
  // Camera pose derived from the HUD zone contract: hero sits lower-centre in the clear band.
  let cameraHeight = 0.56;
  let cameraLookY = 0.42;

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
      camera.position.set(0.95, cameraHeight, 1.75);
      camera.lookAt(0, cameraLookY, 0);
      return normalized;
    },
    applyPose: (pose: StagePose) => {
      // Hero sits lower-centre in the clear band (plan §5.2 obligation 1); the rig keeps the
      // hem in frame while the header/dock bands stay dark and low-detail behind the HUD.
      cameraHeight = 0.3 + pose.headerFraction * 1.5;
      cameraLookY = Math.max(0.38, 0.15 + (pose.hero.y + 1) * 0.42);
    },
    update: (nextElapsedMs: number) => {
      elapsedMs = nextElapsedMs;
      const t = elapsedMs / 1000;
      if (model) model.rotation.y = t * 0.45;
      float.position.y = Math.sin(t * 1.8) * 0.015;
    },
    lastElapsedMs: () => elapsedMs,
    dispose: () => {
      scene.remove(ambient, key, rim, float);
    },
  };
  return stage;
}
