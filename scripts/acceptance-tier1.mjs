#!/usr/bin/env node
// Phase 2 slice 7 — Tier 1 end-to-end acceptance on the live shell controller + real
// durable local service (Phase 2 slice 2 persistence).
//
// Drives the actual shell controller (`createShellController`), the real save-sync client
// (`createSaveSyncClient`) and the real durable HTTP service (`createDurableStore` +
// `startHttpServer`) with an injectable wall clock:
//   1. Active play (auto-battle OFF, player commands only): clears floors 1-10 of Tier 1
//      on the live controller, including the floor-5 elite-gate boundary and the floor-10
//      boss/guardian wave, then persists progress/settings through PUT /api/save.
//   2. Reload + service restart: a fresh shell boot from the persisted localStorage
//      snapshot restores the guest token/profile, floorCleared=10, resources and settings.
//   3. Idle return/claim across reload/restart: a profile left idle 9h (8h cap) stops
//      before the floor-5 elite gate, previews floors 1-4 rewards at x2 when a boost is
//      armed, claims through the live controller, replays the same idempotency key after
//      another restart without double-credit, and restores post-claim state.
//   4. Tier-gate idle: the cleared profile at floorCleared=10 previews/claims at the tier
//      gate (stoppedAtTierGate, boss floor idle-unwinnable => 0 rewards) across a service
//      restart without corrupting progress.
//
// Usage: node --import tsx scripts/acceptance-tier1.mjs [--out docs/acceptance/tier1-live-shell.json]
// Exit code 0 iff every check passes.

import { existsSync, mkdtempSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { createDurableStore } from "../src/server/store.ts";
import { startHttpServer } from "../src/server/http-server.mjs";
import { createShellClock } from "../src/app/hud-bridge.ts";
import {
  createSettingsStore,
  createShellController,
  loadSettings,
  osDefaultSettings,
  sanitizeSettings,
} from "../src/app/settings-store.ts";
import { createSaveSyncClient } from "../src/app/save-api.ts";
import { PLAYER_ARCHETYPE, PLAYER_NAME, COMBAT_WAVES_TOTAL } from "../src/game/combat/simulator.ts";
import { TIER1_BALANCE_CONFIG, TIER1_CONFIG_VERSION } from "../src/game/balance/config.ts";

const root = resolve(new URL("..", import.meta.url).pathname);
const args = process.argv.slice(2);
const argValue = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const outFile = argValue("--out") ? resolve(root, argValue("--out")) : null;

const HOUR_MS = 3_600_000;
const STEP_MS = 50;
const PROGRESS_DEBOUNCE_MS = 750;
const SETTINGS_DEBOUNCE_MS = 300;
const ACTIVE_PLAY_DEADLINE_MS = 1_800_000;
const TIER_FLOOR_COUNT = TIER1_BALANCE_CONFIG.tier.floorCount;

const checks = [];
function check(name, pass, detail) {
  checks.push({ name, pass: Boolean(pass), detail: detail === undefined ? null : detail });
  if (!pass) process.stderr.write(`FAIL ${name}${detail === undefined ? "" : `: ${JSON.stringify(detail)}`}\n`);
  return Boolean(pass);
}

const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

async function waitFor(predicate, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await sleep(10);
  }
  return false;
}

class MemoryStorage {
  constructor(entries = {}) {
    this.map = new Map(Object.entries(entries));
  }
  getItem(key) {
    return this.map.has(key) ? this.map.get(key) : null;
  }
  setItem(key, value) {
    this.map.set(key, String(value));
  }
  removeItem(key) {
    this.map.delete(key);
  }
  snapshot() {
    return Object.fromEntries(this.map);
  }
}

function createServerClock(start = 1_800_000_000_000) {
  let value = start;
  return {
    now: () => value,
    current: () => value,
    advance: (ms) => {
      value += ms;
    },
  };
}

async function startService(stateDir, clock) {
  const store = createDurableStore({ stateDir, now: clock.now, logger: () => {} });
  const server = await startHttpServer({
    host: "127.0.0.1",
    port: 0,
    store,
    now: clock.now,
    service: { version: "acceptance", release: "acceptance" },
  });
  return { store, server, url: server.url };
}

async function stopService(service) {
  if (!service) return;
  await service.server.close();
}

async function apiJson(baseUrl, method, path, options = {}) {
  const headers = { ...(options.headers ?? {}) };
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: response.status, headers: response.headers, body };
}

// Mirrors the live `src/main.ts` shell wiring: createSaveSyncClient + createSettingsStore +
// createShellClock + createShellController, with debounced progress/settings PUTs and the
// pagehide flush.
async function createLiveShell({ baseUrl, storage }) {
  const saveSync = createSaveSyncClient({
    storage,
    baseUrl,
    profile: { displayName: PLAYER_NAME, archetype: PLAYER_ARCHETYPE },
  });
  let saveBootstrap = null;
  try {
    saveBootstrap = await saveSync.bootstrap();
  } catch {
    saveBootstrap = null;
  }
  const savedGame = saveBootstrap?.save ?? null;
  const baseSettings = osDefaultSettings(false, false);
  const localSettings = loadSettings(baseSettings, storage);
  const settings = createSettingsStore({ defaults: baseSettings, initial: localSettings, storage });
  if (savedGame) settings.set(sanitizeSettings(savedGame.settings, baseSettings));

  const shellClock = createShellClock(1000);
  const events = [];
  let pendingProgress = null;
  let lastProgressFlushAt = shellClock.now();
  let pendingSettingsTimer = null;
  let disposed = false;

  const initialProgress = savedGame
    ? {
        floorCleared: savedGame.progress.floorCleared,
        floorCount: savedGame.progress.floorCount,
        resources: savedGame.resources,
        playerName: savedGame.player.name,
        archetype: savedGame.player.archetype,
      }
    : undefined;

  const controller = createShellController({
    settings,
    initialScene: { context: "ok", paused: false, quality: "mid" },
    vibration: false,
    now: shellClock.now,
    initialProgress,
    baseUrl,
    getAuthToken: () => saveSync.token(),
    onSaveResponse: (command, response) => {
      saveSync.handleCommandResponse(command, response.body);
    },
    onProgress: (progress) => {
      pendingProgress = progress;
    },
    schedule: (flush) => {
      flush();
      return () => {};
    },
  });
  controller.events((event) => events.push({ atMs: shellClock.now(), event }));

  const settingsSubscription = saveBootstrap?.online
    ? settings.subscribe(() => {
        if (disposed) return;
        if (pendingSettingsTimer !== null) clearTimeout(pendingSettingsTimer);
        pendingSettingsTimer = setTimeout(() => {
          pendingSettingsTimer = null;
          void saveSync.putSettings(settings.get()).catch(() => {});
        }, SETTINGS_DEBOUNCE_MS);
      })
    : null;

  const flushProgress = async (force = false) => {
    if (disposed) return null;
    if (!pendingProgress) return null;
    const nowMs = shellClock.now();
    if (!force && nowMs - lastProgressFlushAt < PROGRESS_DEBOUNCE_MS) return null;
    const progress = pendingProgress;
    pendingProgress = null;
    lastProgressFlushAt = nowMs;
    return saveSync.putProgress(progress);
  };

  const flushSettings = async () => {
    if (pendingSettingsTimer !== null) {
      clearTimeout(pendingSettingsTimer);
      pendingSettingsTimer = null;
    }
    if (!saveBootstrap?.online) return null;
    return saveSync.putSettings(settings.get());
  };

  const close = async () => {
    if (disposed) return;
    if (pendingSettingsTimer !== null) {
      clearTimeout(pendingSettingsTimer);
      pendingSettingsTimer = null;
    }
    await flushProgress(true);
    await flushSettings();
    disposed = true;
    settingsSubscription?.();
    controller.dispose();
    saveSync.dispose();
    settings.dispose();
  };

  return {
    saveSync,
    saveBootstrap,
    savedGame,
    settings,
    shellClock,
    controller,
    events,
    flushProgress,
    flushSettings,
    close,
    storageSnapshot: () => storage.snapshot(),
  };
}

// Active-play policy driven through HudCommands only (auto-battle off):
// Perfect Cast strike at >=88% ring; Cleave/Lance/Inferno when ready; telegraph block =
// hold Ward, dodge = tap Lance, interrupt = tap Cleave.
function driveActiveStep(shell, stepMs) {
  const commands = shell.controller.commands;
  const snapshot = shell.controller.snapshot().combat;
  const enemy = snapshot.enemy;
  const telegraph = snapshot.telegraph;
  const skill = (id) => snapshot.skills.find((entry) => entry.id === id);

  if (telegraph) {
    if (telegraph.kind === "block" && !shell.wardHeld && skill("ward")?.state === "ready") {
      commands.skillHoldStart("ward");
      shell.wardHeld = true;
    } else if (telegraph.kind === "dodge" && skill("lance")?.state === "ready") {
      commands.skillTap("lance");
    } else if (telegraph.kind === "interrupt" && skill("cleave")?.state === "ready") {
      commands.skillTap("cleave");
    }
  } else if (shell.wardHeld) {
    commands.skillHoldEnd("ward");
    shell.wardHeld = false;
  }

  if (snapshot.strike.timing?.windowOpen) {
    if (snapshot.strike.timing.ringProgress >= 0.88) commands.strikeHoldEnd();
  } else if (snapshot.strike.state === "ready" && enemy && !telegraph) {
    commands.strikeHoldStart();
  } else if (enemy && !telegraph) {
    if (skill("inferno")?.state === "ready") commands.skillTap("inferno");
    if (skill("lance")?.state === "ready") commands.skillTap("lance");
    if (skill("cleave")?.state === "ready") commands.skillTap("cleave");
  }
  shell.controller.tick(stepMs);
  shell.shellClock.advance(stepMs);
}

function summarizeActiveEvents(events) {
  const floorChanges = [];
  const waveClears = [];
  const defeated = [];
  const strikeResults = { perfect: 0, good: 0, miss: 0 };
  const telegraphs = { started: 0, blocked: 0, unblocked: 0, byKind: {} };
  for (const entry of events) {
    const event = entry.event;
    if (event.type === "floor:change") {
      floorChanges.push({ current: event.current, direction: event.direction, transition: event.transition, atMs: entry.atMs });
    } else if (event.type === "wave:clear") {
      waveClears.push({ wave: event.wave, atMs: entry.atMs });
    } else if (event.type === "enemy:defeated") {
      defeated.push(event.enemyId);
    } else if (event.type === "strike:timing-result") {
      if (event.result in strikeResults) strikeResults[event.result] += 1;
    } else if (event.type === "telegraph:start") {
      telegraphs.started += 1;
      const kind = event.telegraph?.kind ?? "unknown";
      telegraphs.byKind[kind] = (telegraphs.byKind[kind] ?? 0) + 1;
    } else if (event.type === "telegraph:end") {
      if (event.blocked) telegraphs.blocked += 1;
      else telegraphs.unblocked += 1;
    }
  }
  return { floorChanges, waveClears, defeated, strikeResults, telegraphs };
}

async function scenarioActiveTier1Clear() {
  const stateDir = mkdtempSync(join(tmpdir(), "towerrpg-tier1-active-"));
  const clock = createServerClock();
  const report = {};
  let service = null;
  let shell = null;
  try {
    service = await startService(stateDir, clock);
    const storage1 = new MemoryStorage();
    shell = await createLiveShell({ baseUrl: service.url, storage: storage1 });
    check("active: fresh guest created online", shell.saveBootstrap?.online === true && shell.saveBootstrap?.created === true, {
      online: shell.saveBootstrap?.online,
      created: shell.saveBootstrap?.created,
    });
    const profileId = shell.saveBootstrap?.session?.profileId ?? null;
    const token = shell.saveSync.token();
    check("active: guest bearer token persisted in localStorage", typeof token === "string" && /^[a-f0-9]{64}$/.test(token) && shell.storageSnapshot()["towerrpg.session.v1"] !== undefined, {
      profileId,
      sessionKeyStored: shell.storageSnapshot()["towerrpg.session.v1"] !== undefined,
    });
    check("active: controller starts on floor 1", shell.controller.snapshot().combat.floor.current === 1, {
      floor: shell.controller.snapshot().combat.floor.current,
    });
    shell.controller.commands.setAutoBattle(false);
    shell.wardHeld = false;

    let spawnedGuardians = [];
    let lastEnemyId = null;
    let steps = 0;
    let simulatedMs = 0;
    let minHp = Number.POSITIVE_INFINITY;
    const floorClearedAt = new Map();
    for (; simulatedMs < ACTIVE_PLAY_DEADLINE_MS; simulatedMs += STEP_MS) {
      const beforeFloor = shell.controller.snapshot().combat.floor.current;
      driveActiveStep(shell, STEP_MS);
      clock.advance(STEP_MS);
      steps += 1;
      await shell.flushProgress();
      const snapshot = shell.controller.snapshot().combat;
      minHp = Math.min(minHp, snapshot.player.hp);
      if (snapshot.enemy && snapshot.enemy.id !== lastEnemyId) {
        lastEnemyId = snapshot.enemy.id;
        if (snapshot.enemy.levelLabel === "GUARDIAN") {
          spawnedGuardians.push({ floor: snapshot.floor.current, wave: snapshot.floor.wave, hpMax: snapshot.enemy.hpMax, id: snapshot.enemy.id, atMs: simulatedMs });
        }
      }
      if (snapshot.floor.current !== beforeFloor && snapshot.floor.current > beforeFloor) {
        floorClearedAt.set(beforeFloor, simulatedMs);
      }
      if (snapshot.floor.current > TIER_FLOOR_COUNT) break;
    }
    await shell.flushProgress(true);
    const finalCombat = shell.controller.snapshot().combat;
    const active = summarizeActiveEvents(shell.events);
    const guardianDefeated = active.defeated.filter((id) => id.startsWith("guardian-"));
    const floor5Guardian = guardianDefeated.find((id) => id.startsWith("guardian-f5-")) ?? null;
    const floor10Guardian = guardianDefeated.find((id) => id.startsWith("guardian-f10-")) ?? null;
    const floor5Change = active.floorChanges.find((entry) => entry.current === 5) ?? null;
    const floor10Change = active.floorChanges.find((entry) => entry.current === 10) ?? null;
    const floor11Change = active.floorChanges.find((entry) => entry.current === 11) ?? null;
    const commandCounts = shell.controller.log.reduce((counts, entry) => {
      counts[entry.command] = (counts[entry.command] ?? 0) + 1;
      return counts;
    }, {});
    const allFloorsCleared = Array.from({ length: 10 }, (_, index) => floorClearedAt.has(index + 1)).every(Boolean);

    check("active: cleared floors 1-10 and advanced to floor 11 on the live controller", finalCombat.floor.current === 11 && allFloorsCleared, {
      floor: finalCombat.floor.current,
      simulatedElapsedMs: simulatedMs,
    });
    check("active: all 50 waves (10 floors x 5 waves) cleared", active.waveClears.length === TIER_FLOOR_COUNT * COMBAT_WAVES_TOTAL, {
      waveClears: active.waveClears.length,
      expected: TIER_FLOOR_COUNT * COMBAT_WAVES_TOTAL,
    });
    check("active: floor 5 elite-gate boundary reached via portal and its guardian wave defeated", floor5Change?.transition === "portal" && Boolean(floor5Guardian) && spawnedGuardians.some((g) => g.floor === 5 && g.wave === 5), {
      transition: floor5Change?.transition ?? null,
      guardianSpawn: spawnedGuardians.find((g) => g.floor === 5 && g.wave === 5) ?? null,
      guardianDefeated: floor5Guardian,
    });
    check("active: floor 10 boss/guardian boundary reached via portal and its guardian wave defeated (Tier 1 cleared)", floor10Change?.transition === "portal" && Boolean(floor10Guardian) && spawnedGuardians.some((g) => g.floor === 10 && g.wave === 5) && floor11Change?.current === 11, {
      transition: floor10Change?.transition ?? null,
      guardianSpawn: spawnedGuardians.find((g) => g.floor === 10 && g.wave === 5) ?? null,
      guardianDefeated: floor10Guardian,
      reachedFloor11: floor11Change?.current ?? null,
    });
    check("active: active commands actually used (Perfect Cast strike, skills, telegraph responses); auto-battle OFF", finalCombat.autoBattle === false && (commandCounts.strikeHoldStart ?? 0) > 0 && (commandCounts.skillTap ?? 0) > 0 && active.strikeResults.perfect > 0 && active.telegraphs.started > 0 && active.telegraphs.blocked > 0, {
      autoBattle: finalCombat.autoBattle,
      commandCounts,
      strikes: active.strikeResults,
      telegraphs: active.telegraphs,
    });
    check("active: player HP never reached 0", minHp >= 1, { minHp });

    shell.controller.commands.updateSetting("textScale", 125);
    shell.controller.commands.updateSetting("colorblind", "deuteranopia");
    await shell.flushSettings();
    await sleep(SETTINGS_DEBOUNCE_MS + 50);
    const afterSettingsSave = await shell.saveSync.refresh();
    check("active: progress persisted to server save (floorCleared=10)", afterSettingsSave?.progress?.floorCleared === 10, {
      floorCleared: afterSettingsSave?.progress?.floorCleared ?? null,
      serverResources: afterSettingsSave?.resources ?? null,
      controllerResources: finalCombat.resources,
    });
    check("active: resources persisted to server save", afterSettingsSave !== null && afterSettingsSave.resources.gold === finalCombat.resources.gold && afterSettingsSave.resources.emberShards === finalCombat.resources.emberShards && afterSettingsSave.resources.gems === finalCombat.resources.gems, {
      server: afterSettingsSave?.resources,
      controller: { gold: finalCombat.resources.gold, emberShards: finalCombat.resources.emberShards, gems: finalCombat.resources.gems },
    });
    check("active: settings persisted to server save", afterSettingsSave?.settings?.textScale === 125 && afterSettingsSave?.settings?.colorblind === "deuteranopia", {
      textScale: afterSettingsSave?.settings?.textScale ?? null,
      colorblind: afterSettingsSave?.settings?.colorblind ?? null,
    });
    const sequenceBeforeReload = shell.saveSync.sequence();
    const resourcesBeforeReload = { ...afterSettingsSave.resources };
    const storageSnapshot = shell.storageSnapshot();

    await shell.close();
    shell = null;
    await stopService(service);
    service = await startService(stateDir, clock);
    const stateFile = join(stateDir, "state.json");
    check("active: durable state file present and reloaded after service restart", service.store.loadReport.loaded === true && existsSync(stateFile), {
      loaded: service.store.loadReport.loaded,
      stateFilePresent: existsSync(stateFile),
      bytes: existsSync(stateFile) ? statSync(stateFile).size : null,
    });
    const storage2 = new MemoryStorage(storageSnapshot);
    shell = await createLiveShell({ baseUrl: service.url, storage: storage2 });
    const reloadedCombat = shell.controller.snapshot().combat;
    const reloadedSave = shell.savedGame;
    check("reload: same guest token/profile restored without creating a new guest", shell.saveBootstrap?.created === false && shell.saveBootstrap?.session?.profileId === profileId && shell.saveSync.token() === token, {
      created: shell.saveBootstrap?.created,
      sameProfile: shell.saveBootstrap?.session?.profileId === profileId,
      sameToken: shell.saveSync.token() === token,
    });
    check("reload: server save restores floorCleared=10, resources, settings and sequence", reloadedSave?.progress?.floorCleared === 10 && reloadedSave.resources.gold === resourcesBeforeReload.gold && reloadedSave.resources.emberShards === resourcesBeforeReload.emberShards && reloadedSave.resources.gems === resourcesBeforeReload.gems && reloadedSave.settings.textScale === 125 && reloadedSave.settings.colorblind === "deuteranopia" && shell.saveSync.sequence() === sequenceBeforeReload, {
      floorCleared: reloadedSave?.progress?.floorCleared,
      resources: reloadedSave?.resources,
      textScale: reloadedSave?.settings?.textScale,
      colorblind: reloadedSave?.settings?.colorblind,
      sequenceBefore: sequenceBeforeReload,
      sequenceAfter: shell.saveSync.sequence(),
    });
    check("reload: live controller resumes from persisted progress (floor 11 after clearing floor 10)", reloadedCombat.floor.current === 11 && reloadedCombat.resources.gold === resourcesBeforeReload.gold && reloadedCombat.resources.emberShards === resourcesBeforeReload.emberShards && shell.settings.get().textScale === 125, {
      floor: reloadedCombat.floor.current,
      gold: reloadedCombat.resources.gold,
      emberShards: reloadedCombat.resources.emberShards,
      textScale: shell.settings.get().textScale,
    });

    clock.advance(2 * HOUR_MS);
    const preview = await shell.saveSync.getProgress();
    const previewProgress = preview?.progress ?? null;
    check("tierGateIdle: GET /api/progress reports stoppedAtTierGate at floorCleared=10 (boss floor idle-unwinnable)", previewProgress?.floorClearedBefore === 10 && previewProgress?.floorClearedAfter === 10 && previewProgress?.stoppedAtTierGate === true && previewProgress?.stoppedAtGate === null && previewProgress?.clears?.total === 0 && previewProgress?.rewards?.gold === 0 && previewProgress?.rewards?.emberShards === 0, {
      floorClearedBefore: previewProgress?.floorClearedBefore,
      floorClearedAfter: previewProgress?.floorClearedAfter,
      stoppedAtTierGate: previewProgress?.stoppedAtTierGate,
      stoppedAtGate: previewProgress?.stoppedAtGate,
      clears: previewProgress?.clears?.total,
      rewards: previewProgress?.rewards,
    });
    const sequenceBeforeTierClaim = shell.saveSync.sequence();
    const eventStart = shell.events.length;
    shell.controller.commands.claimIdle({ idempotencyKey: "accept-tier-claim-1" });
    const tierClaimSettled = await waitFor(() => shell.events.slice(eventStart).some((entry) => entry.event.type === "session:claim-result"));
    const tierClaimEvent = shell.events.slice(eventStart).find((entry) => entry.event.type === "session:claim-result")?.event ?? null;
    await sleep(50);
    const tierSaveAfter = await shell.saveSync.refresh();
    const sequenceAfterTierClaim = shell.saveSync.sequence();
    check("tierGateIdle: claim through live controller succeeds with zero-reward tier-gate outcome and no double credit", tierClaimSettled && tierClaimEvent?.ok === true && tierSaveAfter?.progress?.floorCleared === 10 && tierSaveAfter?.resources?.gold === resourcesBeforeReload.gold && tierSaveAfter?.resources?.emberShards === resourcesBeforeReload.emberShards && sequenceAfterTierClaim === sequenceBeforeTierClaim + 1, {
      settled: tierClaimSettled,
      event: tierClaimEvent,
      sequenceBeforeTierClaim,
      sequenceAfter: sequenceAfterTierClaim,
      gold: tierSaveAfter?.resources?.gold,
      emberShards: tierSaveAfter?.resources?.emberShards,
    });
    const storageAfterTier = shell.storageSnapshot();
    await shell.close();
    shell = null;
    await stopService(service);
    service = await startService(stateDir, clock);
    const storageTierReload = new MemoryStorage(storageAfterTier);
    shell = await createLiveShell({ baseUrl: service.url, storage: storageTierReload });
    check("tierGateIdle: restart + reload preserves tier-cleared progress/resources/sequence", shell.saveBootstrap?.created === false && shell.savedGame?.progress?.floorCleared === 10 && shell.savedGame?.resources?.gold === resourcesBeforeReload.gold && shell.savedGame?.resources?.emberShards === resourcesBeforeReload.emberShards && shell.saveSync.sequence() === sequenceAfterTierClaim && shell.controller.snapshot().combat.floor.current === 11, {
      created: shell.saveBootstrap?.created,
      floorCleared: shell.savedGame?.progress?.floorCleared,
      gold: shell.savedGame?.resources?.gold,
      sequence: shell.saveSync.sequence(),
      resumeFloor: shell.controller.snapshot().combat.floor.current,
    });

    report.result = {
      profileId,
      activePlay: {
        autoBattle: finalCombat.autoBattle,
        policy: "HudCommands active play: Perfect Cast strike, Cleave/Lance/Inferno, telegraph block/dodge/interrupt; auto-battle off",
        simulatedElapsedMs: simulatedMs,
        steps,
        minHp,
        reachedFloor: finalCombat.floor.current,
        floorsCleared: 10,
        wavesCleared: active.waveClears.length,
        floorChanges: active.floorChanges.filter((entry) => entry.current <= 11),
        guardianWaves: spawnedGuardians.filter((g) => g.floor <= 10).map((g) => ({ floor: g.floor, wave: g.wave, hpMax: g.hpMax, atMs: g.atMs })),
        floor5EliteGate: {
          transition: floor5Change?.transition ?? null,
          guardianWaveDefeated: floor5Guardian !== null,
          note: "Floor 5 is the tier1-v1 elite gate floor; the live controller clears its wave-5 guardian actively and the service idle model stops before it (see idleReturnClaim).",
        },
        floor10BossGuardian: {
          transition: floor10Change?.transition ?? null,
          guardianWaveDefeated: floor10Guardian !== null,
          reachedFloor11: floor11Change?.current === 11,
        },
        strikes: active.strikeResults,
        telegraphs: active.telegraphs,
        commandCounts,
        resources: { gold: finalCombat.resources.gold, emberShards: finalCombat.resources.emberShards, gems: finalCombat.resources.gems },
      },
      reloadAfterRestart: {
        tokenRestored: shell.saveBootstrap?.created === false,
        floorCleared: reloadedSave?.progress?.floorCleared ?? null,
        resources: reloadedSave?.resources ?? null,
        settings: { textScale: reloadedSave?.settings?.textScale ?? null, colorblind: reloadedSave?.settings?.colorblind ?? null },
        sequence: sequenceBeforeReload,
        resumeFloor: reloadedCombat.floor.current,
      },
      tierGateIdle: {
        preview: previewProgress
          ? {
              awayMs: previewProgress.awayMs,
              appliedMs: previewProgress.appliedMs,
              capped: previewProgress.capped,
              floorClearedBefore: previewProgress.floorClearedBefore,
              floorClearedAfter: previewProgress.floorClearedAfter,
              stoppedAtTierGate: previewProgress.stoppedAtTierGate,
              stoppedAtGate: previewProgress.stoppedAtGate,
              clears: previewProgress.clears?.total ?? null,
              rewards: previewProgress.rewards,
            }
          : null,
        claimResultEvent: tierClaimEvent,
        persistedPayload: {
          floorCleared: tierSaveAfter?.progress?.floorCleared ?? null,
          gold: tierSaveAfter?.resources?.gold ?? null,
          emberShards: tierSaveAfter?.resources?.emberShards ?? null,
          serverSequence: sequenceAfterTierClaim,
        },
      },
    };
  } finally {
    if (shell) await shell.close().catch(() => {});
    await stopService(service).catch(() => {});
    rmSync(stateDir, { recursive: true, force: true });
  }
  return report;
}

async function scenarioIdleReturnClaim() {
  const stateDir = mkdtempSync(join(tmpdir(), "towerrpg-tier1-idle-"));
  const clock = createServerClock();
  const report = {};
  let service = null;
  let shell = null;
  try {
    service = await startService(stateDir, clock);
    const storage1 = new MemoryStorage();
    shell = await createLiveShell({ baseUrl: service.url, storage: storage1 });
    check("idle: fresh guest created online", shell.saveBootstrap?.online === true && shell.saveBootstrap?.created === true, {
      online: shell.saveBootstrap?.online,
      created: shell.saveBootstrap?.created,
    });
    const profileId = shell.saveBootstrap?.session?.profileId ?? null;
    const token = shell.saveSync.token();
    shell.controller.commands.updateSetting("textScale", 145);
    shell.controller.commands.updateSetting("highContrast", true);
    await shell.flushSettings();
    check("idle: settings persisted before going idle", (await shell.saveSync.refresh())?.settings?.textScale === 145, {
      textScale: shell.settings.get().textScale,
    });

    const boostEventStart = shell.events.length;
    shell.controller.commands.useBoost({ idempotencyKey: "accept-boost-1" });
    const boostSettled = await waitFor(() => shell.events.slice(boostEventStart).some((entry) => entry.event.type === "session:boost-result"));
    const boostEvent = shell.events.slice(boostEventStart).find((entry) => entry.event.type === "session:boost-result")?.event ?? null;
    await sleep(50);
    const afterBoost = await shell.saveSync.refresh();
    check("idle: boost armed through live controller (event ok, consumed one boost)", boostSettled && boostEvent?.ok === true && afterBoost?.boosts?.armed === true && afterBoost?.boosts?.available === 0, {
      settled: boostSettled,
      event: boostEvent,
      boosts: afterBoost?.boosts ?? null,
    });
    const sequenceBeforeIdle = shell.saveSync.sequence();

    const storageSnapshot = shell.storageSnapshot();
    await shell.close();
    shell = null;
    await stopService(service);
    clock.advance(9 * HOUR_MS);
    service = await startService(stateDir, clock);
    check("idle: durable state file reloaded after restart", service.store.loadReport.loaded === true, {
      loaded: service.store.loadReport.loaded,
    });
    const storage2 = new MemoryStorage(storageSnapshot);
    shell = await createLiveShell({ baseUrl: service.url, storage: storage2 });
    check("idle: reload after restart restores guest, settings, boosts and sequence", shell.saveBootstrap?.created === false && shell.saveSync.token() === token && shell.saveBootstrap?.session?.profileId === profileId && shell.savedGame?.settings?.textScale === 145 && shell.savedGame?.settings?.highContrast === true && shell.savedGame?.boosts?.armed === true && shell.savedGame?.boosts?.available === 0 && shell.saveSync.sequence() === sequenceBeforeIdle, {
      created: shell.saveBootstrap?.created,
      sameToken: shell.saveSync.token() === token,
      sameProfile: shell.saveBootstrap?.session?.profileId === profileId,
      textScale: shell.savedGame?.settings?.textScale,
      highContrast: shell.savedGame?.settings?.highContrast,
      boosts: shell.savedGame?.boosts,
      sequence: shell.saveSync.sequence(),
    });

    const preview = await shell.saveSync.getProgress();
    const p = preview?.progress ?? null;
    const previewOk =
      p?.awayMs === 9 * HOUR_MS &&
      p?.appliedMs === 8 * HOUR_MS &&
      p?.capped === true &&
      p?.floorClearedBefore === 0 &&
      p?.floorClearedAfter === 4 &&
      p?.stoppedAtGate === TIER1_BALANCE_CONFIG.tier.eliteFloor &&
      p?.stoppedAtTierGate === false &&
      p?.boost?.armed === true &&
      p?.boost?.applied === true &&
      p?.boost?.multiplier === 2 &&
      p?.rewards?.gold === p?.baseRewards?.gold * 2 &&
      p?.rewards?.emberShards === p?.baseRewards?.emberShards * 2 &&
      p?.rewards?.gold > 0 &&
      p?.clears?.total > 0;
    check("idle: 9h idle preview capped at 8h, clears floors 1-4, stops before elite gate 5, x2 boost applied", previewOk, {
      awayMs: p?.awayMs,
      appliedMs: p?.appliedMs,
      capped: p?.capped,
      floorClearedBefore: p?.floorClearedBefore,
      floorClearedAfter: p?.floorClearedAfter,
      stoppedAtGate: p?.stoppedAtGate,
      stoppedAtTierGate: p?.stoppedAtTierGate,
      boost: p?.boost,
      baseRewards: p?.baseRewards,
      rewards: p?.rewards,
      clears: p?.clears?.total,
    });
    check("idle: preview is read-only (GET does not mutate resources or sequence)", preview?.resources?.gold === 0 && preview?.resources?.emberShards === 0 && preview?.serverSequence === sequenceBeforeIdle, {
      resources: preview?.resources,
      serverSequence: preview?.serverSequence,
      expectedSequence: sequenceBeforeIdle,
    });

    const claimEventStart = shell.events.length;
    shell.controller.commands.claimIdle({ idempotencyKey: "accept-idle-claim-1" });
    const claimSettled = await waitFor(() => shell.events.slice(claimEventStart).some((entry) => entry.event.type === "session:claim-result"));
    const claimEvent = shell.events.slice(claimEventStart).find((entry) => entry.event.type === "session:claim-result")?.event ?? null;
    await sleep(100);
    const claimedCombat = shell.controller.snapshot().combat;
    const afterClaim = await shell.saveSync.refresh();
    const sequenceAfterClaim = shell.saveSync.sequence();
    const expectedGold = p?.rewards?.gold ?? 0;
    const expectedShards = p?.rewards?.emberShards ?? 0;
    check("idle: claim through live controller succeeds and applies rewards to the live snapshot", claimSettled && claimEvent?.ok === true && claimedCombat.resources.gold === expectedGold && claimedCombat.resources.emberShards === expectedShards, {
      settled: claimSettled,
      event: claimEvent,
      snapshotResources: { gold: claimedCombat.resources.gold, emberShards: claimedCombat.resources.emberShards },
      expectedRewards: { gold: expectedGold, emberShards: expectedShards },
    });
    check("idle: claim advances the shell to floor 5 (elite gate) after idle cleared floors 1-4", claimedCombat.floor.current === 5, {
      floor: claimedCombat.floor.current,
      floorClearedAfter: p?.floorClearedAfter,
    });
    check("idle: claimed state persisted (resources, floorCleared=4, boost consumed, sequence+1)", afterClaim?.progress?.floorCleared === 4 && afterClaim?.resources?.gold === expectedGold && afterClaim?.resources?.emberShards === expectedShards && afterClaim?.boosts?.armed === false && afterClaim?.boosts?.available === 0 && sequenceAfterClaim === sequenceBeforeIdle + 1, {
      floorCleared: afterClaim?.progress?.floorCleared,
      resources: afterClaim?.resources,
      boosts: afterClaim?.boosts,
      sequence: sequenceAfterClaim,
      expectedSequence: sequenceBeforeIdle + 1,
    });

    const storageAfterClaim = shell.storageSnapshot();
    await shell.close();
    shell = null;
    await stopService(service);
    service = await startService(stateDir, clock);
    const storage3 = new MemoryStorage(storageAfterClaim);
    shell = await createLiveShell({ baseUrl: service.url, storage: storage3 });
    const reloadedCombat = shell.controller.snapshot().combat;
    check("idle: restart + reload restores post-claim state (floorCleared=4, resources, settings, boosts, sequence)", shell.saveBootstrap?.created === false && shell.saveSync.token() === token && shell.savedGame?.progress?.floorCleared === 4 && shell.savedGame?.resources?.gold === expectedGold && shell.savedGame?.resources?.emberShards === expectedShards && shell.savedGame?.settings?.textScale === 145 && shell.savedGame?.settings?.highContrast === true && shell.savedGame?.boosts?.armed === false && shell.saveSync.sequence() === sequenceAfterClaim && reloadedCombat.floor.current === 5 && reloadedCombat.resources.gold === expectedGold && reloadedCombat.resources.emberShards === expectedShards, {
      created: shell.saveBootstrap?.created,
      floorCleared: shell.savedGame?.progress?.floorCleared,
      resources: shell.savedGame?.resources,
      textScale: shell.savedGame?.settings?.textScale,
      boosts: shell.savedGame?.boosts,
      sequence: shell.saveSync.sequence(),
      resumeFloor: reloadedCombat.floor.current,
    });
    const sequenceAfterReload = shell.saveSync.sequence();

    const replay = await apiJson(service.url, "POST", "/api/idle/claim", {
      token,
      headers: { "idempotency-key": "accept-idle-claim-1" },
      body: { idempotencyKey: "accept-idle-claim-1" },
    });
    const afterReplay = await shell.saveSync.refresh();
    check("idle: idempotent replay after restart returns stored outcome, header replayed, no double credit", replay.status === 200 && replay.headers.get("idempotency-replayed") === "true" && replay.body?.claim?.idempotencyKey === "accept-idle-claim-1" && replay.body?.claim?.floorClearedAfter === 4 && replay.body?.claim?.rewards?.gold === expectedGold && replay.body?.claim?.rewards?.emberShards === expectedShards && replay.body?.resources?.gold === expectedGold && replay.body?.resources?.emberShards === expectedShards && afterReplay?.resources?.gold === expectedGold && afterReplay?.resources?.emberShards === expectedShards && shell.saveSync.sequence() === sequenceAfterReload, {
      status: replay.status,
      replayedHeader: replay.headers.get("idempotency-replayed"),
      replayResources: replay.body?.resources,
      replayRewards: replay.body?.claim?.rewards,
      resourcesAfterReplay: afterReplay?.resources,
      sequenceAfter: shell.saveSync.sequence(),
    });

    const zeroClaim = await apiJson(service.url, "POST", "/api/idle/claim", {
      token,
      headers: { "idempotency-key": "accept-idle-claim-2" },
      body: { idempotencyKey: "accept-idle-claim-2" },
    });
    check("idle: a new claim key right after returns appliedMs=0 and no extra rewards", zeroClaim.status === 200 && zeroClaim.body?.claim?.appliedMs === 0 && zeroClaim.body?.claim?.rewards?.gold === 0 && zeroClaim.body?.claim?.rewards?.emberShards === 0 && zeroClaim.body?.resources?.gold === expectedGold && zeroClaim.body?.resources?.emberShards === expectedShards, {
      status: zeroClaim.status,
      claim: zeroClaim.body?.claim,
      resources: zeroClaim.body?.resources,
    });

    report.result = {
      profileId,
      config: { configVersion: TIER1_CONFIG_VERSION, floorCount: TIER1_BALANCE_CONFIG.tier.floorCount, eliteFloor: TIER1_BALANCE_CONFIG.tier.eliteFloor, bossFloor: TIER1_BALANCE_CONFIG.tier.bossFloor, offlineCapHours: TIER1_BALANCE_CONFIG.idle.offlineCapHours },
      beforeIdle: { boosts: afterBoost?.boosts ?? null, settings: { textScale: 145, highContrast: true }, sequence: sequenceBeforeIdle },
      idlePreview: p
        ? {
            awayMs: p.awayMs,
            appliedMs: p.appliedMs,
            capMs: p.capMs,
            capped: p.capped,
            floorClearedBefore: p.floorClearedBefore,
            floorClearedAfter: p.floorClearedAfter,
            stoppedAtGate: p.stoppedAtGate,
            stoppedAtTierGate: p.stoppedAtTierGate,
            clears: p.clears,
            baseRewards: p.baseRewards,
            rewards: p.rewards,
            boost: p.boost,
          }
        : null,
      claimThroughLiveController: {
        event: claimEvent,
        snapshot: { floor: claimedCombat.floor.current, gold: claimedCombat.resources.gold, emberShards: claimedCombat.resources.emberShards },
        persisted: {
          floorCleared: afterClaim?.progress?.floorCleared ?? null,
          resources: afterClaim?.resources ?? null,
          boosts: afterClaim?.boosts ?? null,
          serverSequence: sequenceAfterClaim,
        },
      },
      reloadAfterRestart: {
        tokenRestored: shell.saveBootstrap?.created === false,
        floor: reloadedCombat.floor.current,
        resources: { gold: reloadedCombat.resources.gold, emberShards: reloadedCombat.resources.emberShards },
        settings: { textScale: shell.savedGame?.settings?.textScale ?? null, highContrast: shell.savedGame?.settings?.highContrast ?? null },
        boosts: shell.savedGame?.boosts ?? null,
        sequence: sequenceAfterReload,
      },
      idempotencyReplay: {
        status: replay.status,
        replayedHeader: replay.headers.get("idempotency-replayed"),
        resources: replay.body?.resources ?? null,
        claimRewards: replay.body?.claim?.rewards ?? null,
        sequenceUnchanged: shell.saveSync.sequence() === sequenceAfterReload,
      },
      freshKeyNoDoubleCredit: {
        status: zeroClaim.status,
        appliedMs: zeroClaim.body?.claim?.appliedMs ?? null,
        rewards: zeroClaim.body?.claim?.rewards ?? null,
        resources: zeroClaim.body?.resources ?? null,
      },
    };
  } finally {
    if (shell) await shell.close().catch(() => {});
    await stopService(service).catch(() => {});
    rmSync(stateDir, { recursive: true, force: true });
  }
  return report;
}

let commit = null;
try {
  commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
} catch {
  commit = null;
}

const generatedAt = new Date().toISOString();
const activeScenario = await scenarioActiveTier1Clear();
const idleScenario = await scenarioIdleReturnClaim();

const passed = checks.filter((entry) => entry.pass).length;
const failed = checks.length - passed;
const output = {
  schema: "towerrpg.acceptance-tier1/1",
  generatedAt,
  commit,
  node: process.version,
  config: {
    tier: TIER1_BALANCE_CONFIG.tier,
    configVersion: TIER1_CONFIG_VERSION,
    offlineCapHours: TIER1_BALANCE_CONFIG.idle.offlineCapHours,
  },
  harness: {
    description: "Live shell controller (createShellController + createSaveSyncClient + createSettingsStore + createShellClock, same wiring as src/main.ts) against the real durable HTTP local service (createDurableStore + startHttpServer) with an injectable wall clock; localStorage emulated and snapshotted across reload/restart; pagehide flush mirrored.",
    autoBattle: false,
    activePolicy: "HudCommands only: Perfect Cast strike at >=88% ring, Cleave/Lance/Inferno when ready, telegraph block=hold Ward / dodge=tap Lance / interrupt=tap Cleave.",
    liveShellFiles: ["src/app/settings-store.ts", "src/app/save-api.ts", "src/app/hud-bridge.ts", "src/main.ts"],
    serviceFiles: ["src/server/store.ts", "src/server/handler.ts", "src/server/http-server.mjs", "src/server/main.mjs"],
  },
  activeTier1Clear: activeScenario.result ?? null,
  idleReturnClaim: idleScenario.result ?? null,
  checks: {
    total: checks.length,
    passed,
    failed,
    allPassed: failed === 0,
    items: checks,
  },
};
const text = `${JSON.stringify(output, null, 2)}\n`;
if (outFile) {
  mkdirSync(dirname(outFile), { recursive: true });
  writeFileSync(outFile, text);
}
process.stdout.write(
  `${JSON.stringify(
    {
      ok: failed === 0,
      schema: output.schema,
      commit,
      out: outFile ? resolve(root, outFile) : null,
      checks: { total: checks.length, passed, failed },
      failedChecks: checks.filter((entry) => !entry.pass),
    },
    null,
    2,
  )}\n`,
);
process.exit(failed === 0 ? 0 : 1);
