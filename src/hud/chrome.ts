import type {
  CombatSnapshot,
  ComboState,
  FloaterSpec,
  HudCommands,
  HudSettings,
  HudSnapshot,
  PromptState,
  SkillId,
  SkillStateView,
  TelegraphState,
} from "../contracts/hud-bridge";
import {
  clear,
  h,
  setAttr,
  setHidden,
  setScale,
  setText,
  type AttrMap,
} from "./dom";
import { iconEl } from "./icons";
import { designAnchorPercent } from "./state";
import {
  comboAnnouncement,
  enemyHpPatternsActive,
  enemyPercent,
  enemyValueText,
  floorProgressValueText,
  formatAutoLabel,
  formatAutoSub,
  formatCharge,
  formatCombo,
  formatCooldown,
  formatDirection,
  formatEnemyTag,
  formatFloorSub,
  formatFloorTitle,
  formatGoldSub,
  formatGoldValue,
  formatHp,
  formatInt,
  formatPlayerName,
  percentValue,
  playerGroupLabel,
  playerValueText,
  skillAccessibleName,
} from "./format";

export interface ChromeFloater {
  readonly floater: FloaterSpec;
  readonly live: boolean;
}

export interface ChromeTiming {
  readonly visible: boolean;
  readonly progress: number;
}

export interface ChromeTelegraph {
  readonly telegraph: TelegraphState;
  readonly remainingMs: number;
}

export interface ChromeInput {
  readonly snapshot: HudSnapshot;
  readonly combat: CombatSnapshot | null;
  readonly autoBattle: boolean;
  readonly settings: HudSettings;
  readonly liveCooldowns: ReadonlyMap<SkillId, number>;
  readonly strikeCooldownMs: number | null;
  readonly timing: ChromeTiming | null;
  readonly telegraph: ChromeTelegraph | null;
  readonly prompt: PromptState | null;
  readonly combo: ComboState | null;
  readonly floaters: readonly ChromeFloater[];
}

const FLOATER_POOL = 6;
const MAX_FLOATERS = 6;
const SVG_NS = "http://www.w3.org/2000/svg";
const RING_RADIUS = 46;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

interface SkillNode {
  readonly id: SkillId;
  readonly button: HTMLButtonElement;
  readonly key: HTMLElement;
  readonly icon: HTMLElement;
  readonly name: HTMLElement;
  readonly meta: HTMLElement;
  readonly chargeBar: HTMLElement;
  readonly chargeFill: HTMLElement;
  readonly veil: HTMLElement;
  iconName: string;
  iconSig: string;
}

interface ResourceNode {
  readonly root: HTMLElement;
  readonly value: HTMLElement;
  readonly sub: HTMLElement;
}

export class ChromeView {
  readonly element: HTMLElement;
  readonly scrims: HTMLElement;
  readonly gearButton: HTMLButtonElement;
  readonly strikeButton: HTMLButtonElement;
  readonly skillDock: HTMLElement;
  private readonly arena: HTMLElement;

  private readonly floorRoot: HTMLElement;
  private readonly floorTitle: HTMLElement;
  private readonly floorSub: HTMLElement;
  private readonly floorDirection: HTMLElement;
  private readonly floorDirectionIcon: HTMLElement;
  private readonly floorDirectionLabel: HTMLElement;
  private readonly floorProgress: HTMLElement;
  private readonly floorProgressFill: HTMLElement;

  private readonly gold: ResourceNode;
  private readonly embers: ResourceNode;
  private readonly gems: ResourceNode;

  private readonly enemyRoot: HTMLElement;
  private readonly enemyName: HTMLElement;
  private readonly enemyLevel: HTMLElement;
  private readonly enemyPct: HTMLElement;
  private readonly enemyAlert: HTMLElement;
  private readonly enemyHp: HTMLElement;
  private readonly enemyHpFill: HTMLElement;
  private readonly enemyHpTrail: HTMLElement;
  private readonly enemyTag: HTMLElement;
  private readonly enemyCue: HTMLElement;

  private readonly telegraphRoot: HTMLElement;
  private readonly telegraphTitle: HTMLElement;
  private readonly telegraphHint: HTMLElement;
  private readonly telegraphCountdown: HTMLElement;

  private readonly promptRoot: HTMLElement;
  private readonly promptText: HTMLElement;

  private readonly comboRoot: HTMLElement;
  private readonly comboText: HTMLElement;
  private readonly dpsText: HTMLElement;

  private readonly floatLayer: HTMLElement;
  private readonly floaters: HTMLElement[] = [];

  private readonly autoButton: HTMLButtonElement;
  private readonly autoIcon: HTMLElement;
  private readonly autoLabel: HTMLElement;
  private readonly autoYield: HTMLElement;

  private readonly playerRoot: HTMLElement;
  private readonly playerNameEl: HTMLElement;
  private readonly playerHpText: HTMLElement;
  private readonly playerShieldChip: HTMLElement;
  private readonly playerShieldText: HTMLElement;
  private readonly playerHp: HTMLElement;
  private readonly playerHpFill: HTMLElement;
  private readonly playerShieldCap: HTMLElement;
  private readonly playerCue: HTMLElement;

  private readonly strikeRing: SVGSVGElement;
  private readonly strikeRingCircle: SVGCircleElement;
  private readonly strikeVeil: HTMLElement;
  private readonly strikeState: HTMLElement;

  private readonly skills = new Map<SkillId, SkillNode>();
  private skillSig = "";
  private combat: CombatSnapshot | null = null;
  private autoBattle = false;
  private heldSkillPointer: { id: SkillId; pointerId: number } | null = null;
  private heldSkillKeys = new Set<SkillId>();
  private strikePointerId: number | null = null;
  private strikeKeyHeld = false;
  private lastRingProgress = -1;
  private directionSig = "";
  private autoSig = "";

  constructor(private readonly commands: HudCommands, private readonly onOpenSettings: () => void) {
    this.scrims = h("div", { class: "hud-scrims", "data-testid": "hud-scrims", "aria-hidden": "true" });

    const floorBadge = h("div", { class: "hud-floor-badge", "aria-hidden": "true" }, iconEl("tower"));
    this.floorTitle = h("h1", { class: "hud-floor-title", "data-testid": "hud-floor-title" });
    this.floorDirectionIcon = h("span", { class: "hud-direction-icon", "aria-hidden": "true" }, iconEl("arrow-up"));
    this.floorDirectionLabel = h("span", { class: "hud-direction-label" });
    this.floorDirection = h(
      "span",
      { class: "hud-direction", "data-testid": "hud-floor-direction", "data-direction": "ascent" },
      this.floorDirectionIcon,
      this.floorDirectionLabel,
    );
    this.floorSub = h("p", { class: "hud-floor-sub", "data-testid": "hud-floor-sub" });
    this.floorProgressFill = h("span", { class: "hud-progress-fill" });
    this.floorProgress = h(
      "div",
      {
        class: "hud-progress",
        role: "progressbar",
        "aria-valuemin": "0",
        "aria-valuemax": "100",
        "aria-label": "Floor progress",
        "data-testid": "hud-floor-progress",
      },
      this.floorProgressFill,
    );
    this.floorRoot = h(
      "div",
      { class: "hud-floor panel", "data-testid": "hud-floor", role: "group" },
      floorBadge,
      h("div", { class: "hud-floor-copy" }, h("div", { class: "hud-floor-line" }, this.floorTitle, this.floorDirection), this.floorSub, this.floorProgress),
    );

    const makeResource = (testId: string, iconName: string, className: string): ResourceNode => {
      const value = h("span", { class: "hud-resource-value" });
      const sub = h("span", { class: "hud-resource-sub" });
      const root = h(
        "div",
        { class: `hud-resource panel ${className}`, role: "listitem", "data-testid": testId },
        h("span", { class: "hud-resource-icon", "aria-hidden": "true" }, iconEl(iconName)),
        h("span", { class: "hud-resource-copy" }, value, sub),
      );
      return { root, value, sub };
    };
    this.gold = makeResource("hud-resource-gold", "coin", "hud-resource-gold");
    this.embers = makeResource("hud-resource-embers", "crystal", "hud-resource-embers");
    this.gems = makeResource("hud-resource-gems", "gem", "hud-resource-gems");
    this.gearButton = h(
      "button",
      { type: "button", class: "hud-gear", "data-testid": "hud-gear", "aria-label": "Settings and accessibility" },
      iconEl("gear"),
    );
    this.gearButton.addEventListener("click", () => this.onOpenSettings());

    const top = h(
      "header",
      { class: "hud-top", "aria-label": "Status" },
      this.floorRoot,
      this.gearButton,
      h("div", { class: "hud-resources", role: "list", "aria-label": "Resources" }, this.gold.root, this.embers.root, this.gems.root),
    );

    this.enemyName = h("span", { class: "hud-enemy-name", "data-testid": "hud-enemy-name" });
    this.enemyLevel = h("span", { class: "hud-enemy-level", "data-testid": "hud-enemy-level" });
    this.enemyPct = h("span", { class: "hud-enemy-pct", "data-testid": "hud-enemy-pct" });
    this.enemyAlert = h(
      "span",
      { class: "hud-enemy-alert", "data-testid": "hud-enemy-alert", hidden: true },
      iconEl("alert"),
      h("span", { class: "sr-only" }, "Enemy alert"),
    );
    this.enemyHpTrail = h("span", { class: "hud-hp-trail" });
    this.enemyHpFill = h("span", { class: "hud-hp-fill" });
    this.enemyHp = h(
      "div",
      { class: "hud-hpbar hud-enemy-bar", role: "progressbar", "aria-valuemin": "0", "aria-label": "Enemy health", "data-testid": "hud-enemy-hp" },
      this.enemyHpTrail,
      this.enemyHpFill,
    );
    this.enemyTag = h("p", { class: "hud-enemy-tags", "data-testid": "hud-enemy-tag" });
    this.enemyCue = h(
      "p",
      { class: "hud-cue", "data-testid": "hud-enemy-cue", hidden: true },
      h("span", { class: "hud-cue-icon", "aria-hidden": "true" }, iconEl("alert")),
      "Hatched bar = enemy",
    );
    this.enemyRoot = h(
      "section",
      { class: "hud-enemy", "data-testid": "hud-enemy", role: "group" },
      h("div", { class: "hud-enemy-head" }, this.enemyName, this.enemyLevel, this.enemyAlert, this.enemyPct),
      this.enemyHp,
      this.enemyTag,
      this.enemyCue,
    );

    this.telegraphTitle = h("span", { class: "hud-telegraph-title", "data-testid": "hud-telegraph-title" });
    this.telegraphHint = h("span", { class: "hud-telegraph-hint", "data-testid": "hud-telegraph-hint" });
    this.telegraphCountdown = h("span", { class: "hud-telegraph-countdown", "data-testid": "hud-telegraph-countdown" });
    this.telegraphRoot = h(
      "div",
      { class: "hud-telegraph", "data-testid": "hud-telegraph", role: "alert", hidden: true },
      h("span", { class: "hud-telegraph-icon", "aria-hidden": "true" }, iconEl("alert")),
      h("div", { class: "hud-telegraph-copy" }, this.telegraphTitle, this.telegraphHint),
      this.telegraphCountdown,
    );

    this.promptText = h("span", { class: "hud-prompt-text" });
    this.promptRoot = h(
      "div",
      { class: "hud-prompt", "data-testid": "hud-prompt", role: "status", hidden: true },
      h("span", { class: "hud-prompt-icon", "aria-hidden": "true" }, iconEl("bolt")),
      this.promptText,
    );

    this.comboText = h("span", { class: "hud-combo-count", "data-testid": "hud-combo" });
    this.dpsText = h("span", { class: "hud-dps-value", "data-testid": "hud-dps" });
    this.comboRoot = h(
      "div",
      { class: "hud-combo", role: "status", "aria-live": "off", hidden: true },
      this.comboText,
      this.dpsText,
    );

    this.floatLayer = h("div", { class: "hud-float-layer", "data-testid": "hud-float-layer", "aria-hidden": "true" });

    this.arena = h(
      "section",
      { class: "hud-arena", "aria-label": "Combat arena" },
      this.enemyRoot,
      this.floatLayer,
    );

    this.autoLabel = h("span", { class: "hud-auto-label" });
    this.autoIcon = h("span", { class: "hud-auto-icon", "aria-hidden": "true" }, iconEl("pause"));
    this.autoButton = h(
      "button",
      { type: "button", class: "hud-auto", "data-testid": "hud-auto-battle", "aria-pressed": "false" },
      this.autoIcon,
      this.autoLabel,
    );
    this.autoButton.addEventListener("click", () => {
      const next = !this.autoBattle;
      this.commands.setAutoBattle(next);
    });
    this.autoYield = h("span", { class: "hud-auto-yield", "data-testid": "hud-auto-yield" });
    const autoStrip = h("div", { class: "hud-auto-strip" }, this.autoButton, this.autoYield);

    this.playerNameEl = h("span", { class: "hud-player-name", "data-testid": "hud-player-name" });
    this.playerHpText = h("span", { class: "hud-player-hp-text", "data-testid": "hud-player-hp-text" });
    this.playerShieldText = h("span", { class: "hud-shield-text" });
    this.playerShieldChip = h(
      "span",
      { class: "hud-shield-chip", hidden: true },
      h("span", { class: "hud-shield-icon", "aria-hidden": "true" }, iconEl("shield")),
      this.playerShieldText,
    );
    this.playerHpFill = h("span", { class: "hud-hp-fill hud-player-fill" });
    this.playerShieldCap = h("span", { class: "hud-shield-cap" });
    this.playerHp = h(
      "div",
      { class: "hud-hpbar hud-player-bar", role: "progressbar", "aria-valuemin": "0", "aria-label": "Player health", "data-testid": "hud-player-hp" },
      this.playerHpFill,
      this.playerShieldCap,
    );
    this.playerCue = h(
      "p",
      { class: "hud-cue", "data-testid": "hud-player-cue", hidden: true },
      h("span", { class: "hud-cue-icon", "aria-hidden": "true" }, iconEl("shield")),
      "Ally bar: blue + solid · shield = gold cap",
    );
    this.playerRoot = h(
      "section",
      { class: "hud-player panel", "data-testid": "hud-player", role: "group" },
      h("div", { class: "hud-player-head" }, this.playerNameEl, this.playerShieldChip, this.playerHpText),
      this.playerHp,
      this.playerCue,
    );

    this.skillDock = h("div", { class: "hud-skill-dock", "data-testid": "hud-skill-dock", role: "group", "aria-label": "Skills" });

    this.strikeRingCircle = document.createElementNS(SVG_NS, "circle");
    this.strikeRingCircle.setAttribute("cx", "50");
    this.strikeRingCircle.setAttribute("cy", "50");
    this.strikeRingCircle.setAttribute("r", String(RING_RADIUS));
    this.strikeRingCircle.setAttribute("fill", "none");
    this.strikeRingCircle.setAttribute("stroke-width", "5");
    this.strikeRingCircle.setAttribute("stroke-linecap", "round");
    this.strikeRingCircle.setAttribute("stroke-dasharray", String(RING_CIRCUMFERENCE));
    this.strikeRingCircle.setAttribute("stroke-dashoffset", String(RING_CIRCUMFERENCE));
    this.strikeRing = document.createElementNS(SVG_NS, "svg");
    this.strikeRing.setAttribute("viewBox", "0 0 100 100");
    this.strikeRing.setAttribute("class", "hud-timing-ring");
    this.strikeRing.setAttribute("data-testid", "hud-timing-ring");
    this.strikeRing.setAttribute("aria-hidden", "true");
    this.strikeRing.setAttribute("hidden", "");
    this.strikeRing.append(this.strikeRingCircle);

    this.strikeVeil = h("span", { class: "hud-strike-veil" });
    this.strikeState = h("span", { class: "hud-strike-state" });
    const strikeLabel = h("span", { class: "hud-strike-label" }, "STRIKE");
    this.strikeButton = h(
      "button",
      { type: "button", class: "hud-strike", "data-testid": "hud-strike", "aria-label": "Strike, key Space" },
      this.strikeRing,
      this.strikeVeil,
      strikeLabel,
      this.strikeState,
    );
    this.wireStrike();

    const controls = h("div", { class: "hud-controls" }, this.skillDock, this.strikeButton);
    // A <footer> inside the HUD would be a second contentinfo landmark beside the app shell's
    // own footer; the dock is a labelled region instead.
    const dock = h("div", { class: "hud-dock", role: "region", "aria-label": "Actions" }, autoStrip, this.playerRoot, controls);

    this.element = h("div", { class: "hud-chrome" }, top, this.arena, dock);
    this.wireGlobalSuppression();
  }

  private wireGlobalSuppression(): void {
    const suppress = (event: Event) => event.preventDefault();
    this.element.addEventListener("contextmenu", (event) => {
      const target = event.target as Element | null;
      if (target && target.closest(".hud-skill, .hud-strike")) event.preventDefault();
    });
    this.strikeButton.addEventListener("contextmenu", suppress);
    this.strikeButton.addEventListener("dragstart", suppress);
  }

  private commandsForSkill(id: SkillId): { hold: boolean } {
    return { hold: id === "ward" || id === "lance" };
  }

  private wireSkill(node: SkillNode): void {
    const { id } = node;
    const { hold } = this.commandsForSkill(id);
    const button = node.button;
    if (!hold) {
      button.addEventListener("click", () => {
        if (this.skillDisabled(id)) return;
        this.commands.skillTap(id);
      });
      return;
    }
    button.addEventListener("contextmenu", (event) => event.preventDefault());
    button.addEventListener("pointerdown", (event) => {
      if (this.skillDisabled(id)) return;
      if (event.button !== undefined && event.button !== 0) return;
      event.preventDefault();
      try {
        button.setPointerCapture(event.pointerId);
      } catch {
        /* pointer capture is optional */
      }
      this.heldSkillPointer = { id, pointerId: event.pointerId };
      button.setAttribute("data-held", "true");
      this.commands.skillHoldStart(id);
    });
    const release = (event: PointerEvent, cancelled: boolean) => {
      if (!this.heldSkillPointer || this.heldSkillPointer.id !== id || this.heldSkillPointer.pointerId !== event.pointerId) return;
      this.heldSkillPointer = null;
      button.removeAttribute("data-held");
      try {
        button.releasePointerCapture(event.pointerId);
      } catch {
        /* already released */
      }
      if (cancelled) this.commands.skillCancel(id);
      else this.commands.skillHoldEnd(id);
    };
    button.addEventListener("pointerup", (event) => release(event, false));
    button.addEventListener("pointercancel", (event) => release(event, true));
    button.addEventListener("click", (event) => {
      if (event.detail !== 0) return;
      if (this.skillDisabled(id)) return;
      this.commands.skillHoldStart(id);
      this.commands.skillHoldEnd(id);
    });
  }

  private wireStrike(): void {
    const button = this.strikeButton;
    button.addEventListener("contextmenu", (event) => event.preventDefault());
    button.addEventListener("pointerdown", (event) => {
      if (event.button !== undefined && event.button !== 0) return;
      event.preventDefault();
      try {
        button.setPointerCapture(event.pointerId);
      } catch {
        /* optional */
      }
      this.strikePointerId = event.pointerId;
      button.setAttribute("data-held", "true");
      this.commands.strikeHoldStart();
    });
    const release = (event: PointerEvent) => {
      if (this.strikePointerId !== event.pointerId) return;
      this.strikePointerId = null;
      button.removeAttribute("data-held");
      try {
        button.releasePointerCapture(event.pointerId);
      } catch {
        /* already released */
      }
      this.commands.strikeHoldEnd();
    };
    button.addEventListener("pointerup", release);
    button.addEventListener("pointercancel", release);
    button.addEventListener("click", (event) => {
      if (event.detail !== 0) return;
      this.commands.strikeTap();
    });
  }

  /** Keyboard hold start/end hooks used by the global keyboard map. */
  keyHoldStart(skillId: SkillId): void {
    if (this.skillDisabled(skillId) || this.heldSkillKeys.has(skillId)) return;
    this.heldSkillKeys.add(skillId);
    this.commands.skillHoldStart(skillId);
  }

  keyHoldEnd(skillId: SkillId): void {
    if (!this.heldSkillKeys.has(skillId)) return;
    this.heldSkillKeys.delete(skillId);
    this.commands.skillHoldEnd(skillId);
  }

  keyStrikeStart(): void {
    if (this.strikeKeyHeld) return;
    this.strikeKeyHeld = true;
    this.commands.strikeHoldStart();
  }

  keyStrikeEnd(): void {
    if (!this.strikeKeyHeld) return;
    this.strikeKeyHeld = false;
    this.commands.strikeHoldEnd();
  }

  /** Cancels any in-flight holds (blur, hidden tab, opening a sheet). */
  releaseHolds(): void {
    if (this.heldSkillPointer) {
      const { id } = this.heldSkillPointer;
      this.heldSkillPointer = null;
      this.commands.skillCancel(id);
    }
    for (const id of this.heldSkillKeys) this.commands.skillCancel(id);
    this.heldSkillKeys.clear();
    if (this.strikePointerId !== null) {
      this.strikePointerId = null;
      this.commands.strikeHoldEnd();
    }
    if (this.strikeKeyHeld) {
      this.strikeKeyHeld = false;
      this.commands.strikeHoldEnd();
    }
    for (const node of this.skills.values()) node.button.removeAttribute("data-held");
    this.strikeButton.removeAttribute("data-held");
  }

  skillDisabled(id: SkillId): boolean {
    const skill = this.combat?.skills.find((item) => item.id === id);
    return !skill || skill.state === "disabled";
  }

  skillButtonFor(id: SkillId): HTMLButtonElement | null {
    return this.skills.get(id)?.button ?? null;
  }

  private toggleSection(el: HTMLElement, visible: boolean, before: Element | null = this.floatLayer): void {
    if (visible) {
      if (!el.parentNode) this.arena.insertBefore(el, before);
    } else if (el.parentNode) {
      el.remove();
    }
  }

  update(input: ChromeInput): void {
    const { snapshot, combat, settings, autoBattle } = input;
    this.combat = combat;
    this.autoBattle = autoBattle;
    setHidden(this.element, false);
    setAttr(this.element, "data-intensity", combat?.intensity ?? "idle");
    const patterned = enemyHpPatternsActive(settings);
    setAttr(this.floorDirection, "data-direction", combat?.floor.direction ?? "ascent");

    if (!combat) {
      setHidden(this.enemyRoot, true);
      this.toggleSection(this.telegraphRoot, false);
      this.toggleSection(this.promptRoot, false);
      this.toggleSection(this.comboRoot, false);
      setHidden(this.strikeRing, true);
      return;
    }

    const floor = combat.floor;
    setText(this.floorTitle, formatFloorTitle(floor));
    setText(this.floorSub, formatFloorSub(floor));
    setText(this.floorDirectionLabel, formatDirection(floor.direction));
    setAttr(this.floorRoot, "aria-label", `${formatFloorTitle(floor)}, ${floor.tier}, Wave ${floor.wave} of ${floor.wavesTotal}`);
    if (this.directionSig !== floor.direction) {
      this.directionSig = floor.direction;
      clear(this.floorDirectionIcon);
      this.floorDirectionIcon.append(iconEl(floor.direction === "descent" ? "arrow-down" : "arrow-up"));
    }
    const floorPct = percentValue(floor.progress);
    setAttr(this.floorProgress, "aria-valuenow", floorPct);
    setAttr(this.floorProgress, "aria-valuetext", floorProgressValueText(floor));
    setScale(this.floorProgressFill, floor.progress);

    const res = combat.resources;
    setText(this.gold.value, formatGoldValue(res.gold));
    setText(this.gold.sub, formatGoldSub(res.goldPerMin));
    setHidden(this.gold.sub, false);
    setAttr(this.gold.root, "aria-label", `Gold: ${formatInt(res.gold)}, plus ${formatInt(res.goldPerMin)} per minute`);
    setText(this.embers.value, formatInt(res.emberShards));
    setAttr(this.embers.root, "aria-label", `Ember Shards: ${formatInt(res.emberShards)}`);
    setHidden(this.embers.sub, true);
    setText(this.gems.value, formatInt(res.gems));
    setAttr(this.gems.root, "aria-label", `Gems: ${formatInt(res.gems)}`);
    setHidden(this.gems.sub, true);

    const enemy = combat.enemy;
    if (!enemy) {
      setHidden(this.enemyRoot, true);
    } else {
      setHidden(this.enemyRoot, false);
      setText(this.enemyName, enemy.name);
      setText(this.enemyLevel, enemy.levelLabel);
      setText(this.enemyPct, enemyPercent(enemy));
      if (enemy.alert) {
        if (!this.enemyAlert.parentNode) this.enemyName.parentElement?.insertBefore(this.enemyAlert, this.enemyPct);
        setHidden(this.enemyAlert, false);
      } else {
        this.enemyAlert.remove();
      }
      const enemyPct = percentValue(enemy.hpMax > 0 ? enemy.hp / enemy.hpMax : 0);
      setAttr(this.enemyHp, "aria-valuenow", enemy.hp);
      setAttr(this.enemyHp, "aria-valuemax", enemy.hpMax);
      setAttr(this.enemyHp, "aria-valuetext", enemyValueText(enemy, patterned));
      setScale(this.enemyHpFill, enemy.hpMax > 0 ? enemy.hp / enemy.hpMax : 0);
      setScale(this.enemyHpTrail, enemy.hpMax > 0 ? enemy.trailingHp / enemy.hpMax : 0);
      const tagText = formatEnemyTag(enemy);
      setText(this.enemyTag, tagText);
      setHidden(this.enemyTag, tagText.length === 0);
      setHidden(this.enemyCue, !patterned);
      setAttr(this.enemyRoot, "data-pct", enemyPct);
    }

    const telegraph = input.telegraph;
    if (!telegraph) {
      this.toggleSection(this.telegraphRoot, false);
    } else {
      this.toggleSection(this.telegraphRoot, true, this.enemyRoot.nextSibling && this.enemyRoot.parentNode === this.arena ? (this.enemyRoot.nextSibling as Element) : this.floatLayer);
      setHidden(this.telegraphRoot, false);
      setAttr(this.telegraphRoot, "data-kind", telegraph.telegraph.kind);
      setText(this.telegraphTitle, telegraph.telegraph.title);
      setText(this.telegraphHint, telegraph.telegraph.hint);
      setText(this.telegraphCountdown, `${(Math.max(0, telegraph.remainingMs) / 1000).toFixed(1)}s`);
      setAttr(this.telegraphRoot, "aria-label", `${telegraph.telegraph.title}. ${telegraph.telegraph.hint}.`);
    }

    if (input.prompt) {
      this.toggleSection(this.promptRoot, true);
      setHidden(this.promptRoot, false);
      setText(this.promptText, input.prompt.text);
      setAttr(this.promptRoot, "data-kind", input.prompt.kind);
    } else {
      this.toggleSection(this.promptRoot, false);
    }

    if (input.combo) {
      const labels = formatCombo(input.combo);
      this.toggleSection(this.comboRoot, true);
      setHidden(this.comboRoot, false);
      setText(this.comboText, labels.combo);
      setText(this.dpsText, labels.dps);
      setAttr(this.comboRoot, "aria-label", comboAnnouncement(input.combo));
    } else {
      this.toggleSection(this.comboRoot, false);
    }

    setText(this.autoLabel, formatAutoLabel(autoBattle));
    setAttr(this.autoButton, "aria-pressed", autoBattle ? "true" : "false");
    setText(this.autoYield, formatAutoSub(res.goldPerMin));
    const autoSig = autoBattle ? "on" : "off";
    if (this.autoSig !== autoSig) {
      this.autoSig = autoSig;
      clear(this.autoIcon);
      this.autoIcon.append(iconEl(autoBattle ? "pause" : "play"));
    }

    const player = combat.player;
    setText(this.playerNameEl, formatPlayerName(player));
    setText(this.playerHpText, formatHp(player.hp, player.hpMax));
    setAttr(this.playerRoot, "aria-label", playerGroupLabel(player));
    const hpRatio = player.hpMax > 0 ? player.hp / player.hpMax : 0;
    const shieldRatio = player.hpMax > 0 ? player.shield / player.hpMax : 0;
    setAttr(this.playerHp, "aria-valuenow", player.hp);
    setAttr(this.playerHp, "aria-valuemax", player.hpMax);
    setAttr(this.playerHp, "aria-valuetext", playerValueText(player));
    setScale(this.playerHpFill, hpRatio);
    const shieldVisible = player.shield > 0;
    setHidden(this.playerShieldChip, !shieldVisible);
    setHidden(this.playerShieldCap, !shieldVisible);
    setText(this.playerShieldText, `Shield ${formatInt(player.shield)}`);
    if (shieldVisible) {
      const startPct = Math.min(100, Math.max(0, hpRatio * 100));
      const widthPct = Math.min(100 - startPct, Math.max(0, shieldRatio * 100));
      this.playerShieldCap.style.left = `${startPct.toFixed(3)}%`;
      this.playerShieldCap.style.width = `${widthPct.toFixed(3)}%`;
    }
    setHidden(this.playerCue, settings.colorblind === "off");

    this.updateSkills(combat.skills, input.liveCooldowns);
    this.updateStrike(combat, input.strikeCooldownMs, input.timing);
    this.updateFloaters(input.floaters, settings.reduceMotion);

    // Keep settings-derived data attributes on the chrome for pattern/contrast CSS.
    setAttr(this.element, "data-enemy-hp-patterns", settings.enemyHpPatterns ? "true" : "false");
    setAttr(this.element, "data-colorblind", settings.colorblind);
    void snapshot;
  }

  private updateSkills(skills: readonly SkillStateView[], liveCooldowns: ReadonlyMap<SkillId, number>): void {
    const sig = skills.map((skill) => `${skill.id}:${skill.key}:${skill.name}:${skill.icon}`).join("|");
    if (sig !== this.skillSig) {
      this.skillSig = sig;
      this.skills.clear();
      clear(this.skillDock);
      for (const skill of skills) {
        const key = h("span", { class: "hud-skill-key", "aria-hidden": "true" }, skill.key);
        const icon = h("span", { class: "hud-skill-icon", "aria-hidden": "true" }, iconEl(skill.icon));
        const name = h("span", { class: "hud-skill-name" });
        // Visible label + state are decorative for assistive tech: the button carries the
        // full accessible name (skillAccessibleName); WCAG 2.5.3 label-in-name would otherwise
        // flag the DOM text against it (axe label-content-name-mismatch).
        const visibleCopy = h("span", { class: "hud-skill-copy", "aria-hidden": "true" }, name);
        const meta = h("span", { class: "hud-skill-meta", "aria-hidden": "true" });
        const chargeFill = h("span", { class: "hud-skill-charge-fill" });
        const chargeBar = h("span", { class: "hud-skill-charge", "aria-hidden": "true", hidden: true }, chargeFill);
        const veil = h("span", { class: "hud-skill-veil", "aria-hidden": "true", hidden: true });
        const button = h(
          "button",
          { type: "button", class: "hud-skill", "data-testid": `hud-skill-${skill.id}`, "data-skill": skill.id },
          key,
          icon,
          visibleCopy,
          meta,
        );
        const node: SkillNode = { id: skill.id, button, key, icon, name, meta, chargeBar, chargeFill, veil, iconName: skill.icon, iconSig: skill.icon };
        this.wireSkill(node);
        this.skills.set(skill.id, node);
        this.skillDock.append(button);
      }
    }
    for (const skill of skills) {
      const node = this.skills.get(skill.id);
      if (!node) continue;
      if (node.iconSig !== skill.icon) {
        node.iconSig = skill.icon;
        clear(node.icon);
        node.icon.append(iconEl(skill.icon));
      }
      setText(node.name, skill.name);
      setText(node.key, skill.key);
      const liveCooldown = liveCooldowns.get(skill.id) ?? skill.cooldownMs;
      setAttr(node.button, "data-state", skill.state);
      setAttr(node.button, "aria-disabled", skill.state === "disabled" ? "true" : "false");
      setAttr(node.button, "aria-label", skillAccessibleName(skill, liveCooldown));
      let meta = "";
      if (skill.state === "cooldown") {
        meta = formatCooldown(liveCooldown);
      } else if (skill.state === "charging") {
        meta = formatCharge(skill.charge);
      } else if (skill.state === "active") {
        meta = "Active";
      } else if (skill.state === "disabled") {
        meta = "Disabled";
      }
      setText(node.meta, meta);
      const charging = skill.state === "charging";
      if (charging) {
        if (!node.chargeBar.parentNode) node.button.append(node.chargeBar);
        setHidden(node.chargeBar, false);
        setScale(node.chargeFill, skill.charge ?? 0);
      } else if (node.chargeBar.parentNode) {
        node.chargeBar.remove();
      }
      const cooling = skill.state === "cooldown";
      if (cooling) {
        if (!node.veil.parentNode) node.button.append(node.veil);
        setHidden(node.veil, false);
      } else if (node.veil.parentNode) {
        node.veil.remove();
      }
      if (cooling) {
        const total = skill.cooldownMsMax && skill.cooldownMsMax > 0 ? skill.cooldownMsMax : Math.max(1, liveCooldown ?? 1);
        const ratio = Math.min(1, Math.max(0, (liveCooldown ?? 0) / total));
        node.veil.style.transform = `scaleY(${ratio.toFixed(4)})`;
      }
    }
  }

  private updateStrike(combat: CombatSnapshot, cooldownMs: number | null, timing: ChromeTiming | null): void {
    const strike = combat.strike;
    const state = cooldownMs !== null && cooldownMs > 0 ? "cooldown" : strike.state;
    setAttr(this.strikeButton, "data-state", state);
    if (state === "cooldown") {
      const remaining = cooldownMs ?? strike.cooldownMs ?? 0;
      setText(this.strikeState, formatCooldown(remaining));
      setHidden(this.strikeVeil, false);
    } else {
      setText(this.strikeState, "");
      setHidden(this.strikeVeil, true);
    }
    const ringVisible = Boolean(timing?.visible);
    setHidden(this.strikeRing, !ringVisible);
    if (timing && ringVisible) {
      const progress = Math.min(1, Math.max(0, timing.progress));
      if (Math.abs(progress - this.lastRingProgress) > 0.0005) {
        this.lastRingProgress = progress;
        this.strikeRingCircle.setAttribute("stroke-dashoffset", String(RING_CIRCUMFERENCE * (1 - progress)));
        this.strikeRing.setAttribute("data-progress", progress.toFixed(3));
      }
    }
  }

  private updateFloaters(floaters: readonly ChromeFloater[], reduceMotion: boolean): void {
    const visible = reduceMotion ? [] : floaters.slice(0, MAX_FLOATERS);
    while (this.floaters.length < visible.length && this.floaters.length < FLOATER_POOL) {
      const node = h("span", { class: "hud-floater" });
      this.floaters.push(node);
      this.floatLayer.append(node);
    }
    for (let i = 0; i < this.floaters.length; i += 1) {
      const node = this.floaters[i];
      const entry = visible[i];
      if (!entry) {
        setHidden(node, true);
        setAttr(node, "class", "hud-floater");
        continue;
      }
      const { floater } = entry;
      setHidden(node, false);
      setAttr(node, "data-kind", floater.kind);
      setAttr(node, "class", entry.live ? "hud-floater is-live" : "hud-floater");
      const anchor = designAnchorPercent(floater.x, floater.y);
      node.style.left = `${anchor.left}%`;
      node.style.top = `${anchor.top}%`;
      const mainText = floater.sub ? `${floater.text}` : floater.text;
      const label = floater.sub ? `${floater.text} ${floater.sub}` : floater.text;
      if (node.getAttribute("data-label") !== label) {
        node.setAttribute("data-label", label);
        clear(node);
        node.append(h("span", { class: "hud-floater-main" }, mainText));
        if (floater.sub) node.append(h("span", { class: "hud-floater-sub" }, floater.sub));
      }
    }
  }
}

export function floaterPoolSize(): number {
  return FLOATER_POOL;
}

export function unusedAttrs(_: AttrMap): void {
  /* keep AttrMap exported for callers/tests without tree-shaking surprises */
}
