import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as THREE from "three";

import { createStage } from "../src/game/render/scene.ts";
import {
  CRYPT_PALETTE,
  CRYPT_SKILL_CUES,
  CRYPT_TIMINGS,
  applyCryptEvent,
  applyCryptProjection,
  createCryptCueState,
  floorTransitionColorFor,
  resolveCryptActivity,
  syncCryptSnapshot,
  telegraphColorFor,
  telegraphShapeFor,
} from "../src/game/render/crypt-mapping.ts";
import { createCombatSimulation } from "../src/game/combat/simulator.ts";
import { createSettingsStore, createShellController, defaultSettings, projectSceneSettings } from "../src/app/settings-store.ts";
import { BUDGETS, checkDrawCallBudget, checkTextureSize } from "../src/game/budget/budgets.ts";

function telegraphEvent(kind, remainingMs = 900, durationMs = 1200) {
  return {
    type: "telegraph:start",
    telegraph: { id: `t-${kind}`, kind, title: kind, hint: "hint", durationMs, remainingMs },
  };
}

function makeLiveHarness() {
  const settings = createSettingsStore({ initial: defaultSettings(), storage: null });
  let nowMs = 0;
  const flushes = [];
  const controller = createShellController({
    settings,
    initialScene: { context: "ok", paused: false, quality: "mid" },
    vibration: true,
    now: () => nowMs,
    schedule: (flush) => {
      flushes.push(flush);
      return () => {};
    },
    seed: 1,
    fetch: () => new Promise(() => {}),
  });
  const flush = () => {
    while (flushes.length > 0) flushes.shift()();
  };
  const stage = createStage(new THREE.Scene());
  let elapsedMs = 0;
  const applyProjection = () => {
    const snapshot = controller.snapshot();
    stage.applyProjection(projectSceneSettings(settings.get(), snapshot.scene.quality === "high" || snapshot.scene.quality === "low" ? snapshot.scene.quality : "mid", false));
  };
  applyProjection();
  stage.applySnapshot(controller.snapshot().combat ?? null, nowMs);
  controller.subscribe((snapshot) => {
    if (snapshot.combat) stage.applySnapshot(snapshot.combat, nowMs);
  });
  controller.events((event) => stage.handleEvent(event, nowMs));
  settings.subscribe(() => applyProjection());
  const step = (deltaMs) => {
    flush();
    nowMs += deltaMs;
    controller.tick(deltaMs);
    flush();
    elapsedMs += deltaMs;
    stage.update(elapsedMs, nowMs);
  };
  return { controller, settings, stage, step, now: () => nowMs, flush, applyProjection };
}

test("crypt stage builds a representative Tier 1 scene under the A4 budgets", () => {
  const scene = new THREE.Scene();
  const stage = createStage(scene);
  const baseStats = stage.stats();
  assert.ok(baseStats.meshes >= 30, "crypt environment, enemy and telegraph rigs exist beyond the hero");
  assert.equal(baseStats.textures, 0, "procedural crypt placeholders use vertex/material colours, no textures");
  assert.ok(baseStats.triangles < 10000, `procedural crypt geometry stays light (${baseStats.triangles} tris)`);

  // Representative scene: enemy + telegraph + strike ring + ward + inferno + wave pulse + portal.
  const simulation = createCombatSimulation({ seed: 1 });
  simulation.advance(50);
  const base = simulation.getSnapshot();
  assert.ok(base.enemy);
  const snapshot = {
    ...base,
    telegraph: { id: "telegraph-1-interrupt", kind: "interrupt", title: "EMBER HOWL", hint: "Tap CLEAVE", durationMs: 1200, remainingMs: 900 },
    skills: base.skills.map((skill) => (skill.id === "ward" ? { ...skill, state: "active" } : skill)),
    strike: { state: "ready", timing: { windowOpen: true, windowMs: 1200, ringProgress: 0.5 } },
  };
  stage.handleEvent({ type: "floor:change", current: 5, total: 30, tier: "Ember Vault", direction: "ascent", transition: "portal" }, 1000);
  stage.handleEvent({ type: "wave:clear", wave: 4, wavesTotal: 5 }, 1000);
  stage.handleEvent({ type: "skill:started", skillId: "inferno" }, 1000);
  stage.handleEvent({ type: "enemy:damage", enemyId: snapshot.enemy.id, hp: 200, hpMax: 380, trailingHp: 250 }, 1000);
  stage.handleEvent({ type: "player:damage", hp: 2200, hpMax: 2400, shield: 0 }, 1000);
  stage.applySnapshot(snapshot, 1000);
  stage.update(0, 1000);
  const inspect = stage.inspect();
  assert.equal(inspect.enemyVisible, true);
  assert.equal(inspect.telegraphVisible, true);
  assert.equal(inspect.portalVisible, true);
  assert.equal(inspect.infernoVisible, true);
  assert.equal(inspect.shieldVisible, true);
  assert.equal(inspect.strikeRingVisible, true);
  assert.equal(inspect.playerHitVisible, true);
  assert.ok(inspect.enemyHit > 0);
  assert.ok(inspect.wavePulse > 0);

  const stats = stage.stats();
  assert.ok(stats.drawCalls > 1, "representative draw calls must exceed the single-hero 1 draw call");
  assert.ok(stats.visibleMeshes > 20);
  assert.ok(stats.drawCalls <= BUDGETS.drawCalls.lowTierTarget, `draw calls ${stats.drawCalls} must stay within the low-tier target ${BUDGETS.drawCalls.lowTierTarget}`);
  for (const tier of BUDGETS.tiers) {
    const verdict = checkDrawCallBudget(stats.drawCalls, tier.id);
    assert.equal(verdict.ok, true, verdict.violations.join("; "));
  }
  assert.ok(stats.triangles < 10000, `procedural triangles ${stats.triangles} stay far below the hero mesh`);

  // Hero GLB (loaded by bootApp as role "hero") adds one mesh draw call and its 3× 512² PNG maps.
  const heroGroup = new THREE.Group();
  const heroGeometry = new THREE.BufferGeometry();
  heroGeometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3));
  const heroTexture = new THREE.DataTexture(new Uint8Array(4 * 4 * 4), 4, 4);
  const heroMesh = new THREE.Mesh(heroGeometry, new THREE.MeshBasicMaterial({ map: heroTexture }));
  heroGroup.add(heroMesh);
  stage.addModel({ scene: heroGroup, animations: [] });
  const withHero = stage.stats();
  assert.equal(withHero.drawCalls, stats.drawCalls + 1);
  assert.equal(withHero.textures, 1);
  assert.equal(withHero.maxTextureDimension, 4);
  assert.equal(checkTextureSize(4, 4, "character-prop").ok, true);
  // The vendored hero GLB has 3×512×512 textures (notes/CRYPT-STAGE.md), within A4 caps.
  assert.equal(checkTextureSize(512, 512, "character-prop").ok, true);
});

function syntheticArchetypeModel(meshCount, totalTriangles) {
  const group = new THREE.Group();
  const baseTris = Math.floor(totalTriangles / meshCount);
  const remainder = totalTriangles - baseTris * meshCount;
  const materials = [];
  for (let index = 0; index < meshCount; index += 1) {
    const tris = baseTris + (index < remainder ? 1 : 0);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3));
    const indices = new Uint32Array(tris * 3);
    for (let t = 0; t < tris; t += 1) {
      indices[t * 3] = 0;
      indices[t * 3 + 1] = 1;
      indices[t * 3 + 2] = 2;
    }
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    const material = new THREE.MeshStandardMaterial({ color: 0x8899aa, emissive: 0x000000 });
    materials.push(material);
    const part = new THREE.Mesh(geometry, material);
    part.name = `part-${index}`;
    part.position.y = index * 0.02;
    group.add(part);
  }
  return { gltf: { scene: group, animations: [] }, materials };
}

test("crypt stage enemy and guardian slots use attached archetype models and keep A4 budgets / cue mapping", () => {
  const manifest = JSON.parse(readFileSync(new URL("../public/assets/manifest.json", import.meta.url), "utf8"));
  const enemyLod0 = manifest.assets.find((asset) => asset.model === "enemy_bonewalker" && asset.lod === "LOD0");
  const guardianLod0 = manifest.assets.find((asset) => asset.model === "boss_spire_warden" && asset.lod === "LOD0");
  assert.ok(enemyLod0 && guardianLod0, "manifest declares enemy and guardian LOD0 entries");

  const stage = createStage(new THREE.Scene());
  const baseStats = stage.stats();

  // No archetype attached yet: procedural placeholder remains the fallback.
  const simulation = createCombatSimulation({ seed: 1, autoBattle: false });
  simulation.advance(50);
  const baseSnapshot = simulation.getSnapshot();
  stage.applySnapshot(baseSnapshot, 100);
  stage.update(0, 100);
  assert.equal(stage.inspect().enemyVisible, true);
  assert.equal(stage.inspect().enemyArchetype, "crypt");
  assert.equal(stage.inspect().enemyModel, "placeholder");
  const placeholderStats = stage.stats();
  assert.equal(placeholderStats.triangles, baseStats.triangles);

  // Attach synthetic multi-mesh models mirroring the real LOD0 mesh/triangle inventory.
  const enemyModel = syntheticArchetypeModel(enemyLod0.meshes, enemyLod0.triangles);
  const guardianModel = syntheticArchetypeModel(guardianLod0.meshes, guardianLod0.triangles);
  const enemyHolder = stage.addEnemyModel("crypt", enemyModel.gltf);
  const guardianHolder = stage.addEnemyModel("guardian", guardianModel.gltf);
  assert.equal(enemyHolder.name, "crypt-enemy-model-crypt");
  assert.equal(guardianHolder.name, "crypt-enemy-model-guardian");
  assert.equal(enemyHolder.visible, false, "attached model starts hidden until its archetype is active");
  assert.equal(guardianHolder.visible, false);

  const attachedStats = stage.stats();
  assert.equal(attachedStats.meshes, baseStats.meshes + enemyLod0.meshes + guardianLod0.meshes);
  assert.equal(attachedStats.triangles, baseStats.triangles + enemyLod0.triangles + guardianLod0.triangles);
  assert.equal(attachedStats.textures, 0, "archetype derivatives ship no textures");

  // Crypt enemy: placeholder body is replaced by the attached Bonewalker model.
  stage.applySnapshot(baseSnapshot, 100);
  stage.update(0, 100);
  assert.equal(stage.inspect().enemyArchetype, "crypt");
  assert.equal(stage.inspect().enemyModel, "asset");
  assert.equal(enemyHolder.visible, true);
  assert.equal(guardianHolder.visible, false);
  const cryptStats = stage.stats();
  assert.ok(cryptStats.visibleTriangles >= enemyLod0.triangles, `visible triangles ${cryptStats.visibleTriangles} include the enemy LOD0`);
  assert.ok(cryptStats.drawCalls > placeholderStats.drawCalls + 15, "multi-mesh enemy asset adds its body draw calls");
  assert.ok(cryptStats.drawCalls <= BUDGETS.drawCalls.lowTierTarget, `draw calls ${cryptStats.drawCalls} <= low-tier target`);
  for (const tier of BUDGETS.tiers) {
    const verdict = checkDrawCallBudget(cryptStats.drawCalls, tier.id);
    assert.equal(verdict.ok, true, verdict.violations.join("; "));
  }
  // Guardian slot switches to the attached Warden model on a guardian snapshot.
  const guardianSnapshot = {
    ...baseSnapshot,
    enemy: { ...baseSnapshot.enemy, id: "guardian-f5-w5-1", name: "Warden of the Spire", levelLabel: "GUARDIAN" },
  };
  stage.applySnapshot(guardianSnapshot, 200);
  stage.update(0, 200);
  assert.equal(stage.inspect().enemyArchetype, "guardian");
  assert.equal(stage.inspect().enemyModel, "asset");
  assert.equal(enemyHolder.visible, false);
  assert.equal(guardianHolder.visible, true);
  const guardianStats = stage.stats();
  assert.ok(guardianStats.visibleTriangles >= guardianLod0.triangles, "guardian LOD0 triangles are visible");
  assert.ok(guardianStats.drawCalls <= BUDGETS.drawCalls.lowTierTarget, `guardian draw calls ${guardianStats.drawCalls} <= low-tier target`);
  for (const tier of BUDGETS.tiers) {
    const verdict = checkDrawCallBudget(guardianStats.drawCalls, tier.id);
    assert.equal(verdict.ok, true, verdict.violations.join("; "));
  }

  // Hit pulse drives emissive on the attached model materials and decays back to the base values.
  const guardianMaterial = guardianModel.materials[0];
  assert.equal(guardianMaterial.emissive.getHex(), 0x000000);
  stage.handleEvent({ type: "enemy:damage", enemyId: guardianSnapshot.enemy.id, hp: 100, hpMax: 380, trailingHp: 150 }, 300);
  stage.update(0, 300);
  assert.ok(stage.inspect().enemyHit > 0);
  assert.ok(guardianMaterial.emissiveIntensity > 0, "enemy hit flashes the attached model");
  assert.notEqual(guardianMaterial.emissive.getHex(), 0x000000);
  stage.update(0, 300 + CRYPT_TIMINGS.enemyHitMs + 10);
  assert.equal(stage.cryptActivity().enemyHit, 0);
  assert.equal(guardianMaterial.emissiveIntensity, 1);
  assert.equal(guardianMaterial.emissive.getHex(), 0x000000);

  // Defeat cue keeps the attached model through the defeat animation then hides it and resets emissive.
  stage.handleEvent({ type: "enemy:defeated", enemyId: guardianSnapshot.enemy.id }, 5000);
  stage.update(0, 5000 + CRYPT_TIMINGS.enemyDefeatMs / 2);
  assert.equal(stage.inspect().enemyVisible, true);
  assert.equal(stage.inspect().enemyModel, "asset");
  assert.equal(guardianHolder.visible, true);
  stage.update(0, 5000 + CRYPT_TIMINGS.enemyDefeatMs + 10);
  assert.equal(stage.inspect().enemyVisible, false);
  assert.equal(stage.inspect().enemyModel, null);
  assert.equal(guardianHolder.visible, false);

  // Replacing an attached model disposes the previous one without changing the rig contract.
  const replacement = syntheticArchetypeModel(3, 300);
  const replacedHolder = stage.addEnemyModel("guardian", replacement.gltf);
  assert.equal(replacedHolder.name, "crypt-enemy-model-guardian");
  stage.dispose();
  assert.equal(stage.inspect().enemyVisible, false);
});

test("crypt mapping converts snapshots and events into telegraph, damage, defeat, inferno, wave and floor cues", () => {
  const baseState = createCryptCueState({ reduceMotion: false, flashIntensity: "full", colorblind: "off", qualityTier: "mid" });
  assert.equal(telegraphShapeFor("block"), "ring");
  assert.equal(telegraphShapeFor("dodge"), "chevrons");
  assert.equal(telegraphShapeFor("interrupt"), "diamond");
  assert.equal(telegraphColorFor("block"), CRYPT_PALETTE.cyan);
  assert.equal(telegraphColorFor("dodge"), CRYPT_PALETTE.gold);
  assert.equal(telegraphColorFor("interrupt"), CRYPT_PALETTE.crimson);
  assert.equal(telegraphColorFor("interrupt", "deuteranopia"), CRYPT_PALETTE.bone);
  assert.equal(telegraphColorFor("block", "tritanopia"), CRYPT_PALETTE.teal);
  assert.equal(floorTransitionColorFor("portal"), CRYPT_PALETTE.teal);
  assert.equal(floorTransitionColorFor("stairs"), CRYPT_PALETTE.gold);
  assert.equal(floorTransitionColorFor("crossfade"), CRYPT_PALETTE.cyan);

  // Snapshot sync: enemy HP/guardian, floor/wave, inferno charge, ward active, strike ring.
  const simulation = createCombatSimulation({ seed: 1, autoBattle: false });
  simulation.advance(50);
  const liveSnapshot = simulation.getSnapshot();
  const synced = syncCryptSnapshot(baseState, liveSnapshot);
  assert.equal(synced.enemy.id, liveSnapshot.enemy.id);
  assert.equal(synced.enemy.hpRatio, 1);
  assert.equal(synced.enemy.guardian, false);
  assert.equal(synced.floor, 1);
  assert.equal(synced.wave, 1);
  const guardianSnapshot = {
    ...liveSnapshot,
    enemy: { ...liveSnapshot.enemy, id: "guardian-f5-w5-1", name: "Vault Sentinel", levelLabel: "GUARDIAN" },
    skills: liveSnapshot.skills.map((skill) => (skill.id === "inferno" ? { ...skill, state: "charging", charge: 0.8 } : skill.id === "ward" ? { ...skill, state: "active" } : skill)),
    strike: { state: "ready", timing: { windowOpen: true, windowMs: 1200, ringProgress: 0.7 } },
  };
  const guardianState = syncCryptSnapshot(synced, guardianSnapshot);
  assert.equal(guardianState.enemy.guardian, true);
  assert.equal(guardianState.infernoCharge, 0.8);
  assert.equal(guardianState.wardActive, true);
  assert.deepEqual(guardianState.strikeRing, { open: true, progress: 0.7 });

  // Telegraph cues: shape/colour/label and countdown progress from remainingMs.
  const dodge = applyCryptEvent(guardianState, telegraphEvent("dodge", 900, 1200), 1000);
  const dodgeActivity = resolveCryptActivity(dodge, 1010);
  assert.equal(dodgeActivity.telegraphVisual.shape, "chevrons");
  assert.equal(dodgeActivity.telegraphVisual.color, CRYPT_PALETTE.gold);
  assert.equal(dodgeActivity.telegraphVisual.label, "dodge-shift");
  assert.ok(Math.abs(dodgeActivity.telegraphVisual.progress - 0.25) < 1e-9);
  const colorblindDodge = applyCryptProjection(dodge, { colorblind: "deuteranopia" });
  assert.equal(resolveCryptActivity(colorblindDodge, 1010).telegraphVisual.color, CRYPT_PALETTE.gold);
  const interrupt = applyCryptEvent(guardianState, telegraphEvent("interrupt", 600, 1200), 1000);
  assert.equal(resolveCryptActivity(interrupt, 1010).telegraphVisual.shape, "diamond");
  assert.equal(resolveCryptActivity(applyCryptProjection(interrupt, { colorblind: "deuteranopia" }), 1010).telegraphVisual.color, CRYPT_PALETTE.bone);
  assert.equal(resolveCryptActivity(applyCryptProjection(interrupt, { colorblind: "tritanopia" }), 1010).telegraphVisual.color, CRYPT_PALETTE.crimson);
  const ended = applyCryptEvent(dodge, { type: "telegraph:end", telegraphId: "t-dodge", blocked: true }, 1100);
  assert.equal(ended.telegraph, null);
  const endedActivity = resolveCryptActivity(ended, 1110);
  assert.equal(endedActivity.telegraphOutcome.blocked, true);
  assert.equal(endedActivity.telegraphOutcome.color, CRYPT_PALETTE.teal);
  assert.equal(resolveCryptActivity(applyCryptEvent(dodge, { type: "telegraph:end", telegraphId: "t-dodge", blocked: false }, 1100), 1110).telegraphOutcome.color, CRYPT_PALETTE.crimson);
  assert.equal(resolveCryptActivity(ended, 1100 + CRYPT_TIMINGS.telegraphOutcomeMs + 1).telegraphOutcome, null);

  // Damage pulses decay and respect flash intensity / reduced motion.
  const damaged = applyCryptEvent(guardianState, { type: "enemy:damage", enemyId: guardianState.enemy.id, hp: 190, hpMax: 380, trailingHp: 220 }, 2000);
  assert.equal(damaged.enemy.hpRatio, 0.5);
  assert.equal(resolveCryptActivity(damaged, 2000).enemyHit, 1);
  assert.ok(resolveCryptActivity(damaged, 2000 + CRYPT_TIMINGS.enemyHitMs / 2).enemyHit > 0);
  assert.equal(resolveCryptActivity(damaged, 2000 + CRYPT_TIMINGS.enemyHitMs).enemyHit, 0);
  assert.equal(resolveCryptActivity(applyCryptProjection(damaged, { flashIntensity: "off" }), 2000).enemyHit, 0);
  assert.equal(resolveCryptActivity(applyCryptProjection(damaged, { reduceMotion: true }), 2000).enemyHit, 0);
  const playerDamaged = applyCryptEvent(guardianState, { type: "player:damage", hp: 1200, hpMax: 2400, shield: 144 }, 3000);
  assert.equal(playerDamaged.playerHpRatio, 0.5);
  assert.equal(playerDamaged.playerShieldRatio, 0.06);
  assert.equal(resolveCryptActivity(playerDamaged, 3000).playerHit, 1);
  assert.equal(resolveCryptActivity(playerDamaged, 3000 + CRYPT_TIMINGS.playerHitMs).playerHit, 0);

  // Skill / inferno cues.
  const inferno = applyCryptEvent(guardianState, { type: "skill:started", skillId: "inferno" }, 4000);
  assert.equal(inferno.infernoCharge, 0);
  const infernoActivity = resolveCryptActivity(inferno, 4000);
  assert.equal(infernoActivity.skill.skillId, "inferno");
  assert.equal(infernoActivity.skill.shape, "inferno");
  assert.equal(infernoActivity.skill.color, CRYPT_SKILL_CUES.inferno.color);
  assert.equal(resolveCryptActivity(inferno, 4000 + CRYPT_SKILL_CUES.inferno.durationMs).skill, null);
  assert.equal(resolveCryptActivity(inferno, 4000 + CRYPT_SKILL_CUES.inferno.durationMs / 2).skill.intensity, 0.5);
  assert.equal(applyCryptEvent(inferno, { type: "skill:charge", skillId: "inferno", charge: 0.4 }, 4100).infernoCharge, 0.4);
  assert.equal(applyCryptEvent(inferno, { type: "skill:ready", skillId: "inferno" }, 4200).infernoCharge, 1);
  const warded = applyCryptEvent(guardianState, { type: "skill:started", skillId: "ward" }, 5000);
  assert.equal(warded.wardActive, true);
  assert.equal(applyCryptEvent(warded, { type: "skill:cooldown", skillId: "ward", remainingMs: 3000, totalMs: 3000 }, 5100).wardActive, false);

  // Wave clear pulse + floor change portal/stairs/crossfade cues.
  const wave = applyCryptEvent(guardianState, { type: "wave:clear", wave: 2, wavesTotal: 5 }, 6000);
  assert.equal(wave.wavePulseAtMs, 6000);
  assert.equal(wave.floorProgress, 0.4);
  assert.ok(resolveCryptActivity(wave, 6000).wavePulse > 0);
  assert.equal(resolveCryptActivity(wave, 6000 + CRYPT_TIMINGS.wavePulseMs).wavePulse, 0);
  for (const [transition, color] of [["portal", CRYPT_PALETTE.teal], ["stairs", CRYPT_PALETTE.gold], ["crossfade", CRYPT_PALETTE.cyan]]) {
    const changed = applyCryptEvent(guardianState, { type: "floor:change", current: 5, total: 30, tier: "Ember Vault", direction: "ascent", transition }, 7000);
    assert.equal(changed.floor, 5);
    assert.equal(changed.enemy, null);
    const activity = resolveCryptActivity(changed, 7100);
    assert.equal(activity.floorTransition.transition, transition);
    assert.equal(activity.floorTransition.color, color);
    assert.ok(activity.floorTransition.progress > 0);
    assert.equal(resolveCryptActivity(changed, 7000 + CRYPT_TIMINGS.floorTransitionMs).floorTransition, null);
  }

  // Defeat cue keeps the enemy visible for the defeat animation, then hides it; reduced motion hides immediately.
  const defeated = applyCryptEvent(guardianState, { type: "enemy:defeated", enemyId: guardianState.enemy.id }, 8000);
  assert.equal(defeated.enemy, null);
  assert.ok(defeated.defeatedEnemy);
  const defeatActivity = resolveCryptActivity(defeated, 8000 + CRYPT_TIMINGS.enemyDefeatMs / 2);
  assert.equal(defeatActivity.enemyVisible, true);
  assert.equal(defeatActivity.enemyDefeat.progress, 0.5);
  assert.equal(defeatActivity.enemy.id, guardianState.enemy.id);
  assert.equal(resolveCryptActivity(defeated, 8000 + CRYPT_TIMINGS.enemyDefeatMs).enemyVisible, false);
  assert.equal(resolveCryptActivity(applyCryptProjection(defeated, { reduceMotion: true }), 8010).enemyVisible, false);
  const afterSnapshot = syncCryptSnapshot(defeated, { ...guardianSnapshot, enemy: null });
  assert.equal(afterSnapshot.enemy, null);
  assert.ok(afterSnapshot.defeatedEnemy, "snapshot clearing the enemy keeps the defeat pulse");
  const respawned = syncCryptSnapshot(afterSnapshot, guardianSnapshot);
  assert.equal(respawned.defeatedEnemy, null);
  assert.ok(respawned.enemy);
});

test("Tier 1 crypt stage reacts to live combat controller snapshots and events", () => {
  const harness = makeLiveHarness();
  const { controller, settings, stage, step } = harness;
  controller.commands.setAutoBattle(false);
  harness.flush();
  step(50);
  const spawned = controller.snapshot().combat;
  assert.ok(spawned.enemy, "first fixed step spawns an enemy");
  assert.equal(stage.cryptState().enemy.id, spawned.enemy.id);
  let inspect = stage.inspect();
  assert.equal(inspect.enemyVisible, true);
  assert.equal(inspect.enemyArchetype, "crypt");

  // Telegraph window starts after TELEGRAPH_FIRST_DELAY_MS and maps to the block ring visual.
  step(1850);
  assert.ok(stage.cryptState().telegraph, "telegraph:start reached the stage");
  inspect = stage.inspect();
  assert.equal(inspect.telegraphVisible, true);
  assert.equal(inspect.telegraphShape, "ring");
  assert.equal(inspect.telegraphColor, CRYPT_PALETTE.cyan);

  // Enemy damage event produces a hit cue and updated HP ratio.
  controller.commands.strikeTap();
  harness.flush();
  stage.update(harness.now(), harness.now());
  assert.ok(stage.cryptActivity().enemyHit > 0, "enemy:damage drives the hit cue");
  assert.ok(stage.inspect().enemyHpRatio < 1);
  step(CRYPT_TIMINGS.enemyHitMs + 20);
  assert.equal(stage.cryptActivity().enemyHit, 0, "hit cue decays");

  // Inferno charge accumulates; casting it fires skill:started + defeat + wave:clear cues.
  step(12000);
  assert.equal(stage.cryptState().infernoCharge, 1);
  const beforeCast = stage.inspect();
  assert.equal(beforeCast.enemyVisible, true);
  controller.commands.skillTap("inferno");
  harness.flush();
  stage.update(harness.now(), harness.now());
  assert.equal(stage.cryptActivity().skill.skillId, "inferno");
  assert.equal(stage.inspect().infernoVisible, true);
  assert.equal(stage.cryptState().enemy, null, "inferno defeats the wave-1 enemy");
  assert.ok(stage.cryptState().defeatedEnemy, "defeat pulse keeps the enemy for its animation");
  assert.ok(stage.inspect().enemyVisible);
  assert.ok(stage.inspect().wavePulse > 0, "enemy defeat emits wave:clear and pulses the rune ring");
  step(CRYPT_TIMINGS.enemyDefeatMs + 20);
  assert.equal(stage.inspect().enemyVisible, false, "enemy hides after the defeat animation");

  // Floor change shows the portal/stairs transition cue and updates the stage floor.
  controller.commands.ascendFloor();
  harness.flush();
  stage.update(harness.now(), harness.now());
  assert.equal(stage.cryptState().floor, 2);
  assert.equal(stage.inspect().portalVisible, true);
  assert.equal(stage.inspect().portalTransition, "stairs");
  assert.equal(stage.inspect().portalColor, CRYPT_PALETTE.gold);
  step(CRYPT_TIMINGS.floorTransitionMs + 50);
  assert.equal(stage.inspect().portalVisible, false);
  assert.equal(stage.inspect().floor, 2);

  controller.commands.descendFloor();
  harness.flush();
  stage.update(harness.now(), harness.now());
  assert.equal(stage.inspect().portalVisible, true);
  assert.equal(stage.inspect().portalTransition, "crossfade");
  assert.equal(stage.inspect().portalColor, CRYPT_PALETTE.cyan);

  // Shared settings projection: reduced motion, flash off, colour-blind and low quality.
  controller.commands.updateSetting("reduceMotion", true);
  harness.flush();
  assert.equal(stage.cryptState().projection.reduceMotion, true);
  controller.commands.updateSetting("flashIntensity", "off");
  controller.commands.updateSetting("colorblind", "deuteranopia");
  harness.flush();
  stage.applyProjection(projectSceneSettings(settings.get(), "mid", false));
  stage.handleEvent(telegraphEvent("interrupt", 600, 1200), harness.now());
  stage.handleEvent({ type: "enemy:damage", enemyId: "e-1", hp: 1, hpMax: 2, trailingHp: 2 }, harness.now());
  stage.update(harness.now(), harness.now());
  inspect = stage.inspect();
  assert.equal(inspect.telegraphShape, "diamond");
  assert.equal(inspect.telegraphColor, CRYPT_PALETTE.bone);
  assert.equal(inspect.enemyHit, 0, "flash off disables hit flashes");
  stage.applyProjection(projectSceneSettings({ ...settings.get(), reduceMotion: false, flashIntensity: "full" }, "low", false));
  stage.update(harness.now(), harness.now());
  inspect = stage.inspect();
  assert.equal(inspect.embersVisible, false, "low tier uses reduced effects");
  assert.equal(inspect.torchLights, 0);
  stage.applyProjection(projectSceneSettings({ ...settings.get(), reduceMotion: false, flashIntensity: "full" }, "mid", false));
  stage.update(harness.now(), harness.now());
  inspect = stage.inspect();
  assert.equal(inspect.embersVisible, true);
  assert.equal(inspect.torchLights, 2);

  controller.dispose();
});
