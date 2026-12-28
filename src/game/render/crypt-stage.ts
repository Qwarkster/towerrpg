import * as THREE from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import {
  CRYPT_PALETTE,
  clamp01,
  type CryptCueActivity,
  type FloorTransitionKind,
  type TelegraphShape,
} from "./crypt-mapping";

/**
 * Tier 1 crypt 3D stage visuals (Phase 2 vertical slice 1, Three.js r188).
 *
 * Hero uses the vendored Package B hero LOD (`hero_fighter.lod0.meshopt.glb`, loaded by the
 * app shell via `Stage.addModel`). Tier 1 enemy/guardian slots use the optimised Package B
 * archetype LOD0 derivatives (`enemy_bonewalker.lod0.meshopt.glb`,
 * `boss_spire_warden.lod0.meshopt.glb`, attached via `Stage.addEnemyModel`): the procedural
 * placeholder body for that archetype stays as the fallback when no model is attached.
 * The crypt environment and telegraph visuals remain procedural (see notes/CRYPT-STAGE.md).
 */

const ENEMY_POSITION = new THREE.Vector3(-0.5, 0.16, -1.35);
const TELEGRAPH_POSITION = new THREE.Vector3(-0.5, 0.82, -1.12);
const ENEMY_BASE_SCALE = 0.72;
const ENEMY_GUARDIAN_SCALE = 0.86;
const EMBER_COUNT = 32;

export type EnemyArchetype = "crypt" | "guardian";

const ENEMY_MODEL_HEIGHT: Record<EnemyArchetype, number> = { crypt: 1.28, guardian: 1.62 };

export interface CryptRigInspect {
  readonly enemyVisible: boolean;
  readonly enemyArchetype: EnemyArchetype | null;
  readonly enemyModel: "placeholder" | "asset" | null;
  readonly enemyHpRatio: number;
  readonly telegraphVisible: boolean;
  readonly telegraphShape: TelegraphShape | null;
  readonly telegraphColor: number | null;
  readonly portalVisible: boolean;
  readonly portalTransition: FloorTransitionKind | null;
  readonly portalColor: number | null;
  readonly slashVisible: boolean;
  readonly shieldVisible: boolean;
  readonly lanceVisible: boolean;
  readonly infernoVisible: boolean;
  readonly strikeRingVisible: boolean;
  readonly playerHitVisible: boolean;
  readonly outcomeVisible: boolean;
  readonly enemyHit: number;
  readonly wavePulse: number;
  readonly runeColor: number;
  readonly runeOpacity: number;
  readonly embersVisible: boolean;
  readonly torchLights: number;
  readonly infernoCharge: number;
  readonly floor: number;
  readonly wave: number;
}

export interface CryptRig {
  readonly root: THREE.Group;
  readonly attachEnemyModel: (archetype: EnemyArchetype, gltf: GLTF) => THREE.Object3D;
  readonly applyFrame: (elapsedMs: number, activity: CryptCueActivity) => void;
  readonly inspect: () => CryptRigInspect;
  readonly dispose: () => void;
}

function standardMaterial(color: number, options: { roughness?: number; metalness?: number; emissive?: number; emissiveIntensity?: number } = {}): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: options.roughness ?? 0.86,
    metalness: options.metalness ?? 0.12,
    emissive: options.emissive ?? 0x000000,
    emissiveIntensity: options.emissiveIntensity ?? 0,
  });
}

function glowMaterial(color: number, opacity = 0.7, additive = true): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
}

function mesh(geometry: THREE.BufferGeometry, material: THREE.Material, name: string): THREE.Mesh {
  const object = new THREE.Mesh(geometry, material);
  object.name = name;
  return object;
}

function disposeTree(root: THREE.Object3D): void {
  root.traverse((node) => {
    const renderable = node as THREE.Mesh;
    if (renderable.geometry) renderable.geometry.dispose();
    if (renderable.material) {
      const materials = Array.isArray(renderable.material) ? renderable.material : [renderable.material];
      for (const material of materials) material.dispose();
    }
  });
}

function prepareEnemyModel(archetype: EnemyArchetype, gltf: GLTF, baseEmissive: Map<THREE.MeshStandardMaterial, { readonly emissive: number; readonly intensity: number }>): THREE.Group {
  const model = gltf.scene;
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const height = Math.max(size.y, 1e-6);
  // Normalise the derivative to a stage-unit height with feet on the enemy group's ground plane.
  model.position.sub(center);
  model.position.y += height / 2;
  model.updateMatrixWorld(true);
  const holder = new THREE.Group();
  holder.name = `crypt-enemy-model-${archetype}`;
  holder.add(model);
  holder.scale.setScalar(ENEMY_MODEL_HEIGHT[archetype] / height);
  holder.visible = false;
  model.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of materials) {
      const standard = material as THREE.MeshStandardMaterial;
      if (standard?.isMeshStandardMaterial && !baseEmissive.has(standard)) {
        baseEmissive.set(standard, { emissive: standard.emissive.getHex(), intensity: standard.emissiveIntensity });
      }
    }
  });
  return holder;
}

function applyEnemyModelHit(holder: THREE.Object3D, baseEmissive: Map<THREE.MeshStandardMaterial, { readonly emissive: number; readonly intensity: number }>, hitIntensity: number): void {
  holder.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of materials) {
      const standard = material as THREE.MeshStandardMaterial;
      const base = standard?.isMeshStandardMaterial ? baseEmissive.get(standard) : undefined;
      if (!base) continue;
      if (hitIntensity > 0) {
        standard.emissive.setHex(CRYPT_PALETTE.bone);
        standard.emissiveIntensity = hitIntensity * 0.6;
      } else {
        standard.emissive.setHex(base.emissive);
        standard.emissiveIntensity = base.intensity;
      }
    }
  });
}

export function createCryptStageRig(): CryptRig {
  const root = new THREE.Group();
  root.name = "tier1-crypt-stage";

  const disposeRoot = root;

  // --- Crypt environment (procedural placeholder in Package B crypt palette) -----------------
  const env = new THREE.Group();
  env.name = "crypt-environment";
  root.add(env);

  const stoneDeep = standardMaterial(CRYPT_PALETTE.slateDeep, { roughness: 0.94, metalness: 0.05 });
  const stoneMid = standardMaterial(CRYPT_PALETTE.slateMid, { roughness: 0.88, metalness: 0.1 });
  const runeMat = glowMaterial(CRYPT_PALETTE.teal, 0.6);
  const torchFlameMat = glowMaterial(CRYPT_PALETTE.amber, 0.85);

  const floor = mesh(new THREE.CylinderGeometry(2.6, 2.6, 0.08, 24), stoneDeep, "crypt-floor");
  floor.position.set(0, -0.05, -0.55);
  env.add(floor);

  const dais = mesh(new THREE.CylinderGeometry(0.62, 0.74, 0.16, 14), stoneMid, "crypt-enemy-dais");
  dais.position.set(ENEMY_POSITION.x, 0.08, ENEMY_POSITION.z);
  env.add(dais);

  const runeRing = mesh(new THREE.RingGeometry(0.72, 0.95, 28), runeMat, "crypt-rune-ring");
  runeRing.rotation.set(-Math.PI / 2, 0, 0);
  runeRing.position.set(0, 0.012, -0.35);
  env.add(runeRing);
  const runeInner = mesh(new THREE.RingGeometry(0.28, 0.34, 16), runeMat, "crypt-rune-inner");
  runeInner.rotation.set(-Math.PI / 2, 0, 0);
  runeInner.position.set(0, 0.013, -0.35);
  env.add(runeInner);

  const pillarPositions: readonly { readonly x: number; readonly z: number; readonly flame: boolean }[] = [
    { x: -1.72, z: -0.45, flame: true },
    { x: 1.68, z: -0.95, flame: true },
    { x: -1.5, z: -2.05, flame: false },
    { x: 1.5, z: -2.05, flame: false },
  ];
  const shaftGeometry = new THREE.CylinderGeometry(0.1, 0.14, 1.7, 6);
  const baseGeometry = new THREE.BoxGeometry(0.34, 0.16, 0.34);
  const bowlGeometry = new THREE.CylinderGeometry(0.17, 0.1, 0.14, 6);
  const flameGeometry = new THREE.ConeGeometry(0.09, 0.24, 5);
  const flameMeshes: THREE.Mesh[] = [];
  const torchLights: THREE.PointLight[] = [];
  pillarPositions.forEach((position, index) => {
    const pillar = new THREE.Group();
    pillar.name = `crypt-pillar-${index}`;
    pillar.position.set(position.x, 0, position.z);
    env.add(pillar);
    const shaft = mesh(shaftGeometry, stoneMid, `${pillar.name}-shaft`);
    shaft.position.y = 0.85;
    pillar.add(shaft);
    const base = mesh(baseGeometry, stoneDeep, `${pillar.name}-base`);
    base.position.y = 0.08;
    pillar.add(base);
    if (position.flame) {
      const bowl = mesh(bowlGeometry, stoneDeep, `${pillar.name}-brazier`);
      bowl.position.y = 1.76;
      pillar.add(bowl);
      const flame = mesh(flameGeometry, torchFlameMat, `${pillar.name}-flame`);
      flame.position.y = 1.95;
      pillar.add(flame);
      flameMeshes.push(flame);
      const light = new THREE.PointLight(CRYPT_PALETTE.amber, 1.25, 4.2, 2);
      light.name = `${pillar.name}-torch-light`;
      light.position.set(position.x, 1.92, position.z);
      env.add(light);
      torchLights.push(light);
    }
  });

  const archGroup = new THREE.Group();
  archGroup.name = "crypt-arch";
  archGroup.position.set(-0.35, 0, -2.25);
  env.add(archGroup);
  const archTop = mesh(new THREE.TorusGeometry(0.95, 0.13, 6, 14, Math.PI), stoneMid, "crypt-arch-top");
  archTop.position.y = 1.0;
  archGroup.add(archTop);
  const archLegGeometry = new THREE.BoxGeometry(0.26, 1.0, 0.26);
  for (const side of [-1, 1]) {
    const leg = mesh(archLegGeometry, stoneMid, `crypt-arch-leg-${side < 0 ? "l" : "r"}`);
    leg.position.set(side * 0.95, 0.5, 0);
    archGroup.add(leg);
  }
  const corridorGlow = mesh(new THREE.CircleGeometry(0.86, 18), glowMaterial(CRYPT_PALETTE.cyan, 0.16), "crypt-corridor-glow");
  corridorGlow.position.set(0, 1.0, -0.06);
  archGroup.add(corridorGlow);

  const portalMat = glowMaterial(CRYPT_PALETTE.teal, 0.6);
  const portal = mesh(new THREE.CircleGeometry(0.86, 20), portalMat, "crypt-portal");
  portal.position.set(0, 1.0, 0.02);
  portal.visible = false;
  archGroup.add(portal);

  const emberPositions = new Float32Array(EMBER_COUNT * 3);
  const emberBase = new Float32Array(EMBER_COUNT * 3);
  for (let i = 0; i < EMBER_COUNT; i += 1) {
    const x = Math.sin(i * 2.399) * 1.9;
    const y = 0.15 + ((i * 37) % 100) / 100 * 1.7;
    const z = -1.9 + ((i * 53) % 100) / 100 * 2.5;
    emberBase[i * 3] = x;
    emberBase[i * 3 + 1] = y;
    emberBase[i * 3 + 2] = z;
    emberPositions[i * 3] = x;
    emberPositions[i * 3 + 1] = y;
    emberPositions[i * 3 + 2] = z;
  }
  const emberGeometry = new THREE.BufferGeometry();
  emberGeometry.setAttribute("position", new THREE.BufferAttribute(emberPositions, 3));
  const emberMat = new THREE.PointsMaterial({ color: CRYPT_PALETTE.amber, size: 0.045, transparent: true, opacity: 0.65, depthWrite: false });
  const embers = new THREE.Points(emberGeometry, emberMat);
  embers.name = "crypt-embers";
  root.add(embers);

  // --- Enemy placeholder (Package B enemy_bonewalker / boss_spire_warden drop-in slot) ------
  const enemy = new THREE.Group();
  enemy.name = "crypt-enemy";
  enemy.visible = false;
  root.add(enemy);
  const enemyPlaceholder = new THREE.Group();
  enemyPlaceholder.name = "crypt-enemy-placeholder";
  enemy.add(enemyPlaceholder);
  const enemyModels: Partial<Record<EnemyArchetype, THREE.Object3D>> = {};
  const enemyModelBaseEmissive = new Map<THREE.MeshStandardMaterial, { readonly emissive: number; readonly intensity: number }>();

  const enemyBodyMat = standardMaterial(CRYPT_PALETTE.slateDeep, { roughness: 0.8, metalness: 0.2 });
  const enemyBoneMat = standardMaterial(CRYPT_PALETTE.bone, { roughness: 0.68, metalness: 0.05 });
  const enemyBladeMat = standardMaterial(CRYPT_PALETTE.slateMid, { roughness: 0.5, metalness: 0.55 });
  const enemyEyeMat = glowMaterial(CRYPT_PALETTE.crimson, 0.95);
  const enemyHaloMat = glowMaterial(CRYPT_PALETTE.gold, 0.85);

  const enemyShadowMat = new THREE.MeshBasicMaterial({ color: CRYPT_PALETTE.void, transparent: true, opacity: 0.55, depthWrite: false });
  const enemyShadow = mesh(new THREE.CircleGeometry(0.42, 14), enemyShadowMat, "crypt-enemy-shadow");
  enemyShadow.rotation.x = -Math.PI / 2;
  enemyShadow.position.y = 0.015;
  enemy.add(enemyShadow);

  const enemyCloak = mesh(new THREE.ConeGeometry(0.32, 0.95, 7), enemyBodyMat, "crypt-enemy-cloak");
  enemyCloak.position.y = 0.55;
  enemyPlaceholder.add(enemyCloak);
  const enemyTorso = mesh(new THREE.BoxGeometry(0.34, 0.16, 0.2), enemyBoneMat, "crypt-enemy-torso");
  enemyTorso.position.y = 0.78;
  enemyPlaceholder.add(enemyTorso);
  const enemySkull = mesh(new THREE.SphereGeometry(0.16, 8, 6), enemyBoneMat, "crypt-enemy-skull");
  enemySkull.position.y = 1.12;
  enemyPlaceholder.add(enemySkull);
  const eyeGeometry = new THREE.BoxGeometry(0.045, 0.03, 0.02);
  const enemyEyeLeft = mesh(eyeGeometry, enemyEyeMat, "crypt-enemy-eye-left");
  enemyEyeLeft.position.set(-0.055, 1.14, 0.145);
  enemyPlaceholder.add(enemyEyeLeft);
  const enemyEyeRight = mesh(eyeGeometry, enemyEyeMat, "crypt-enemy-eye-right");
  enemyEyeRight.position.set(0.055, 1.14, 0.145);
  enemyPlaceholder.add(enemyEyeRight);
  const enemyBlade = mesh(new THREE.BoxGeometry(0.07, 0.5, 0.03), enemyBladeMat, "crypt-enemy-cleaver");
  enemyBlade.position.set(0.36, 0.62, 0.04);
  enemyBlade.rotation.z = -0.32;
  enemyPlaceholder.add(enemyBlade);
  const enemyHalo = mesh(new THREE.TorusGeometry(0.2, 0.03, 5, 12), enemyHaloMat, "crypt-enemy-halo");
  enemyHalo.position.y = 1.38;
  enemyHalo.visible = false;
  enemyPlaceholder.add(enemyHalo);

  // --- Telegraph visuals (shape + colour; never colour-only) --------------------------------
  const telegraph = new THREE.Group();
  telegraph.name = "crypt-telegraph";
  telegraph.position.copy(TELEGRAPH_POSITION);
  root.add(telegraph);

  const telegraphRingMat = glowMaterial(CRYPT_PALETTE.cyan, 0.9);
  const telegraphRing = mesh(new THREE.TorusGeometry(0.24, 0.045, 6, 18), telegraphRingMat, "crypt-telegraph-ring");
  telegraph.add(telegraphRing);

  const telegraphChevronMat = glowMaterial(CRYPT_PALETTE.gold, 0.9);
  const telegraphChevrons = new THREE.Group();
  telegraphChevrons.name = "crypt-telegraph-chevrons";
  const chevronGeometry = new THREE.ConeGeometry(0.12, 0.24, 3);
  const chevronTop = mesh(chevronGeometry, telegraphChevronMat, "crypt-telegraph-chevron-1");
  chevronTop.position.y = 0.12;
  chevronTop.rotation.z = Math.PI;
  telegraphChevrons.add(chevronTop);
  const chevronBottom = mesh(chevronGeometry, telegraphChevronMat, "crypt-telegraph-chevron-2");
  chevronBottom.position.y = -0.14;
  chevronBottom.rotation.z = Math.PI;
  telegraphChevrons.add(chevronBottom);
  telegraph.add(telegraphChevrons);

  const telegraphDiamondMat = glowMaterial(CRYPT_PALETTE.crimson, 0.9);
  const telegraphDiamond = mesh(new THREE.OctahedronGeometry(0.2, 0), telegraphDiamondMat, "crypt-telegraph-diamond");
  telegraph.add(telegraphDiamond);
  telegraph.visible = false;

  const outcomeMat = glowMaterial(CRYPT_PALETTE.teal, 0.8);
  const outcomeRing = mesh(new THREE.RingGeometry(0.34, 0.44, 20), outcomeMat, "crypt-telegraph-outcome");
  outcomeRing.position.copy(TELEGRAPH_POSITION);
  outcomeRing.visible = false;
  root.add(outcomeRing);

  const strikeRingMat = glowMaterial(CRYPT_PALETTE.gold, 0.9);
  const strikeRingMesh = mesh(new THREE.RingGeometry(0.26, 0.34, 20), strikeRingMat, "crypt-strike-ring");
  strikeRingMesh.position.copy(TELEGRAPH_POSITION);
  strikeRingMesh.visible = false;
  root.add(strikeRingMesh);

  // --- Hero skill / damage effects ----------------------------------------------------------
  const slashMat = glowMaterial(CRYPT_PALETTE.amber, 0.9);
  const slash = mesh(new THREE.RingGeometry(0.45, 0.62, 10, 1, -0.5, 1.7), slashMat, "crypt-hero-slash");
  slash.position.set(0.05, 0.55, 0.18);
  slash.visible = false;
  root.add(slash);

  const shieldMat = glowMaterial(CRYPT_PALETTE.cyan, 0.35);
  shieldMat.wireframe = true;
  const shield = mesh(new THREE.SphereGeometry(0.68, 10, 7), shieldMat, "crypt-hero-shield");
  shield.position.set(0, 0.52, 0);
  shield.visible = false;
  root.add(shield);

  const lanceMat = glowMaterial(CRYPT_PALETTE.teal, 0.9);
  const lance = mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.5, 5), lanceMat, "crypt-hero-lance");
  lance.position.set(ENEMY_POSITION.x * 0.5, 0.62, ENEMY_POSITION.z * 0.5);
  lance.rotation.set(Math.PI / 2, Math.atan2(ENEMY_POSITION.x, ENEMY_POSITION.z), 0);
  lance.visible = false;
  root.add(lance);

  const infernoMat = glowMaterial(CRYPT_PALETTE.amber, 0.8);
  const inferno = mesh(new THREE.CircleGeometry(0.95, 18), infernoMat, "crypt-hero-inferno");
  inferno.rotation.x = -Math.PI / 2;
  inferno.position.set(ENEMY_POSITION.x, 0.18, ENEMY_POSITION.z);
  inferno.visible = false;
  root.add(inferno);

  const playerHitMat = glowMaterial(CRYPT_PALETTE.crimson, 0.8);
  const playerHitRing = mesh(new THREE.RingGeometry(0.85, 1.05, 24), playerHitMat, "crypt-player-hit-ring");
  playerHitRing.rotation.x = -Math.PI / 2;
  playerHitRing.position.set(0, 0.02, 0);
  playerHitRing.visible = false;
  root.add(playerHitRing);

  let inspect: CryptRigInspect = {
    enemyVisible: false,
    enemyArchetype: null,
    enemyModel: null,
    enemyHpRatio: 0,
    telegraphVisible: false,
    telegraphShape: null,
    telegraphColor: null,
    portalVisible: false,
    portalTransition: null,
    portalColor: null,
    slashVisible: false,
    shieldVisible: false,
    lanceVisible: false,
    infernoVisible: false,
    strikeRingVisible: false,
    playerHitVisible: false,
    outcomeVisible: false,
    enemyHit: 0,
    wavePulse: 0,
    runeColor: CRYPT_PALETTE.teal,
    runeOpacity: 0,
    embersVisible: false,
    torchLights: 0,
    infernoCharge: 0,
    floor: 1,
    wave: 1,
  };

  let torchLightCount = 0;

  const applyFrame = (elapsedMs: number, activity: CryptCueActivity): void => {
    const reduced = activity.reducedMotion;
    const seconds = reduced ? 0 : elapsedMs / 1000;
    const animatedSeconds = elapsedMs / 1000;

    // Environment: rune inlay reacts to wave/floor/inferno/player-hit state.
    const runeHex =
      activity.playerHit > 0
        ? CRYPT_PALETTE.crimson
        : activity.wavePulse > 0
          ? CRYPT_PALETTE.gold
          : activity.skill?.shape === "inferno"
            ? CRYPT_PALETTE.amber
            : activity.floorTransition
              ? activity.floorTransition.color
              : CRYPT_PALETTE.teal;
    const runeOpacity = clamp01(0.5 + 0.2 * activity.infernoCharge + 0.3 * activity.wavePulse + 0.25 * activity.playerHit + 0.15 * activity.floorProgress);
    const runeScale = 1 + activity.wavePulse * 0.12 + activity.floorProgress * 0.05;
    runeMat.color.setHex(runeHex);
    runeMat.opacity = runeOpacity;
    runeRing.scale.setScalar(runeScale);
    runeInner.scale.setScalar(runeScale);
    runeRing.rotation.set(-Math.PI / 2, 0, seconds * 0.25);
    runeInner.rotation.set(-Math.PI / 2, 0, -seconds * 0.4);

    const torchVisible = activity.qualityTier !== "low";
    torchLightCount = 0;
    torchLights.forEach((light, index) => {
      light.visible = torchVisible;
      if (torchVisible) {
        torchLightCount += 1;
        const flicker = reduced ? 1 : 0.85 + 0.15 * Math.sin(animatedSeconds * 9 + index * 2.1);
        light.intensity = 1.25 * flicker;
      }
    });
    flameMeshes.forEach((flame, index) => {
      flame.visible = torchVisible;
      if (torchVisible) {
        const flicker = reduced ? 1 : 1 + 0.14 * Math.sin(animatedSeconds * 11 + index * 1.7);
        flame.scale.set(1, flicker, 1);
      }
    });

    embers.visible = torchVisible;
    if (torchVisible) {
      if (!reduced) {
        const positions = emberGeometry.getAttribute("position") as THREE.BufferAttribute;
        for (let i = 0; i < EMBER_COUNT; i += 1) {
          const baseY = emberBase[i * 3 + 1];
          const drift = (animatedSeconds * (0.03 + (i % 5) * 0.008) + baseY) % 1.7;
          positions.setXYZ(i, emberBase[i * 3] + Math.sin(animatedSeconds * 0.7 + i) * 0.06, 0.15 + drift, emberBase[i * 3 + 2]);
        }
        positions.needsUpdate = true;
      }
    }

    // Enemy placeholder: snapshot-driven presence/HP/archetype + event-driven hit/defeat cues.
    const enemyCue = activity.enemyDefeat?.enemy ?? activity.enemy;
    if (activity.enemyVisible && enemyCue) {
      const archetype: EnemyArchetype = enemyCue.guardian ? "guardian" : "crypt";
      const baseScale = enemyCue.guardian ? ENEMY_GUARDIAN_SCALE : ENEMY_BASE_SCALE;
      const activeModel = enemyModels[archetype] ?? null;
      const hitIntensity = activity.enemyHit * 1.8;
      enemy.visible = true;
      enemyPlaceholder.visible = activeModel === null;
      enemyHalo.visible = activeModel === null && enemyCue.guardian;
      for (const [kind, holder] of Object.entries(enemyModels)) {
        if (!holder) continue;
        const isActive = kind === archetype;
        holder.visible = isActive;
        applyEnemyModelHit(holder, enemyModelBaseEmissive, isActive ? hitIntensity : 0);
      }
      enemyBodyMat.color.setHex(enemyCue.guardian ? CRYPT_PALETTE.slateMid : CRYPT_PALETTE.slateDeep);
      if (activity.enemyDefeat) {
        const progress = activity.enemyDefeat.progress;
        enemy.position.set(ENEMY_POSITION.x, ENEMY_POSITION.y - 0.26 * progress, ENEMY_POSITION.z);
        enemy.scale.setScalar(baseScale * (1 - 0.22 * progress));
        enemy.rotation.y = progress * 0.9;
      } else {
        const bob = reduced ? 0 : Math.sin(seconds * 2.6) * 0.022;
        enemy.position.set(ENEMY_POSITION.x, ENEMY_POSITION.y + bob, ENEMY_POSITION.z);
        const hitBump = 1 + 0.05 * activity.enemyHit;
        enemy.scale.setScalar(baseScale * hitBump);
        enemy.rotation.y = reduced ? 0 : Math.sin(seconds * 1.3) * 0.12;
      }
      enemyBodyMat.emissive.setHex(CRYPT_PALETTE.bone);
      enemyBodyMat.emissiveIntensity = hitIntensity;
      enemyBoneMat.emissive.setHex(CRYPT_PALETTE.bone);
      enemyBoneMat.emissiveIntensity = hitIntensity * 0.6;
      const alertBoost = activity.telegraphVisual ? 1 + 0.6 * activity.telegraphVisual.progress : 1;
      enemyEyeLeft.scale.setScalar(alertBoost);
      enemyEyeRight.scale.setScalar(alertBoost);
      inspect = {
        ...inspect,
        enemyVisible: true,
        enemyArchetype: archetype,
        enemyModel: activeModel ? "asset" : "placeholder",
        enemyHpRatio: enemyCue.hpRatio,
        enemyHit: activity.enemyHit,
      };
    } else {
      enemy.visible = false;
      enemyBodyMat.emissiveIntensity = 0;
      enemyBoneMat.emissiveIntensity = 0;
      for (const holder of Object.values(enemyModels)) {
        if (!holder) continue;
        holder.visible = false;
        applyEnemyModelHit(holder, enemyModelBaseEmissive, 0);
      }
      inspect = { ...inspect, enemyVisible: false, enemyArchetype: null, enemyModel: null, enemyHpRatio: 0, enemyHit: 0 };
    }

    // Telegraph: distinct shape per kind, colour adapted to the shared colour-blind setting.
    const telegraphVisible = activity.telegraphVisual !== null;
    telegraph.visible = telegraphVisible;
    if (activity.telegraphVisual) {
      const visual = activity.telegraphVisual;
      telegraphRing.visible = visual.shape === "ring";
      telegraphChevrons.visible = visual.shape === "chevrons";
      telegraphDiamond.visible = visual.shape === "diamond";
      if (visual.shape === "ring") telegraphRingMat.color.setHex(visual.color);
      if (visual.shape === "chevrons") telegraphChevronMat.color.setHex(visual.color);
      if (visual.shape === "diamond") telegraphDiamondMat.color.setHex(visual.color);
      const pulse = reduced ? 1 : 0.85 + 0.25 * visual.progress;
      telegraph.scale.setScalar(pulse);
      telegraph.rotation.set(0, reduced ? 0 : seconds * 1.4, 0);
      inspect = {
        ...inspect,
        telegraphVisible: true,
        telegraphShape: visual.shape,
        telegraphColor: visual.color,
      };
    } else {
      telegraphRing.visible = false;
      telegraphChevrons.visible = false;
      telegraphDiamond.visible = false;
      inspect = { ...inspect, telegraphVisible: false, telegraphShape: null, telegraphColor: null };
    }

    const outcomeVisible = activity.telegraphOutcome !== null;
    outcomeRing.visible = outcomeVisible;
    if (activity.telegraphOutcome) {
      const outcome = activity.telegraphOutcome;
      outcomeMat.color.setHex(outcome.color);
      outcomeMat.opacity = outcome.intensity * 0.85;
      outcomeRing.scale.setScalar(1 + (1 - outcome.intensity) * 0.6);
    }
    inspect = { ...inspect, outcomeVisible };

    const strikeVisible = activity.strikeRing?.open ?? false;
    strikeRingMesh.visible = strikeVisible;
    if (activity.strikeRing?.open) {
      const progress = activity.strikeRing.progress;
      strikeRingMesh.scale.setScalar(1.55 - 0.95 * progress);
      strikeRingMat.opacity = 0.9;
    }
    inspect = { ...inspect, strikeRingVisible: strikeVisible };

    // Hero FX.
    const skill = activity.skill;
    const slashVisible = skill?.shape === "slash";
    slash.visible = slashVisible;
    if (slashVisible && skill) {
      slashMat.color.setHex(skill.color);
      slashMat.opacity = skill.intensity * 0.9;
      slash.scale.setScalar(0.85 + 0.35 * skill.progress);
      slash.rotation.set(0, 0, -0.5 + skill.progress * 1.6);
    }

    const shieldVisible = activity.wardActive || skill?.shape === "shield";
    shield.visible = shieldVisible;
    if (shieldVisible) {
      const intensity = skill?.shape === "shield" ? skill.intensity : 0.5;
      shieldMat.opacity = 0.22 + 0.42 * intensity;
      shield.scale.setScalar(1 + (reduced ? 0 : Math.sin(seconds * 4) * 0.04));
    }

    const lanceVisible = skill?.shape === "lance";
    lance.visible = lanceVisible;
    if (lanceVisible && skill) {
      lanceMat.color.setHex(skill.color);
      lanceMat.opacity = skill.intensity * 0.9;
    }

    const infernoVisible = skill?.shape === "inferno";
    inferno.visible = infernoVisible;
    if (infernoVisible && skill) {
      infernoMat.color.setHex(skill.color);
      infernoMat.opacity = skill.intensity * 0.85;
      inferno.scale.setScalar(0.55 + 0.75 * skill.progress);
      inferno.rotation.z = reduced ? 0 : seconds * 0.6;
    }

    const playerHitVisible = activity.playerHit > 0;
    playerHitRing.visible = playerHitVisible;
    if (playerHitVisible) {
      playerHitMat.opacity = activity.playerHit * 0.85;
      playerHitRing.scale.setScalar(1 + (1 - activity.playerHit) * 0.25);
    }

    // Floor transition portal/stairs/crossfade cue.
    const portalVisible = activity.floorTransition !== null;
    portal.visible = portalVisible;
    if (activity.floorTransition) {
      const { color, progress } = activity.floorTransition;
      portalMat.color.setHex(color);
      portalMat.opacity = 0.35 + 0.6 * Math.sin(progress * Math.PI);
      portal.scale.setScalar(reduced ? 0.85 : 0.55 + 0.45 * progress);
      portal.position.y = 1.0 + (reduced ? 0 : 0.08 * progress);
    }
    inspect = {
      ...inspect,
      portalVisible,
      portalTransition: activity.floorTransition?.transition ?? null,
      portalColor: activity.floorTransition?.color ?? null,
      slashVisible,
      shieldVisible,
      lanceVisible,
      infernoVisible,
      strikeRingVisible: strikeVisible,
      playerHitVisible,
      outcomeVisible,
      wavePulse: activity.wavePulse,
      runeColor: runeHex,
      runeOpacity,
      embersVisible: embers.visible,
      torchLights: torchLightCount,
      infernoCharge: activity.infernoCharge,
      floor: activity.floor,
      wave: activity.wave,
    };
  };

  return {
    root,
    attachEnemyModel: (archetype, gltf) => {
      const previous = enemyModels[archetype];
      if (previous) {
        enemy.remove(previous);
        disposeTree(previous);
      }
      const holder = prepareEnemyModel(archetype, gltf, enemyModelBaseEmissive);
      enemyModels[archetype] = holder;
      enemy.add(holder);
      return holder;
    },
    applyFrame,
    inspect: () => ({ ...inspect }),
    dispose: () => {
      for (const holder of Object.values(enemyModels)) {
        if (!holder) continue;
        applyEnemyModelHit(holder, enemyModelBaseEmissive, 0);
      }
      enemyModelBaseEmissive.clear();
      disposeTree(disposeRoot);
      root.clear();
    },
  };
}
