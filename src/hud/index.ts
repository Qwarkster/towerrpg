import type {
  ComboState,
  FloaterSpec,
  HudBridge,
  HudCommands,
  HudEvent,
  HudHandle,
  HudSettings,
  HudSnapshot,
  OnboardingState,
  PromptState,
  SkillId,
  SkillStateView,
  TelegraphState,
} from "../contracts/hud-bridge";
import { ChromeView, type ChromeFloater, type ChromeTelegraph } from "./chrome";
import { CoachView } from "./coach";
import { SettingsSheet, SessionReturnSheet, type SheetDeps } from "./sheets";
import { createLiveAnnouncer, createToastController, type ToastItem } from "./state";
import { clear, h, setAttr, setHidden, setText, tryFocus } from "./dom";
import { clampRatio } from "./state";

let stylesRequested = false;
function ensureStyles(): void {
  if (stylesRequested || typeof document === "undefined") return;
  stylesRequested = true;
  // Vite handles the dynamic CSS import in dev/build; under node:test (tsx) the .css
  // extension is unknown, so the rejection is ignored and jsdom tests run unstyled.
  const importer = import("./hud.css") as Promise<unknown>;
  importer.catch(() => undefined);
}

type SheetKind = "settings" | "session-return" | "onboarding";

interface TransientState {
  telegraph: { telegraph: TelegraphState; remainingMs: number; baseNow: number } | null;
  suppressedTelegraphId: string | null;
  prompt: PromptState | null | undefined;
  suppressedPromptId: string | null;
  combo: ComboState | null | undefined;
  timing: { windowMs: number; closeAtMs: number } | null;
  hideTiming: boolean;
  floaters: { floater: FloaterSpec; expiresAt: number }[];
  skillOverrides: Map<SkillId, Partial<SkillStateView> & { remainingMs?: number; totalMs?: number; baseNow?: number }>;
  strikeOverrides: { remainingMs: number; totalMs?: number; baseNow: number } | null;
  onboarding: OnboardingState | null | undefined;
  suppressedOnboardingRevision: number | null;
  scenePatch: Partial<HudSnapshot["scene"]> | null;
}

function emptyTransient(): TransientState {
  return {
    telegraph: null,
    suppressedTelegraphId: null,
    prompt: undefined,
    suppressedPromptId: null,
    combo: undefined,
    timing: null,
    hideTiming: false,
    floaters: [],
    skillOverrides: new Map(),
    strikeOverrides: null,
    onboarding: undefined,
    suppressedOnboardingRevision: null,
    scenePatch: null,
  };
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (target as HTMLElement).isContentEditable === true;
}

function eventSeconds(ms: number): string {
  const n = Math.max(0, Math.round(ms / 100) / 10);
  return `${n.toFixed(1)} seconds`;
}

export function mountHud(root: HTMLElement, bridge: HudBridge): HudHandle {
  if (typeof document === "undefined" || typeof root.appendChild !== "function") {
    return { destroy() {}, async loadFixture() {}, advanceClock() {} };
  }
  ensureStyles();

  let destroyed = false;
  let baseRevision = -1;
  let baseAt = bridge.now();
  let seenGeneration = -1;
  let snapshotGeneration = 0;
  let fixtureOverride: HudSnapshot | null = null;
  let localAutoBattle: boolean | null = null;
  let activeSheet: SheetKind | null = null;
  let settingsSheet: SettingsSheet | null = null;
  let sessionSheet: SessionReturnSheet | null = null;
  let coach: CoachView | null = null;
  let sheetReturnFocus: HTMLElement | null = null;
  let tickerId: number | null = null;
  let lastTickDraw = 0;
  let transient = emptyTransient();
  let liveRegions = { polite: null as HTMLElement | null, assertive: null as HTMLElement | null };

  root.setAttribute("data-testid", "hud-root");
  clear(root);

  const scrims = h("div", { class: "hud-scrims", "data-testid": "hud-scrims", "aria-hidden": "true" });
  const sheetsLayer = h("div", { class: "hud-sheets", "aria-hidden": "false" });
  const statusOverlay = h(
    "div",
    { class: "hud-status", "data-testid": "hud-status-overlay", role: "status", hidden: true },
    h("span", { class: "hud-status-text" }),
  );
  const toastRoot = h("div", { class: "hud-toast-root", "data-testid": "hud-toast-root" });
  const politeEl = h("span", { class: "sr-only", "data-testid": "hud-live-polite", role: "status", "aria-live": "polite", "aria-atomic": "true" });
  const assertiveEl = h("span", { class: "sr-only", "data-testid": "hud-live-assertive", role: "alert", "aria-live": "assertive", "aria-atomic": "true" });
  liveRegions = { polite: politeEl, assertive: assertiveEl };
  const gallery = h("div", { class: "hud-gallery", "data-testid": "hud-gallery", hidden: true });

  const announcer = createLiveAnnouncer({
    onDeliver: (priority, message) => {
      const target = priority === "assertive" ? liveRegions.assertive : liveRegions.polite;
      if (target) target.textContent = message;
    },
  });
  const toasts = createToastController({
    onChange: (items) => renderToasts(items),
  });

  const announce = (message: string, priority: "polite" | "assertive" = "polite"): void => {
    if (priority === "assertive") announcer.assertive(message);
    else announcer.polite(message);
  };

  const showToast = (item: ToastItem, durationMs?: number): void => {
    toasts.show(item, durationMs);
  };
  const dismissToast = (id: string): void => toasts.dismiss(id);

  function renderToasts(items: readonly ToastItem[]): void {
    clear(toastRoot);
    for (const item of items) {
      const el = h(
        "div",
        {
          class: "hud-toast",
          role: item.tone === "error" ? "alert" : "status",
          "data-tone": item.tone,
          "data-testid": `hud-toast-${item.id}`,
        },
        h("span", { class: "hud-toast-message" }, item.message),
      );
      if (item.actionLabel) {
        const button = h("button", { type: "button", class: "hud-toast-action" }, item.actionLabel);
        button.addEventListener("click", () => {
          if (item.action) item.action();
          else toasts.dismiss(item.id);
        });
        el.append(button);
      }
      toastRoot.append(el);
    }
  }

  const shellCommands = bridge.commands;
  const commandProxy: HudCommands = {
    ...shellCommands,
    setAutoBattle: (on: boolean) => {
      announce(`Auto-battle ${on ? "on" : "off"}`, "polite");
      if (fixtureOverride) {
        localAutoBattle = on;
        render();
      }
      shellCommands.setAutoBattle(on);
    },
  };
  // Expose the HUD's command surface through the bridge so instrumentation wraps the
  // commands the views actually invoke (not a copied object or Object.prototype).
  bridge.commands = commandProxy;

  const viewBridge: HudBridge = {
    getSnapshot: bridge.getSnapshot,
    subscribe: bridge.subscribe,
    onEvent: bridge.onEvent,
    commands: commandProxy,
    now: bridge.now,
  };

  const sheetDeps: SheetDeps = { bridge: viewBridge, announce, showToast, dismissToast };
  const chrome = new ChromeView(commandProxy, () => commandProxy.openSettings());

  root.append(scrims, chrome.element, sheetsLayer, politeEl, assertiveEl, toastRoot, statusOverlay, gallery);

  const currentSnapshot = (): HudSnapshot => {
    const base = bridge.getSnapshot();
    if (!fixtureOverride) return base;
    return {
      ...fixtureOverride,
      revision: base.revision,
      settings: base.settings,
      capabilities: base.capabilities,
      scene: base.scene,
    };
  };

  function isFixtureClock(): boolean {
    if (fixtureOverride) return true;
    if (typeof document === "undefined") return false;
    return document.documentElement.dataset.fixture !== undefined;
  }

  function clearTransient(): void {
    transient = emptyTransient();
  }

  function setChromeInert(inert: boolean): void {
    if (inert) {
      chrome.element.setAttribute("inert", "");
      chrome.element.setAttribute("aria-hidden", "true");
    } else {
      chrome.element.removeAttribute("inert");
      chrome.element.removeAttribute("aria-hidden");
    }
  }

  function backdrop(): HTMLElement {
    return h("div", { class: "hud-sheet-backdrop", "aria-hidden": "true" });
  }

  function closeActiveSheet(restoreFocus: boolean): void {
    if (settingsSheet) {
      settingsSheet.destroy();
      settingsSheet = null;
    }
    if (sessionSheet) {
      sessionSheet.destroy();
      sessionSheet = null;
    }
    if (coach) {
      coach.destroy();
      coach = null;
    }
    clear(sheetsLayer);
    activeSheet = null;
    setChromeInert(false);
    if (restoreFocus && sheetReturnFocus && sheetReturnFocus.isConnected) tryFocus(sheetReturnFocus);
    sheetReturnFocus = null;
  }

  function fallbackReturnFocus(kind: SheetKind): HTMLElement | null {
    if (kind === "settings") return chrome.gearButton;
    return chrome.strikeButton;
  }

  function openSheet(kind: SheetKind, snapshot: HudSnapshot, onboarding?: OnboardingState | null): void {
    const active = document.activeElement;
    const returnEl =
      active instanceof HTMLElement && root.contains(active) && !sheetsLayer.contains(active)
        ? active
        : fallbackReturnFocus(kind);
    sheetReturnFocus = returnEl;
    activeSheet = kind;
    chrome.releaseHolds();
    setChromeInert(kind !== "onboarding");
    // Keep live regions + toasts above sheets in DOM order (they are siblings after sheetsLayer).
    if (kind === "settings") {
      sheetsLayer.append(backdrop());
      settingsSheet = new SettingsSheet(sheetDeps, snapshot.settings);
      sheetsLayer.append(settingsSheet.element);
      settingsSheet.focusInitial();
    } else if (kind === "session-return" && snapshot.sessionReturn) {
      sheetsLayer.append(backdrop());
      sessionSheet = new SessionReturnSheet(sheetDeps, snapshot.sessionReturn);
      sheetsLayer.append(sessionSheet.element);
      sessionSheet.focusInitial();
    } else if (kind === "onboarding" && onboarding) {
      coach = new CoachView({ bridge: viewBridge, root, announce });
      sheetsLayer.append(coach.element);
      coach.attachObservers();
      coach.open(onboarding);
    }
  }

  function effectiveOnboarding(snapshot: HudSnapshot): OnboardingState | null {
    if (transient.onboarding !== undefined) return transient.onboarding;
    if (snapshot.onboarding && snapshot.revision !== transient.suppressedOnboardingRevision) return snapshot.onboarding;
    return null;
  }

  function nextSheetFor(
    snapshot: HudSnapshot,
    onboarding: OnboardingState | null,
  ): { kind: SheetKind; onboarding?: OnboardingState } | null {
    if (snapshot.mode === "settings") return { kind: "settings" };
    if (snapshot.mode === "session-return" && snapshot.sessionReturn) return { kind: "session-return" };
    if (snapshot.mode === "onboarding" && onboarding?.active) return { kind: "onboarding", onboarding };
    return null;
  }

  function renderStatus(scene: HudSnapshot["scene"], mode: HudSnapshot["mode"]): void {
    let message = "";
    let tone = "info";
    if (scene.context === "lost") {
      message = "Reconnecting to the 3D scene…";
      tone = "warn";
    } else if (scene.paused && mode === "combat") {
      message = "Paused";
      tone = "info";
    }
    setHidden(statusOverlay, message.length === 0);
    if (message) {
      setAttr(statusOverlay, "data-tone", tone);
      const txt = statusOverlay.querySelector(".hud-status-text");
      if (txt) setText(txt, message);
    }
  }

  function applyRootAttributes(snapshot: HudSnapshot, settings: HudSettings, scene: HudSnapshot["scene"]): void {
    setAttr(root, "data-mode", snapshot.mode);
    setAttr(root, "data-intensity", snapshot.combat?.intensity ?? "idle");
    setAttr(root, "data-text-scale", String(settings.textScale));
    setAttr(root, "data-reduced-motion", settings.reduceMotion ? "true" : "false");
    setAttr(root, "data-colorblind", settings.colorblind);
    setAttr(root, "data-enemy-hp-patterns", settings.enemyHpPatterns ? "true" : "false");
    setAttr(root, "data-high-contrast", settings.highContrast ? "true" : "false");
    setAttr(root, "data-flash-intensity", settings.flashIntensity);
    setAttr(root, "data-one-thumb", settings.oneThumb ? "true" : "false");
    setAttr(root, "data-quality", scene.quality);
    setAttr(root, "data-context", scene.context);
    setAttr(root, "data-paused", scene.paused ? "true" : "false");
  }

  function effectiveSkills(combatSkills: readonly SkillStateView[], now: number): { skills: SkillStateView[]; cooldowns: Map<SkillId, number> } {
    const cooldowns = new Map<SkillId, number>();
    const skills = combatSkills.map((skill) => {
      const override = transient.skillOverrides.get(skill.id);
      const merged: SkillStateView = override ? { ...skill, ...override } : { ...skill };
      let remaining: number | undefined;
      if (override && typeof override.remainingMs === "number" && typeof override.baseNow === "number") {
        remaining = Math.max(0, override.remainingMs - (now - override.baseNow));
      } else if (skill.state === "cooldown" && typeof skill.cooldownMs === "number") {
        remaining = Math.max(0, skill.cooldownMs - (now - baseAt));
      }
      if (merged.state === "cooldown" && remaining !== undefined) {
        merged.cooldownMs = remaining;
        cooldowns.set(skill.id, remaining);
      }
      return merged;
    });
    return { skills, cooldowns };
  }

  function effectiveTelegraph(combatTelegraph: TelegraphState | null | undefined, now: number): ChromeTelegraph | null {
    if (transient.telegraph) {
      const remainingMs = Math.max(0, transient.telegraph.remainingMs - (now - transient.telegraph.baseNow));
      return { telegraph: transient.telegraph.telegraph, remainingMs };
    }
    if (!combatTelegraph) return null;
    if (transient.suppressedTelegraphId === combatTelegraph.id) return null;
    const remainingMs = Math.max(0, combatTelegraph.remainingMs - (now - baseAt));
    return { telegraph: combatTelegraph, remainingMs };
  }

  function effectiveTiming(combatTiming: NonNullable<NonNullable<HudSnapshot["combat"]>["strike"]>["timing"], now: number) {
    if (transient.hideTiming) return null;
    if (transient.timing) {
      const start = transient.timing.closeAtMs - transient.timing.windowMs;
      const progress = clampRatio(transient.timing.windowMs > 0 ? (now - start) / transient.timing.windowMs : 1);
      return { visible: true, progress };
    }
    if (!combatTiming) return null;
    const windowMs = combatTiming.windowMs > 0 ? combatTiming.windowMs : 1;
    const progress = clampRatio(combatTiming.ringProgress + (now - baseAt) / windowMs);
    return { visible: combatTiming.windowOpen, progress };
  }

  function collectFloaters(combatFloaters: readonly FloaterSpec[] | undefined, now: number, reduceMotion: boolean): ChromeFloater[] {
    if (reduceMotion) return [];
    const out: ChromeFloater[] = [];
    for (const floater of combatFloaters ?? []) out.push({ floater, live: false });
    transient.floaters = transient.floaters.filter((entry) => entry.expiresAt > now);
    for (const entry of transient.floaters) out.push({ floater: entry.floater, live: true });
    return out.slice(0, 6);
  }

  function render(): void {
    if (destroyed) return;
    const snap = currentSnapshot();
    const now = bridge.now();
    const settings = snap.settings;
    const scene = transient.scenePatch ? { ...snap.scene, ...transient.scenePatch } : snap.scene;
    applyRootAttributes(snap, settings, scene);

    if (snap.revision !== baseRevision || snapshotGeneration !== seenGeneration) {
      baseRevision = snap.revision;
      seenGeneration = snapshotGeneration;
      baseAt = now;
    }

    const combat = snap.combat ?? null;
    const skillsInfo = combat ? effectiveSkills(combat.skills, now) : { skills: [], cooldowns: new Map<SkillId, number>() };
    const effectiveCombat = combat ? { ...combat, skills: skillsInfo.skills } : null;

    const autoBattle = fixtureOverride && localAutoBattle !== null ? localAutoBattle : combat?.autoBattle ?? false;
    const telegraph = effectiveTelegraph(effectiveCombat?.telegraph ?? null, now);
    const prompt =
      transient.prompt !== undefined
        ? transient.prompt
        : effectiveCombat?.prompt && effectiveCombat.prompt.id === transient.suppressedPromptId
          ? null
          : effectiveCombat?.prompt ?? null;
    const combo = transient.combo !== undefined ? transient.combo : effectiveCombat?.combo ?? null;
    const timing = effectiveCombat ? effectiveTiming(effectiveCombat.strike.timing ?? null, now) : null;
    let strikeCooldownMs: number | null = null;
    if (transient.strikeOverrides) {
      strikeCooldownMs = Math.max(0, transient.strikeOverrides.remainingMs - (now - transient.strikeOverrides.baseNow));
    } else if (effectiveCombat?.strike.state === "cooldown" && typeof effectiveCombat.strike.cooldownMs === "number") {
      strikeCooldownMs = Math.max(0, effectiveCombat.strike.cooldownMs - (now - baseAt));
    }
    const floaters = collectFloaters(effectiveCombat?.floaters, now, settings.reduceMotion);

    chrome.update({
      snapshot: snap,
      combat: effectiveCombat,
      autoBattle,
      settings,
      liveCooldowns: skillsInfo.cooldowns,
      strikeCooldownMs,
      timing,
      telegraph,
      prompt,
      combo,
      floaters,
    });

    if (!effectiveCombat && snap.mode === "session-return") {
      if (chrome.element.parentNode) chrome.element.remove();
    } else if (!chrome.element.parentNode) {
      root.insertBefore(chrome.element, sheetsLayer);
    }

    const onboarding = effectiveOnboarding(snap);
    const target = nextSheetFor(snap, onboarding);
    const targetKind = target?.kind ?? null;
    if (targetKind !== activeSheet) {
      closeActiveSheet(true);
      if (target) openSheet(target.kind, snap, onboarding);
    } else if (activeSheet === "settings" && settingsSheet) {
      settingsSheet.update(snap);
    } else if (activeSheet === "session-return" && sessionSheet) {
      sessionSheet.update(snap);
    } else if (activeSheet === "onboarding" && coach && onboarding) {
      coach.update(onboarding);
    }

    renderStatus(scene, snap.mode);
    syncTicker();
  }

  function needsTicker(): boolean {
    if (destroyed || isFixtureClock()) return false;
    if (typeof document !== "undefined" && document.hidden) return false;
    if (activeSheet === "settings" || activeSheet === "session-return") return false;
    if (transient.telegraph) return true;
    if (transient.timing && !transient.hideTiming) return true;
    if (transient.floaters.length > 0) return true;
    const snap = currentSnapshot();
    const combat = snap.combat;
    if (!combat) return false;
    if (combat.telegraph) return true;
    if (combat.strike.timing?.windowOpen) return true;
    if (combat.strike.state === "cooldown") return true;
    if (combat.skills.some((skill) => skill.state === "cooldown")) return true;
    return false;
  }

  function tick(): void {
    tickerId = null;
    if (destroyed) return;
    if (!needsTicker()) return;
    if (typeof performance === "undefined" || performance.now() - lastTickDraw >= 100 || transient.timing) {
      lastTickDraw = typeof performance !== "undefined" ? performance.now() : 0;
      render();
    }
    if (!tickerId && !destroyed && needsTicker()) scheduleTicker();
  }

  function scheduleTicker(): void {
    if (destroyed || tickerId !== null) return;
    if (typeof requestAnimationFrame !== "function") return;
    tickerId = requestAnimationFrame(tick);
  }

  function syncTicker(): void {
    if (needsTicker()) scheduleTicker();
    else if (tickerId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(tickerId);
      tickerId = null;
    }
  }

  function handleEvent(event: HudEvent): void {
    if (destroyed) return;
    const now = bridge.now();
    transient.scenePatch = null;
    switch (event.type) {
      case "telegraph:start": {
        transient.suppressedTelegraphId = null;
        transient.telegraph = { telegraph: event.telegraph, remainingMs: event.telegraph.remainingMs, baseNow: now };
        transient.scenePatch = null;
        announce(
          `${event.telegraph.title}. ${event.telegraph.hint}. ${eventSeconds(event.telegraph.remainingMs)}.`,
          "assertive",
        );
        render();
        return;
      }
      case "telegraph:end": {
        if (transient.telegraph?.telegraph.id === event.telegraphId) transient.telegraph = null;
        transient.suppressedTelegraphId = event.telegraphId;
        announce(event.blocked ? "Telegraph blocked" : "Telegraph missed", "polite");
        render();
        return;
      }
      case "prompt:show": {
        transient.suppressedPromptId = null;
        transient.prompt = event.prompt;
        render();
        return;
      }
      case "prompt:hide": {
        if (transient.prompt?.id === event.promptId) transient.prompt = null;
        transient.suppressedPromptId = event.promptId;
        render();
        return;
      }
      case "combo:changed": {
        transient.combo = event.combo;
        if (event.combo) announce(`Combo times ${event.combo.count}. DPS ${Math.round(event.combo.dps)}.`, "polite");
        render();
        return;
      }
      case "floater": {
        const lifetime = (currentSnapshot().combat?.intensity ?? "idle") === "active" ? 600 : 700;
        transient.floaters.push({ floater: event.floater, expiresAt: now + lifetime });
        while (transient.floaters.length > 6) transient.floaters.shift();
        render();
        return;
      }
      case "enemy:damage": {
        if (event.floater) {
          const lifetime = (currentSnapshot().combat?.intensity ?? "idle") === "active" ? 600 : 700;
          transient.floaters.push({ floater: event.floater, expiresAt: now + lifetime });
          while (transient.floaters.length > 6) transient.floaters.shift();
          render();
        }
        return;
      }
      case "enemy:defeated":
        announce("Enemy defeated", "polite");
        return;
      case "wave:clear":
        announce(`Wave ${event.wave} of ${event.wavesTotal} cleared`, "polite");
        return;
      case "floor:change":
        announce(`Floor ${event.current} of ${event.total}, ${event.tier}`, "polite");
        return;
      case "skill:started": {
        transient.skillOverrides.set(event.skillId, { state: "active" });
        render();
        return;
      }
      case "skill:cooldown": {
        transient.skillOverrides.set(event.skillId, {
          state: "cooldown",
          remainingMs: event.remainingMs,
          totalMs: event.totalMs,
          baseNow: now,
        });
        render();
        return;
      }
      case "skill:ready": {
        transient.skillOverrides.set(event.skillId, { state: "ready" });
        announce(`${event.skillId.charAt(0).toUpperCase()}${event.skillId.slice(1)} ready`, "polite");
        render();
        return;
      }
      case "skill:charge": {
        transient.skillOverrides.set(event.skillId, { state: "charging", charge: event.charge });
        render();
        return;
      }
      case "strike:timing-window": {
        transient.hideTiming = false;
        transient.timing = { windowMs: event.windowMs, closeAtMs: event.closeAtMs };
        announce("Perfect cast window open", "polite");
        render();
        return;
      }
      case "strike:timing-result": {
        transient.timing = null;
        transient.hideTiming = true;
        const message = event.result === "perfect" ? "Perfect cast" : event.result === "good" ? "Good" : "Missed window";
        announce(message, "polite");
        render();
        return;
      }
      case "player:damage":
        return;
      case "session:return":
        announce("Session summary ready", "polite");
        return;
      case "session:claim-result":
      case "session:boost-result": {
        if (sessionSheet && sessionSheet.handleEvent(event)) render();
        return;
      }
      case "onboarding:start":
      case "onboarding:step": {
        transient.onboarding = event.state;
        transient.suppressedOnboardingRevision = null;
        render();
        return;
      }
      case "onboarding:end": {
        transient.onboarding = null;
        transient.suppressedOnboardingRevision = baseRevision;
        announce(event.reason === "completed" ? "Tutorial complete" : "Tutorial skipped", "polite");
        render();
        return;
      }
      case "toast": {
        showToast({
          id: event.id,
          tone: event.tone,
          message: event.message,
          actionLabel: event.actionLabel,
          action: event.actionLabel
            ? () => {
                if (event.actionLabel && event.actionLabel.toLowerCase() === "undo") {
                  bridge.commands.undoResetSettings();
                }
                toasts.dismiss(event.id);
              }
            : undefined,
        });
        return;
      }
      case "settings:changed":
      case "scene:context":
      case "scene:paused":
      case "scene:quality": {
        if (event.type === "scene:context") transient.scenePatch = { ...(transient.scenePatch ?? {}), context: event.context };
        if (event.type === "scene:paused") transient.scenePatch = { ...(transient.scenePatch ?? {}), paused: event.paused };
        if (event.type === "scene:quality") transient.scenePatch = { ...(transient.scenePatch ?? {}), quality: event.quality };
        render();
        return;
      }
      default:
        return;
    }
  }

  const unsubscribeSnapshot = bridge.subscribe(() => {
    if (destroyed) return;
    transient.scenePatch = null;
    transient.hideTiming = transient.hideTiming && Boolean(currentSnapshot().combat?.strike.timing?.windowOpen);
    render();
  });
  const unsubscribeEvents = bridge.onEvent(handleEvent);

  function onKeydown(event: KeyboardEvent): void {
    if (destroyed || event.defaultPrevented) return;
    if (activeSheet === "settings" && settingsSheet) {
      settingsSheet.handleKeydown(event);
      return;
    }
    if (activeSheet === "session-return" && sessionSheet) {
      sessionSheet.handleKeydown(event);
      return;
    }
    if (activeSheet === "onboarding" && coach) {
      coach.handleKeydown(event);
      return;
    }
    if (isEditableTarget(event.target)) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const snap = currentSnapshot();
    if (snap.mode !== "combat" || !snap.combat) return;
    const key = event.key;
    if (key === " " || key === "Spacebar") {
      const target = event.target instanceof Element ? event.target : null;
      if (target && target.closest("button, a, input, select, textarea") && target !== chrome.strikeButton && !target.closest(".hud-strike")) {
        return;
      }
      event.preventDefault();
      if (!event.repeat) chrome.keyStrikeStart();
      return;
    }
    if (key === "1") {
      if (!event.repeat) commandProxy.skillTap("cleave");
      return;
    }
    if (key === "4") {
      if (!event.repeat) commandProxy.skillTap("inferno");
      return;
    }
    if (key === "2" || key === "e" || key === "E") {
      if (!event.repeat) chrome.keyHoldStart("ward");
      return;
    }
    if (key === "3" || key === "q" || key === "Q") {
      if (!event.repeat) chrome.keyHoldStart("lance");
      return;
    }
    if (key === "ArrowUp") {
      event.preventDefault();
      commandProxy.ascendFloor();
      return;
    }
    if (key === "ArrowDown") {
      event.preventDefault();
      commandProxy.descendFloor();
    }
  }

  function onKeyup(event: KeyboardEvent): void {
    if (destroyed) return;
    if (activeSheet) return;
    const key = event.key;
    if (key === " " || key === "Spacebar") {
      chrome.keyStrikeEnd();
    } else if (key === "2" || key === "e" || key === "E") {
      chrome.keyHoldEnd("ward");
    } else if (key === "3" || key === "q" || key === "Q") {
      chrome.keyHoldEnd("lance");
    }
  }

  function onBlur(): void {
    chrome.releaseHolds();
  }

  function onVisibility(): void {
    if (document.hidden) chrome.releaseHolds();
  }

  window.addEventListener("keydown", onKeydown);
  window.addEventListener("keyup", onKeyup);
  window.addEventListener("blur", onBlur);
  document.addEventListener("visibilitychange", onVisibility);

  render();

  let galleryLoaded = false;
  async function initGallery(): Promise<void> {
    if (galleryLoaded) return;
    galleryLoaded = true;
    try {
      const mod = await import("../app/hud-fixtures");
      const ids = mod.HUD_FIXTURE_IDS;
      clear(gallery);
      gallery.append(h("span", { class: "hud-gallery-label" }, "Fixture"));
      for (const id of ids) {
        const button = h("button", { type: "button", class: "hud-gallery-btn", "data-fixture": id }, id);
        button.addEventListener("click", () => {
          void handle.loadFixture?.(id);
        });
        gallery.append(button);
      }
      gallery.hidden = false;
      const params = new URLSearchParams(window.location.search);
      if (!params.get("fixture")) void handle.loadFixture?.("idle-combat");
    } catch {
      /* gallery is dev-only; ignore load failures outside Vite dev */
    }
  }

  const env = (import.meta as { env?: { DEV?: boolean } }).env;
  if (env && env.DEV && typeof window !== "undefined") {
    const params = new URLSearchParams(window.location.search);
    if (params.get("hud") === "1") void initGallery();
  }

  const handle: HudHandle = {
    destroy() {
      if (destroyed) return;
      destroyed = true;
      unsubscribeSnapshot();
      unsubscribeEvents();
      window.removeEventListener("keydown", onKeydown);
      window.removeEventListener("keyup", onKeyup);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onVisibility);
      if (tickerId !== null && typeof cancelAnimationFrame === "function") cancelAnimationFrame(tickerId);
      tickerId = null;
      closeActiveSheet(false);
      announcer.dispose();
      toasts.dispose();
      clear(root);
    },
    async loadFixture(fixtureId: string) {
      const mod = await import("../app/hud-fixtures");
      const fixture = await mod.loadHudFixture(fixtureId as never);
      fixtureOverride = fixture.snapshot;
      snapshotGeneration += 1;
      localAutoBattle = null;
      clearTransient();
      render();
    },
    advanceClock(_ms: number) {
      lastTickDraw = 0;
      render();
    },
  };

  return handle;
}

export const HUD_MODULE_ID = "towerrpg.hud";
