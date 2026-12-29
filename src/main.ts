import "./styles/app.css";
import { initPwaShell } from "./pwa";
import { bootApp, injectContextLoss, startRenderLoop } from "./app/boot";
import { createFrameCoalescer, createShellBridge, createShellClock, mountHudIfPresent } from "./app/hud-bridge";
import { applyDocumentState } from "./app/dom-document";
import { loadHudFixture, parseFixtureQuery, resolveFixtureMode } from "./app/hud-fixtures";
import type { HudFixture } from "./app/hud-fixtures";
import {
  createSettingsStore,
  createShellController,
  loadSettings,
  osDefaultSettings,
  projectSceneSettings,
  sanitizeSettings,
  settingsEqual,
} from "./app/settings-store";
import type { ShellProgressSnapshot } from "./app/settings-store";
import { createSaveSyncClient } from "./app/save-api";
import { connectAudioToShell, createAudioDirector } from "./audio/director";
import type { AudioDocumentTarget, AudioGestureTarget } from "./audio/director";
import type { HudSettings, HudSnapshot } from "./contracts/hud-bridge";
import { formatBytes } from "./game/budget/budgets";
import { PLAYER_ARCHETYPE, PLAYER_NAME } from "./game/combat/simulator";
import { readQualityFlags } from "./game/render/quality";
import { probeWebGLContextLoss } from "./game/render/context-loss-probe";
import type { Stage } from "./game/render/scene";

const app = document.getElementById("app");
const canvas = document.getElementById("scene") as HTMLCanvasElement | null;
const hudRoot = document.getElementById("hud-root");
const overlay = document.getElementById("loading-overlay");
const progressBar = document.getElementById("load-progress") as HTMLProgressElement | null;
const fallback = document.getElementById("fallback-panel");
const fallbackReason = document.getElementById("fallback-reason");
const themeMeta = document.querySelector('meta[name="theme-color"]');
const descriptionMeta = document.querySelector('meta[name="description"]');

const reducedMotionQuery = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
const hasVibration = typeof navigator !== "undefined" && "vibrate" in navigator;

function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

const dataKeyFor = (attr: string) => attr.replace(/^data-/, "").replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());

async function main(): Promise<void> {
  if (!canvas || !app || !hudRoot) return;
  const search = window.location.search;
  // D6 visual harness on the real app entry; ?fixture/?plate are inert outside dev/test builds.
  const fixtureMode = resolveFixtureMode(parseFixtureQuery(search), import.meta.env.DEV);
  if (fixtureMode.plate) app.dataset.plate = fixtureMode.plate;
  let fixture: HudFixture | null = null;
  if (fixtureMode.fixtureId) fixture = await loadHudFixture(fixtureMode.fixtureId);
  const quality = readQualityFlags(search, window.devicePixelRatio || 1);
  const osReducedMotion = reducedMotionQuery?.matches ?? false;
  const storage = safeStorage();
  // OS defaults + persisted override; the single settings source for scene and HUD (obligation 5).
  const baseSettings = osDefaultSettings(osReducedMotion, hasVibration);
  const localSettings = fixture ? fixture.snapshot.settings : loadSettings(baseSettings, storage);
  const clock = createShellClock(fixture ? fixture.clock.nowMs : Math.round(performance.now()));
  // Local guest session + durable save sync (Phase 2 slice 2): restore the stored bearer token
  // and server save, or create a guest on first load. Fixture mode stays offline/deterministic.
  const saveSync = fixture
    ? null
    : createSaveSyncClient({
        storage,
        profile: { displayName: PLAYER_NAME, archetype: PLAYER_ARCHETYPE },
      });
  let saveBootstrap: Awaited<ReturnType<NonNullable<typeof saveSync>["bootstrap"]>> | null = null;
  if (saveSync) {
    try {
      saveBootstrap = await saveSync.bootstrap();
    } catch {
      saveBootstrap = null;
    }
  }
  const savedGame = !fixture && saveBootstrap?.save ? saveBootstrap.save : null;
  // reset() restores the OS defaults, not the persisted initial settings (D-11/B1); undo expiry
  // uses the store's wall clock so a paused scene clock cannot hold the 5 s window open (B5).
  const settings = createSettingsStore({
    defaults: baseSettings,
    initial: localSettings,
    storage: fixture ? null : storage,
  });
  if (savedGame) {
    // Server save is authoritative for persisted per-profile settings; writes localStorage too.
    settings.set(sanitizeSettings(savedGame.settings, baseSettings));
  }
  let sceneMotion = osReducedMotion ? 0 : 1;
  let stage: Stage | null = null;
  const applyProjection = (next: HudSettings) => {
    sceneMotion = osReducedMotion || next.reduceMotion ? 0 : 1;
    stage?.applyProjection(projectSceneSettings(next, quality.tierId, osReducedMotion));
  };
  let settingsTimer: ReturnType<typeof setTimeout> | null = null;
  let progressTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingProgress: ShellProgressSnapshot | null = null;
  const scheduleSettingsSave = (next: HudSettings) => {
    if (!saveSync) return;
    if (settingsTimer !== null) clearTimeout(settingsTimer);
    settingsTimer = setTimeout(() => {
      settingsTimer = null;
      void saveSync.putSettings(next).catch(() => {});
    }, 300);
  };
  const flushProgress = () => {
    if (!saveSync || !pendingProgress) return;
    const next = pendingProgress;
    pendingProgress = null;
    void saveSync.putProgress(next).catch(() => {});
  };
  const scheduleProgressSave = (progress: ShellProgressSnapshot) => {
    if (!saveSync) return;
    pendingProgress = progress;
    if (progressTimer !== null) return;
    progressTimer = setTimeout(() => {
      progressTimer = null;
      flushProgress();
    }, 750);
  };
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
    initialScene: { context: "ok", paused: false, quality: quality.tierId === "high" || quality.tierId === "low" ? quality.tierId : "mid" },
    vibration: hasVibration,
    now: clock.now,
    initialSnapshot: fixture?.snapshot,
    initialProgress,
    getAuthToken: () => saveSync?.token() ?? null,
    onSaveResponse: (command, response) => {
      saveSync?.handleCommandResponse(command, response.body);
    },
    onProgress: scheduleProgressSave,
    schedule: (flush) => {
      const id = requestAnimationFrame(flush);
      return () => cancelAnimationFrame(id);
    },
  });
  if (!fixture && saveSync && saveBootstrap?.online) {
    settings.subscribe(scheduleSettingsSave);
    // First-time guest: migrate existing local settings onto the profile so a reload restores them.
    if (saveBootstrap.created && savedGame && !settingsEqual(settings.get(), sanitizeSettings(savedGame.settings, baseSettings))) {
      void saveSync.putSettings(settings.get()).catch(() => {});
    }
  }

  // Shell-owned Phase 2 audio cues (notes/AUDIO-CUES.md): procedural WebAudio wired to the
  // same event/snapshot stream as the HUD/stage, unlocked on the first user gesture. Fixture
  // mode stays silent/deterministic; a missing WebAudio implementation degrades to silence.
  const audio = fixture
    ? null
    : createAudioDirector({
        getSettings: () => settings.get(),
        osPrefersReducedMotion: osReducedMotion,
        gestureTarget: typeof window !== "undefined" ? (window as unknown as AudioGestureTarget) : null,
        documentTarget: typeof document !== "undefined" ? (document as unknown as AudioDocumentTarget) : null,
      });
  const stopAudio = audio ? connectAudioToShell(audio, controller, settings) : () => {};
  if (audio) {
    const audioHandle = window as unknown as { __towerrpgAudio?: unknown };
    audioHandle.__towerrpgAudio = {
      isEnabled: () => audio.isEnabled(),
      isUnlocked: () => audio.isUnlocked(),
      unlock: () => audio.unlock(),
    };
  }

  // One per-frame pass: coalesced HUD snapshot delivery + shell-owned document chrome.
  const coalescer = createFrameCoalescer(() => {
    applyProjection(settings.get());
  }, (flush) => {
    const id = requestAnimationFrame(flush);
    return () => cancelAnimationFrame(id);
  });
  const applyDocumentSnapshot = (snapshot: HudSnapshot) => applyDocumentState(snapshot, {
    title: (value) => { if (document.title !== value) document.title = value; },
    setMetaDescription: (value) => { if (descriptionMeta && descriptionMeta.getAttribute("content") !== value) descriptionMeta.setAttribute("content", value); },
    setThemeColor: (value) => { if (themeMeta && themeMeta.getAttribute("content") !== value) themeMeta.setAttribute("content", value); },
    setSceneAttributes: (attrs) => {
      for (const [key, value] of Object.entries(attrs)) {
        if (app.dataset[dataKeyFor(key)] !== value) app.setAttribute(key, value);
      }
    },
  });
  controller.subscribe((snapshot) => {
    coalescer.request(snapshot);
    clock.setPaused(snapshot.scene.paused || snapshot.scene.context === "lost");
    applyDocumentSnapshot(snapshot);
  });
  applyDocumentSnapshot(controller.snapshot());

  // The HUD owns all in-HUD DOM; the shell only creates the room and mounts it once.
  const bridge = createShellBridge({
    getSnapshot: controller.snapshot,
    subscribe: controller.subscribe,
    onEvent: controller.events,
    commands: controller.commands,
    clock,
  });
  const hudMountStartedAt = performance.now();
  const hudHandle = await mountHudIfPresent(hudRoot, bridge);
  const hudMountMs = performance.now() - hudMountStartedAt;
  if (hudHandle) {
    (window as unknown as { __towerrpgHud?: unknown }).__towerrpgHud = {
      // Closures keep the handle receiver and advance the shell's fake clock in fixture mode.
      loadFixture: (fixtureId: string) => hudHandle.loadFixture?.(fixtureId),
      advanceClock: (ms: number) => {
        clock.advance(ms);
        hudHandle.advanceClock?.(ms);
      },
      getSnapshot: bridge.getSnapshot,
      commands: bridge.commands,
    };
  }

  let stopLoop: (() => void) | null = null;
  let stopStageSync: (() => void) | null = null;
  window.addEventListener("pagehide", () => {
    stopLoop?.();
    stopStageSync?.();
    stopAudio();
    hudHandle?.destroy();
    controller.dispose();
    coalescer.dispose();
    if (settingsTimer !== null) {
      clearTimeout(settingsTimer);
      settingsTimer = null;
      if (saveSync) void saveSync.putSettings(settings.get()).catch(() => {});
    }
    if (progressTimer !== null) {
      clearTimeout(progressTimer);
      progressTimer = null;
    }
    flushProgress();
    saveSync?.dispose();
  }, { once: true });

  if (fixture) {
    // D6 fixture mode: the stub plate replaces WebGL (no bootApp, no fallback panel) and the
    // fake clock stays frozen at fixture.clock.nowMs until advanceClock() is called.
    overlay?.setAttribute("hidden", "");
    document.documentElement.dataset.fixture = fixture.id;
    document.documentElement.dataset.ready = "true";
    (window as unknown as { __towerrpgBoot?: unknown }).__towerrpgBoot = {
      renderer: "fixture",
      fixture: fixture.id,
      hudMounted: hudHandle !== null,
    };
    return;
  }

  const result = await bootApp({
    canvas,
    search,
    onAssetProgress: (loaded, total) => {
      if (progressBar && total > 0) progressBar.value = Math.min(100, Math.round((loaded / total) * 100));
    },
    onContextChange: (context) => controller.setContext(context),
  });
  controller.setQuality(result.quality.tierId === "high" || result.quality.tierId === "low" ? result.quality.tierId : "mid");
  if (result.renderer === "fallback" || !result.surface || !result.stage) {
    fallback?.removeAttribute("hidden");
    if (fallbackReason && result.fallbackReason) fallbackReason.textContent = result.fallbackReason;
    overlay?.setAttribute("hidden", "");
    return;
  }
  overlay?.setAttribute("hidden", "");
  const surface = result.surface;
  // Tier 1 crypt stage <-> live combat bridge (snapshot/events/projection; HUD contract unchanged).
  const bootedStage = result.stage;
  stage = bootedStage;
  bootedStage.applyProjection(projectSceneSettings(settings.get(), quality.tierId, osReducedMotion));
  bootedStage.applySnapshot(controller.snapshot().combat ?? null, clock.now());
  const unsubscribeStageSnapshot = controller.subscribe((snapshot) => {
    if (snapshot.combat) bootedStage.applySnapshot(snapshot.combat, clock.now());
  });
  const unsubscribeStageEvents = controller.events((event) => {
    bootedStage.handleEvent(event, clock.now());
  });
  stopStageSync = () => {
    unsubscribeStageSnapshot();
    unsubscribeStageEvents();
  };
  let contextLoss: ReturnType<typeof injectContextLoss> | undefined;
  const getContextLoss = () => {
    if (contextLoss === undefined) contextLoss = injectContextLoss(canvas);
    return contextLoss;
  };
  const bootInfo: Record<string, unknown> = {
    renderer: result.renderer,
    tierId: result.quality.tierId,
    renderScale: result.quality.renderScale,
    firstPlayableMs: Math.round(result.firstPlayableMs),
    bootFirstPlayableAtMs: Math.round(result.firstPlayableAtMs),
    firstFrameAtMs: null,
    firstPlayableAtMs: null,
    firstFrameAfterAssetLoadMs: null,
    assetBytes: result.assetBytes,
    modelSummary: result.modelSummary,
    hudMounted: hudHandle !== null,
    hudMountMs: Math.round(hudMountMs),
    timings: result.timings,
    sceneStats: () => result.stage?.stats() ?? null,
    inspectStage: () => result.stage?.inspect() ?? null,
    // Runtime WEBGL_lose_context QA hook (Phase 2 condition 4); host Chromium has no WebGL2.
    loseContext: () => getContextLoss()?.lose() ?? false,
    restoreContext: () => getContextLoss()?.restore() ?? false,
  };
  (window as unknown as { __towerrpgBoot?: unknown }).__towerrpgBoot = bootInfo;
  const readRenderFrame = (): number => {
    const info = surface.renderer.info as { render?: { frame?: number } };
    return typeof info.render?.frame === "number" ? info.render.frame : 0;
  };
  const getRendererInfo = () => {
    const info = surface.renderer.info as {
      render?: { calls?: number; triangles?: number; points?: number; lines?: number; frame?: number };
      memory?: { geometries?: number; textures?: number };
      programs?: unknown[];
    };
    return {
      render: {
        calls: info.render?.calls ?? 0,
        triangles: info.render?.triangles ?? 0,
        points: info.render?.points ?? 0,
        lines: info.render?.lines ?? 0,
        frame: info.render?.frame ?? 0,
      },
      memory: { geometries: info.memory?.geometries ?? 0, textures: info.memory?.textures ?? 0 },
      programs: Array.isArray(info.programs) ? info.programs.length : null,
    };
  };
  let previous = performance.now();
  let frames = 0;
  let lastFrame = { frameMs: 0, drawCalls: 0, triangles: 0, atMs: 0 };
  (window as unknown as { __towerrpgDiagnostics?: unknown }).__towerrpgDiagnostics = {
    getBootInfo: () => bootInfo,
    getRendererInfo,
    getFrameStats: () => ({ frames, ...lastFrame }),
    runContextLossTest: () =>
      probeWebGLContextLoss({
        canvas,
        getRenderFrame: readRenderFrame,
        readContextState: () => controller.snapshot().scene.context,
        timeoutMs: 5000,
      }),
  };
  stopLoop = startRenderLoop(
    result,
    (frameMs, drawCalls, triangles) => {
      frames += 1;
      lastFrame = { frameMs, drawCalls, triangles, atMs: performance.now() };
      if (frames === 1) {
        document.documentElement.dataset.ready = "true";
        const firstFrameAtMs = performance.now();
        document.documentElement.dataset.firstFrameAt = String(Math.round(firstFrameAtMs));
        const lastAsset = result.timings.assets[result.timings.assets.length - 1];
        bootInfo.firstFrameAtMs = Math.round(firstFrameAtMs);
        bootInfo.firstPlayableAtMs = Math.round(firstFrameAtMs);
        bootInfo.firstFrameAfterAssetLoadMs = lastAsset ? Math.round(firstFrameAtMs - lastAsset.endedAt) : null;
      }
    },
    () => {
      // Pause flags, a hidden tab, lost context and reduced motion stop the scene clock (obligations 3/5).
      if (coalescer.isPending()) coalescer.flush();
      const hidden = typeof document !== "undefined" && document.hidden === true;
      const scene = controller.snapshot().scene;
      const now = performance.now();
      const delta = clock.tick(now - previous, hidden || scene.paused || scene.context === "lost");
      previous = now;
      // The deterministic Tier 1 combat loop advances by the same unpaused delta as the clock.
      if (delta > 0) controller.tick(delta);
      return !hidden && !scene.paused && scene.context !== "lost";
    },
    () => sceneMotion === 0,
    () => clock.now(),
  );
  const summary = `first-playable ${Math.round(result.firstPlayableMs)} ms, assets ${formatBytes(result.assetBytes)}`;
  document.documentElement.dataset.bootSummary = summary;
}

initPwaShell();
void main();
