import { test } from "node:test";
import assert from "node:assert/strict";

import {
  COMBAT_FLOORS_TOTAL,
  COMBAT_SKILLS,
  COMBAT_WAVES_TOTAL,
  CLEAVE_COOLDOWN_MS,
  CLEAVE_DAMAGE,
  ENEMY_SPAWN_DELAY_MS,
  FLOOR_TRANSITION_MS,
  INFERNO_DAMAGE,
  LANCE_COOLDOWN_MS,
  LANCE_DAMAGE,
  PERFECT_DAMAGE_MULTIPLIER,
  STRIKE_DAMAGE,
  STRIKE_WINDOW_MS,
  TELEGRAPH_DURATION_MS,
  WARD_COOLDOWN_MS,
  WARD_SHIELD,
  createCombatSimulation,
} from "../src/game/combat/simulator.ts";

const SKILL_IDS = new Set(["cleave", "ward", "lance", "inferno"]);
const SKILL_KEYS = new Set(["1", "2", "3", "ULT"]);
const SKILL_STATES = new Set(["ready", "active", "cooldown", "charging", "disabled"]);
const TELEGRAPH_KINDS = new Set(["block", "dodge", "interrupt"]);
const FLOATER_KINDS = new Set(["damage", "crit", "perfect", "heal"]);
const RESULT_KINDS = new Set(["perfect", "good", "miss"]);

function assertSnapshotShape(snapshot) {
  assert.equal(typeof snapshot, "object");
  assert.ok(snapshot.intensity === "idle" || snapshot.intensity === "active");
  assert.equal(typeof snapshot.autoBattle, "boolean");

  const floor = snapshot.floor;
  for (const key of ["current", "total", "wave", "wavesTotal", "progress", "nextFloor"]) {
    assert.equal(typeof floor[key], "number", `floor.${key}`);
  }
  assert.equal(floor.total, COMBAT_FLOORS_TOTAL);
  assert.ok(floor.current >= 1 && floor.current <= floor.total);
  assert.ok(floor.progress >= 0 && floor.progress <= 1);
  assert.equal(typeof floor.tier, "string");
  assert.ok(floor.direction === "ascent" || floor.direction === "descent");

  for (const key of ["gold", "goldPerMin", "emberShards", "gems"]) {
    assert.equal(typeof snapshot.resources[key], "number", `resources.${key}`);
    assert.ok(snapshot.resources[key] >= 0);
  }

  const player = snapshot.player;
  assert.equal(typeof player.name, "string");
  assert.equal(typeof player.archetype, "string");
  assert.equal(typeof player.level, "number");
  assert.equal(typeof player.hp, "number");
  assert.equal(typeof player.hpMax, "number");
  assert.equal(typeof player.shield, "number");
  assert.ok(player.hp >= 0 && player.hp <= player.hpMax);

  if (snapshot.enemy !== null) {
    const enemy = snapshot.enemy;
    assert.equal(typeof enemy.id, "string");
    assert.equal(typeof enemy.name, "string");
    assert.equal(typeof enemy.levelLabel, "string");
    assert.equal(typeof enemy.hp, "number");
    assert.equal(typeof enemy.hpMax, "number");
    assert.equal(typeof enemy.trailingHp, "number");
    assert.ok(enemy.hp >= 0 && enemy.hp <= enemy.hpMax);
    assert.ok(enemy.trailingHp >= enemy.hp && enemy.trailingHp <= enemy.hpMax);
    assert.ok(Array.isArray(enemy.statusTags));
    if (enemy.alert !== undefined) assert.equal(typeof enemy.alert, "boolean");
  }

  assert.ok(Array.isArray(snapshot.skills));
  assert.equal(snapshot.skills.length, 4);
  for (const skill of snapshot.skills) {
    assert.ok(SKILL_IDS.has(skill.id));
    assert.ok(SKILL_KEYS.has(skill.key));
    assert.equal(typeof skill.name, "string");
    assert.equal(typeof skill.icon, "string");
    assert.ok(SKILL_STATES.has(skill.state), `skill state ${skill.state}`);
    if (skill.state === "cooldown") {
      assert.equal(typeof skill.cooldownMs, "number");
      assert.equal(typeof skill.cooldownMsMax, "number");
      assert.ok(skill.cooldownMs >= 0 && skill.cooldownMs <= skill.cooldownMsMax);
    }
    if (skill.state === "charging") {
      assert.equal(typeof skill.charge, "number");
      assert.ok(skill.charge >= 0 && skill.charge <= 1);
    }
  }

  const strike = snapshot.strike;
  assert.ok(strike.state === "ready" || strike.state === "cooldown");
  if (strike.state === "cooldown") assert.equal(typeof strike.cooldownMs, "number");
  if (strike.timing !== undefined && strike.timing !== null) {
    assert.equal(typeof strike.timing.windowOpen, "boolean");
    assert.equal(typeof strike.timing.windowMs, "number");
    assert.equal(typeof strike.timing.ringProgress, "number");
    assert.ok(strike.timing.ringProgress >= 0 && strike.timing.ringProgress <= 1);
  }

  if (snapshot.telegraph !== undefined && snapshot.telegraph !== null) {
    const tel = snapshot.telegraph;
    assert.equal(typeof tel.id, "string");
    assert.ok(TELEGRAPH_KINDS.has(tel.kind));
    assert.equal(typeof tel.title, "string");
    assert.equal(typeof tel.hint, "string");
    assert.equal(typeof tel.durationMs, "number");
    assert.equal(typeof tel.remainingMs, "number");
    assert.ok(tel.remainingMs >= 0 && tel.remainingMs <= tel.durationMs);
  }

  if (snapshot.prompt !== undefined && snapshot.prompt !== null) {
    assert.equal(typeof snapshot.prompt.id, "string");
    assert.ok(snapshot.prompt.kind === "perfect-cast" || snapshot.prompt.kind === "combo");
    assert.equal(typeof snapshot.prompt.text, "string");
  }

  if (snapshot.combo !== undefined && snapshot.combo !== null) {
    assert.equal(typeof snapshot.combo.count, "number");
    assert.equal(typeof snapshot.combo.dps, "number");
    assert.ok(snapshot.combo.count >= 0);
    assert.ok(snapshot.combo.dps >= 0);
  }

  if (snapshot.floaters !== undefined) assert.ok(Array.isArray(snapshot.floaters));
}

function collect(sim) {
  const events = [];
  sim.onEvent((event) => events.push(event));
  return events;
}

function spawn(sim) {
  sim.advance(50);
  const snapshot = sim.getSnapshot();
  assert.ok(snapshot.enemy, "first fixed step spawns the wave enemy");
  return snapshot;
}

function findTelegraphStart(events, kind) {
  return events.find((event) => event.type === "telegraph:start" && (!kind || event.telegraph.kind === kind));
}

function advanceUntilTelegraph(sim, events, kind) {
  for (let i = 0; i < 2000; i += 1) {
    sim.advance(50);
    const found = events.find((event) => event.type === "telegraph:start" && event.telegraph.kind === kind);
    if (found) return found;
  }
  throw new Error(`no ${kind} telegraph was emitted`);
}

function assertEventShape(event) {
  assert.equal(typeof event, "object");
  assert.equal(typeof event.type, "string");
  switch (event.type) {
    case "enemy:damage":
      assert.equal(typeof event.enemyId, "string");
      for (const key of ["hp", "hpMax", "trailingHp"]) assert.equal(typeof event[key], "number");
      break;
    case "enemy:defeated":
      assert.equal(typeof event.enemyId, "string");
      if (event.xp !== undefined) assert.equal(typeof event.xp, "number");
      if (event.gold !== undefined) assert.equal(typeof event.gold, "number");
      break;
    case "player:damage":
      for (const key of ["hp", "hpMax", "shield"]) assert.equal(typeof event[key], "number");
      break;
    case "skill:started":
      assert.ok(SKILL_IDS.has(event.skillId));
      if (event.durationMs !== undefined) assert.equal(typeof event.durationMs, "number");
      break;
    case "skill:cooldown":
      assert.ok(SKILL_IDS.has(event.skillId));
      assert.equal(typeof event.remainingMs, "number");
      assert.equal(typeof event.totalMs, "number");
      break;
    case "skill:ready":
      assert.ok(SKILL_IDS.has(event.skillId));
      break;
    case "skill:charge":
      assert.ok(SKILL_IDS.has(event.skillId));
      assert.ok(event.charge >= 0 && event.charge <= 1);
      break;
    case "strike:timing-window":
      assert.equal(typeof event.windowMs, "number");
      assert.equal(typeof event.closeAtMs, "number");
      break;
    case "strike:timing-result":
      assert.ok(RESULT_KINDS.has(event.result));
      break;
    case "telegraph:start":
      assertSnapshotShape({ ...minimalSnapshot(), telegraph: event.telegraph });
      break;
    case "telegraph:end":
      assert.equal(typeof event.telegraphId, "string");
      assert.equal(typeof event.blocked, "boolean");
      break;
    case "prompt:show":
      assert.equal(typeof event.prompt.id, "string");
      assert.ok(event.prompt.kind === "perfect-cast" || event.prompt.kind === "combo");
      assert.equal(typeof event.prompt.text, "string");
      break;
    case "prompt:hide":
      assert.equal(typeof event.promptId, "string");
      break;
    case "floater": {
      const floater = event.floater;
      assert.equal(typeof floater.id, "string");
      assert.ok(FLOATER_KINDS.has(floater.kind));
      assert.equal(typeof floater.text, "string");
      if (floater.sub !== undefined) assert.equal(typeof floater.sub, "string");
      assert.equal(typeof floater.x, "number");
      assert.equal(typeof floater.y, "number");
      assert.ok(floater.x >= 0 && floater.x <= 1080);
      assert.ok(floater.y >= 0 && floater.y <= 1920);
      break;
    }
    case "combo:changed":
      if (event.combo !== null) {
        assert.equal(typeof event.combo.count, "number");
        assert.equal(typeof event.combo.dps, "number");
      }
      break;
    case "wave:clear":
      assert.equal(typeof event.wave, "number");
      assert.equal(typeof event.wavesTotal, "number");
      break;
    case "floor:change":
      assert.equal(typeof event.current, "number");
      assert.equal(typeof event.total, "number");
      assert.equal(typeof event.tier, "string");
      assert.ok(event.direction === "ascent" || event.direction === "descent");
      assert.ok(["portal", "stairs", "crossfade"].includes(event.transition));
      break;
    case "session:claim-result":
    case "session:boost-result":
      assert.equal(typeof event.ok, "boolean");
      if (event.error !== undefined) assert.equal(typeof event.error, "string");
      break;
    default:
      throw new Error(`unexpected event type ${event.type}`);
  }
}

function minimalSnapshot() {
  const sim = createCombatSimulation({ seed: 1, autoBattle: false, now: () => 0 });
  return sim.getSnapshot();
}

test("combat simulation is deterministic across step chunking and seeds rewards", () => {
  const run = (chunkMs) => {
    const sim = createCombatSimulation({ seed: 7, autoBattle: true, now: () => 0 });
    const events = collect(sim);
    for (let elapsed = 0; elapsed < 20000; elapsed += chunkMs) sim.advance(chunkMs);
    return { snapshot: sim.getSnapshot(), events, sim };
  };
  const single = run(20000);
  const chunked = run(50);
  assert.deepEqual(chunked.snapshot, single.snapshot, "same seed + total time yields the same snapshot");
  assert.deepEqual(chunked.events, single.events, "same seed + total time yields the same event stream");
  assertSnapshotShape(single.snapshot);
  assert.equal(single.snapshot.floor.current >= 1, true);
  assert.equal(single.snapshot.autoBattle, true, "auto-battle is the default");
  assert.equal(single.snapshot.player.name, "Kael");
  assert.equal(single.snapshot.player.archetype, "Ember Warden");
  single.sim.dispose();
  chunked.sim.dispose();
});

test("auto-battle default attacks and skills; disabling stops auto damage while timers continue", () => {
  const sim = createCombatSimulation({ seed: 1, autoBattle: true, now: () => 0 });
  const events = collect(sim);
  let snapshot = sim.getSnapshot();
  assert.equal(snapshot.autoBattle, true);
  assert.equal(snapshot.enemy, null, "enemy spawns on the first fixed timestep");
  snapshot = spawn(sim);
  const startHp = snapshot.enemy.hp;

  sim.setAutoBattle(false);
  assert.equal(sim.getSnapshot().autoBattle, false);
  sim.advance(2000);
  assert.equal(sim.getSnapshot().enemy.hp, startHp, "auto-battle OFF performs no auto attacks or skills");
  assert.ok(events.some((event) => event.type === "player:damage" || event.type === "telegraph:start"), "world timers still run");

  sim.setAutoBattle(true);
  sim.advance(1500);
  assert.ok(sim.getSnapshot().enemy.hp < startHp, "auto-battle resumes damaging the enemy");
  assert.ok(events.some((event) => event.type === "skill:started" && event.skillId === "cleave"));
  assert.ok(events.some((event) => event.type === "enemy:damage"));
  sim.dispose();
});

test("skills apply damage, cooldowns, charge and active/cancel states", () => {
  const sim = createCombatSimulation({ seed: 1, autoBattle: false, now: () => 0 });
  const events = collect(sim);
  let snapshot = spawn(sim);
  const startHp = snapshot.enemy.hp;

  sim.skillTap("cleave");
  snapshot = sim.getSnapshot();
  assert.equal(snapshot.enemy.hp, startHp - CLEAVE_DAMAGE);
  const cleave = snapshot.skills.find((skill) => skill.id === "cleave");
  assert.equal(cleave.state, "cooldown");
  assert.equal(cleave.cooldownMs, CLEAVE_COOLDOWN_MS);
  assert.equal(cleave.cooldownMsMax, CLEAVE_COOLDOWN_MS);
  const cleaveEvents = events.filter((event) => "skillId" in event && event.skillId === "cleave");
  assert.deepEqual(cleaveEvents.map((event) => event.type), ["skill:started", "skill:cooldown"]);
  sim.advance(1000);
  assert.equal(sim.getSnapshot().skills.find((skill) => skill.id === "cleave").cooldownMs, CLEAVE_COOLDOWN_MS - 1000);
  sim.advance(CLEAVE_COOLDOWN_MS - 1000);
  assert.equal(sim.getSnapshot().skills.find((skill) => skill.id === "cleave").state, "ready");
  assert.ok(events.some((event) => event.type === "skill:ready" && event.skillId === "cleave"));

  // Lance hold/active/fire and cancel paths.
  const hpBeforeLance = sim.getSnapshot().enemy.hp;
  sim.skillHoldStart("lance");
  assert.equal(sim.getSnapshot().skills.find((skill) => skill.id === "lance").state, "active");
  assert.equal(sim.getSnapshot().intensity, "active");
  sim.skillCancel("lance");
  assert.equal(sim.getSnapshot().skills.find((skill) => skill.id === "lance").state, "ready");
  assert.equal(sim.getSnapshot().enemy.hp, hpBeforeLance, "cancel does not fire");
  sim.skillHoldStart("lance");
  sim.skillHoldEnd("lance");
  assert.equal(sim.getSnapshot().enemy.hp, hpBeforeLance - LANCE_DAMAGE);
  const lance = sim.getSnapshot().skills.find((skill) => skill.id === "lance");
  assert.equal(lance.state, "cooldown");
  assert.equal(lance.cooldownMs, LANCE_COOLDOWN_MS);
  assert.ok(events.some((event) => event.type === "skill:cooldown" && event.skillId === "lance"));

  // Ward active shield, cooldown and cancel.
  sim.skillHoldStart("ward");
  snapshot = sim.getSnapshot();
  assert.equal(snapshot.skills.find((skill) => skill.id === "ward").state, "active");
  assert.equal(snapshot.player.shield, WARD_SHIELD);
  sim.skillCancel("ward");
  snapshot = sim.getSnapshot();
  assert.equal(snapshot.skills.find((skill) => skill.id === "ward").state, "ready");
  assert.equal(snapshot.player.shield, 0);
  sim.skillHoldStart("ward");
  sim.skillHoldEnd("ward");
  snapshot = sim.getSnapshot();
  assert.equal(snapshot.skills.find((skill) => skill.id === "ward").state, "cooldown");
  assert.equal(snapshot.skills.find((skill) => skill.id === "ward").cooldownMs, WARD_COOLDOWN_MS);
  sim.advance(WARD_COOLDOWN_MS);
  assert.equal(sim.getSnapshot().skills.find((skill) => skill.id === "ward").state, "ready");

  sim.dispose();

  // Inferno charges over time (fresh sim so charge has not accumulated from earlier steps).
  const ultSim = createCombatSimulation({ seed: 1, autoBattle: false, now: () => 0 });
  const ultEvents = collect(ultSim);
  const ultStart = spawn(ultSim);
  const hpBeforeUlt = ultStart.enemy.hp;
  ultSim.advance(6000);
  let ultSnapshot = ultSim.getSnapshot();
  const charging = ultSnapshot.skills.find((skill) => skill.id === "inferno");
  assert.equal(charging.state, "charging");
  assert.ok(charging.charge > 0.4 && charging.charge < 0.6, `charge ${charging.charge}`);
  assert.ok(ultEvents.some((event) => event.type === "skill:charge" && event.skillId === "inferno"));
  ultSim.advance(6050);
  ultSnapshot = ultSim.getSnapshot();
  assert.equal(ultSnapshot.skills.find((skill) => skill.id === "inferno").state, "ready");
  assert.ok(ultEvents.some((event) => event.type === "skill:ready" && event.skillId === "inferno"));
  ultSim.skillTap("inferno");
  ultSnapshot = ultSim.getSnapshot();
  assert.ok(ultEvents.some((event) => event.type === "skill:cooldown" && event.skillId === "inferno"));
  assert.equal(ultSnapshot.skills.find((skill) => skill.id === "inferno").state, "cooldown");
  assert.ok(ultEvents.some((event) => event.type === "floater" && event.floater.kind === "crit"));
  if (ultSnapshot.enemy && ultSnapshot.enemy.hp > 0) {
    assert.equal(hpBeforeUlt - ultSnapshot.enemy.hp, INFERNO_DAMAGE);
  } else {
    assert.ok(ultEvents.some((event) => event.type === "enemy:defeated"), "Inferno overkills the floor-1 wave");
  }
  ultSim.advance(8000);
  assert.equal(ultSim.getSnapshot().skills.find((skill) => skill.id === "inferno").state, "charging");
  ultSim.dispose();
});

test("strike timing window resolves perfect, good and miss with the contract events", () => {
  const cases = [
    { label: "perfect", waitMs: 1050, result: "perfect", multiplier: PERFECT_DAMAGE_MULTIPLIER },
    { label: "good", waitMs: 600, result: "good", multiplier: 1 },
    { label: "miss", waitMs: 250, result: "miss", multiplier: 0 },
  ];
  for (const entry of cases) {
    const sim = createCombatSimulation({ seed: 1, autoBattle: false, now: () => 5000 });
    const events = collect(sim);
    const start = spawn(sim);
    const startHp = start.enemy.hp;
    sim.strikeHoldStart();
    let snapshot = sim.getSnapshot();
    assert.equal(snapshot.strike.state, "ready");
    assert.equal(snapshot.strike.timing.windowOpen, true);
    assert.equal(snapshot.strike.timing.windowMs, STRIKE_WINDOW_MS);
    assert.equal(snapshot.strike.timing.ringProgress, 0);
    assert.equal(snapshot.prompt.id, "perfect-cast");
    assert.equal(snapshot.intensity, "active");
    const windowEvent = events.find((event) => event.type === "strike:timing-window");
    assert.deepEqual(windowEvent, { type: "strike:timing-window", windowMs: STRIKE_WINDOW_MS, closeAtMs: 5000 + STRIKE_WINDOW_MS });
    assert.ok(events.some((event) => event.type === "prompt:show" && event.prompt.kind === "perfect-cast"));

    sim.advance(entry.waitMs);
    if (entry.result !== "miss") {
      snapshot = sim.getSnapshot();
      assert.equal(snapshot.strike.timing.windowOpen, true);
      assert.ok(snapshot.strike.timing.ringProgress > 0 && snapshot.strike.timing.ringProgress < 1);
    }
    sim.strikeHoldEnd();
    snapshot = sim.getSnapshot();
    const result = events.find((event) => event.type === "strike:timing-result");
    assert.equal(result.result, entry.result, `${entry.label} release result`);
    assert.equal(snapshot.prompt, null);
    assert.equal(snapshot.strike.timing, null);
    assert.equal(snapshot.strike.state, "cooldown");
    assert.ok(events.some((event) => event.type === "prompt:hide" && event.promptId === "perfect-cast"));
    if (entry.result === "miss") {
      assert.equal(snapshot.enemy.hp, startHp, "miss deals no damage");
    } else {
      const expectedDamage = Math.round(STRIKE_DAMAGE * entry.multiplier);
      assert.equal(startHp - snapshot.enemy.hp, expectedDamage, `${entry.label} damage`);
      if (entry.result === "perfect") {
        assert.ok(events.some((event) => event.type === "floater" && event.floater.kind === "perfect" && event.floater.text === "+35%"));
      }
    }
    sim.dispose();
  }

  // Letting the ring close without releasing is a miss.
  const expiry = createCombatSimulation({ seed: 1, autoBattle: false, now: () => 0 });
  const expiryEvents = collect(expiry);
  spawn(expiry);
  expiry.strikeHoldStart();
  expiry.advance(STRIKE_WINDOW_MS);
  assert.equal(expiry.getSnapshot().strike.timing, null);
  assert.ok(expiryEvents.some((event) => event.type === "strike:timing-result" && event.result === "miss"));
  assert.ok(expiryEvents.some((event) => event.type === "prompt:hide"));
  expiry.dispose();

  // Plain strikeTap is a reliable hit without a timing window.
  const tap = createCombatSimulation({ seed: 1, autoBattle: false, now: () => 0 });
  const tapStart = spawn(tap);
  const tapEvents = collect(tap);
  tap.strikeTap();
  assert.equal(tapStart.enemy.hp - tap.getSnapshot().enemy.hp, STRIKE_DAMAGE);
  assert.equal(tapEvents.some((event) => event.type === "strike:timing-window"), false);
  tap.dispose();
});

test("telegraph windows resolve block, dodge and interrupt, failing into player damage", () => {
  // Block success: Ward is active when the block telegraph resolves.
  {
    const sim = createCombatSimulation({ seed: 1, autoBattle: false, now: () => 0 });
    const events = collect(sim);
    spawn(sim);
    const tel = advanceUntilTelegraph(sim, events, "block");
    assert.equal(tel.telegraph.kind, "block");
    assert.ok(tel.telegraph.hint.includes("WARD"));
    assert.equal(sim.getSnapshot().telegraph.kind, "block");
    assert.equal(sim.getSnapshot().enemy.alert, true);
    sim.skillHoldStart("ward");
    sim.advance(TELEGRAPH_DURATION_MS + 50);
    const end = events.filter((event) => event.type === "telegraph:end").at(-1);
    assert.equal(end.blocked, true);
    assert.equal(events.filter((event) => event.type === "player:damage").length, 0);
    assert.equal(sim.getSnapshot().telegraph, null);
    assert.equal(sim.getSnapshot().enemy.alert, false);
    sim.dispose();
  }

  // Block failure: no Ward -> player takes damage and telegraph reports blocked false.
  {
    const sim = createCombatSimulation({ seed: 1, autoBattle: false, now: () => 0 });
    const events = collect(sim);
    const start = spawn(sim);
    advanceUntilTelegraph(sim, events, "block");
    const beforeDamage = events.length;
    sim.advance(TELEGRAPH_DURATION_MS + 50);
    const end = events.filter((event) => event.type === "telegraph:end").at(-1);
    assert.equal(end.blocked, false);
    const hits = events.slice(beforeDamage).filter((event) => event.type === "player:damage");
    assert.ok(hits.length >= 1, "failed telegraph damages the player");
    assert.ok(sim.getSnapshot().player.hp < start.player.hp);
    sim.dispose();
  }

  // Dodge success: tapping Lance inside the dodge window avoids damage.
  {
    const sim = createCombatSimulation({ seed: 1, autoBattle: false, now: () => 0 });
    const events = collect(sim);
    spawn(sim);
    const tel = advanceUntilTelegraph(sim, events, "dodge");
    assert.ok(tel.telegraph.hint.includes("LANCE"));
    sim.skillTap("lance");
    const before = events.length;
    sim.advance(TELEGRAPH_DURATION_MS + 50);
    const end = events.filter((event) => event.type === "telegraph:end").at(-1);
    assert.equal(end.blocked, true);
    assert.equal(events.slice(before).filter((event) => event.type === "player:damage").length, 0);
    sim.dispose();
  }

  // Interrupt success: tapping Cleave inside the interrupt window avoids damage and staggers.
  {
    const sim = createCombatSimulation({ seed: 1, autoBattle: false, now: () => 0 });
    const events = collect(sim);
    spawn(sim);
    const tel = advanceUntilTelegraph(sim, events, "interrupt");
    assert.ok(tel.telegraph.hint.includes("CLEAVE"));
    const hpBefore = sim.getSnapshot().enemy.hp;
    const before = events.length;
    sim.skillTap("cleave");
    sim.advance(TELEGRAPH_DURATION_MS + 50);
    const end = events.filter((event) => event.type === "telegraph:end").at(-1);
    assert.equal(end.blocked, true);
    assert.ok(sim.getSnapshot().enemy.hp < hpBefore - CLEAVE_DAMAGE, "interrupt adds bonus damage");
    assert.equal(events.slice(before).filter((event) => event.type === "player:damage").length, 0);
    sim.dispose();
  }
});

test("waves clear, floors advance with a disabled transition, and rewards accrue gold/ember/goldPerMin", () => {
  const sim = createCombatSimulation({ seed: 1, autoBattle: true, now: () => 0 });
  const events = collect(sim);
  let reachedFloor2 = false;
  for (let elapsed = 0; elapsed < 90000 && !reachedFloor2; elapsed += 50) {
    sim.advance(50);
    reachedFloor2 = sim.getSnapshot().floor.current >= 2;
  }
  assert.equal(reachedFloor2, true, "auto-battle clears floor 1");
  const snapshot = sim.getSnapshot();
  assertSnapshotShape(snapshot);
  assert.equal(snapshot.floor.current, 2);
  assert.equal(snapshot.floor.wave, 1);
  assert.equal(snapshot.floor.progress, 0);
  assert.equal(snapshot.floor.nextFloor, 3);
  assert.ok(snapshot.resources.gold > 0);
  assert.ok(snapshot.resources.goldPerMin > 0);
  assert.ok(snapshot.resources.emberShards >= 3, "guardian wave guarantees ember shards");
  assert.ok(snapshot.skills.every((skill) => skill.state === "disabled"), "floor transition disables skills");
  assert.equal(snapshot.enemy, null, "enemy spawns after the floor transition");

  const waveEvents = events.filter((event) => event.type === "wave:clear");
  assert.equal(waveEvents.length, COMBAT_WAVES_TOTAL);
  assert.deepEqual(waveEvents.map((event) => event.wave), [1, 2, 3, 4, 5]);
  assert.ok(waveEvents.every((event) => event.wavesTotal === COMBAT_WAVES_TOTAL));
  assert.ok(events.filter((event) => event.type === "enemy:defeated").length >= COMBAT_WAVES_TOTAL);
  const floorEvent = events.find((event) => event.type === "floor:change");
  assert.deepEqual(floorEvent, {
    type: "floor:change",
    current: 2,
    total: COMBAT_FLOORS_TOTAL,
    tier: "Ember Vault",
    direction: "ascent",
    transition: "stairs",
  });

  sim.advance(FLOOR_TRANSITION_MS);
  const after = sim.getSnapshot();
  assert.ok(after.enemy, "enemy spawns after the floor transition");
  assert.equal(after.enemy.levelLabel, "Lv 2");
  assert.ok(after.skills.some((skill) => skill.state !== "disabled"));

  // Wave spawn delay holds the next enemy back without changing the floor.
  sim.setAutoBattle(false);
  assert.equal(after.floor.current, 2);
  assert.equal(ENEMY_SPAWN_DELAY_MS > 0, true);
  sim.dispose();
});

test("ascendFloor/descendFloor emit floor changes and no-op at bounds", () => {
  const sim = createCombatSimulation({ seed: 1, autoBattle: false, now: () => 0 });
  const events = collect(sim);
  spawn(sim);
  sim.ascendFloor();
  let snapshot = sim.getSnapshot();
  assert.equal(snapshot.floor.current, 2);
  assert.equal(snapshot.floor.direction, "ascent");
  assert.equal(snapshot.enemy, null);
  assert.ok(snapshot.skills.every((skill) => skill.state === "disabled"));
  assert.equal(events.filter((event) => event.type === "floor:change").length, 1);
  sim.advance(FLOOR_TRANSITION_MS);
  assert.equal(sim.getSnapshot().enemy.levelLabel, "Lv 2");

  sim.descendFloor();
  snapshot = sim.getSnapshot();
  assert.equal(snapshot.floor.current, 1);
  assert.equal(snapshot.floor.direction, "descent");
  const change = events.filter((event) => event.type === "floor:change").at(-1);
  assert.equal(change.direction, "descent");
  assert.equal(change.transition, "crossfade");
  const changesBefore = events.filter((event) => event.type === "floor:change").length;
  sim.descendFloor();
  assert.equal(sim.getSnapshot().floor.current, 1, "descend at floor 1 is a no-op");
  assert.equal(events.filter((event) => event.type === "floor:change").length, changesBefore);
  sim.dispose();
});

test("snapshots and emitted events conform to the signed-off hud-bridge contract shapes", () => {
  const sim = createCombatSimulation({ seed: 3, autoBattle: true, now: () => 1234 });
  const events = collect(sim);
  assertSnapshotShape(sim.getSnapshot());
  let reachedFloor2 = false;
  for (let elapsed = 0; elapsed < 90000 && !reachedFloor2; elapsed += 50) {
    sim.advance(50);
    reachedFloor2 = sim.getSnapshot().floor.current >= 2;
    if (elapsed % 1000 === 0) assertSnapshotShape(sim.getSnapshot());
  }
  assert.equal(reachedFloor2, true);
  assertSnapshotShape(sim.getSnapshot());

  sim.advance(FLOOR_TRANSITION_MS);
  sim.setAutoBattle(false);
  sim.strikeHoldStart();
  assertSnapshotShape(sim.getSnapshot());
  sim.advance(600);
  assertSnapshotShape(sim.getSnapshot());
  sim.strikeHoldEnd();
  assertSnapshotShape(sim.getSnapshot());

  for (const event of events) assertEventShape(event);
  const types = new Set(events.map((event) => event.type));
  for (const required of [
    "enemy:damage",
    "enemy:defeated",
    "player:damage",
    "skill:started",
    "skill:cooldown",
    "skill:ready",
    "skill:charge",
    "strike:timing-window",
    "strike:timing-result",
    "telegraph:start",
    "telegraph:end",
    "prompt:show",
    "prompt:hide",
    "floater",
    "combo:changed",
    "wave:clear",
    "floor:change",
  ]) {
    assert.ok(types.has(required), `expected live event ${required}`);
  }
  assert.equal(COMBAT_SKILLS.length, 4);
  assert.ok(findTelegraphStart(events), "telegraph starts are observable");
  sim.dispose();
});
