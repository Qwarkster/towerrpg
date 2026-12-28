import type {
  ColorblindMode,
  FlashIntensity,
  HudBridge,
  HudEvent,
  HudSettings,
  HudSnapshot,
  SessionReturnPayload,
  TextScale,
} from "../contracts/hud-bridge";
import {
  clear,
  focusableIn,
  h,
  setAttr,
  setHidden,
  setScale,
  setText,
  trapTabKey,
  tryFocus,
} from "./dom";
import { iconEl } from "./icons";
import { idempotencyKey, type AnnouncePriority, type ToastItem } from "./state";
import {
  COLORBLIND_LABELS,
  FLASH_LABELS,
  TEXT_SCALE_LABELS,
  TEXT_SCALES,
  formatAudioPercent,
  formatSessionReturn,
  formatTextScale,
  stepTextScale,
} from "./format";

export interface SheetDeps {
  readonly bridge: HudBridge;
  readonly announce: (message: string, priority?: AnnouncePriority) => void;
  readonly showToast: (item: ToastItem, durationMs?: number) => void;
  readonly dismissToast: (id: string) => void;
}

interface SwitchRefs {
  readonly button: HTMLButtonElement;
}

interface PickerState {
  readonly root: HTMLElement;
  readonly returnFocus: HTMLElement;
  readonly close: () => void;
  readonly update?: (settings: HudSettings) => void;
  readonly initialFocus?: HTMLElement;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (target as HTMLElement).isContentEditable === true;
}

export class SettingsSheet {
  readonly element: HTMLElement;
  private readonly heading: HTMLElement;
  private readonly backButton: HTMLButtonElement;
  private readonly doneButton: HTMLButtonElement;
  private readonly resetButton: HTMLButtonElement;
  private readonly replayButton: HTMLButtonElement;

  private readonly textMinus: HTMLButtonElement;
  private readonly textValue: HTMLElement;
  private readonly textPlus: HTMLButtonElement;

  private readonly switches = new Map<keyof HudSettings, SwitchRefs>();
  private readonly colorblindValue: HTMLElement;
  private readonly flashValue: HTMLElement;
  private readonly audioValue: HTMLElement;
  private readonly colorblindButton: HTMLButtonElement;
  private readonly flashButton: HTMLButtonElement;
  private readonly audioButton: HTMLButtonElement;

  private settings: HudSettings;
  private vibration = true;
  private picker: PickerState | null = null;
  private destroyed = false;

  constructor(private readonly deps: SheetDeps, initial: HudSettings) {
    this.settings = initial;
    const commands = deps.bridge.commands;

    const row = (id: string, title: string, desc: string, control: HTMLElement, testId?: string): HTMLElement => {
      const titleId = `hud-set-${id}-title`;
      const descId = `hud-set-${id}-desc`;
      const copy = h(
        "div",
        { class: "hud-row-copy" },
        h("p", { class: "hud-row-title", id: titleId }, title),
        h("p", { class: "hud-row-desc", id: descId }, desc),
      );
      if (control.tagName === "BUTTON" && control.getAttribute("role") === "switch") {
        control.setAttribute("aria-labelledby", titleId);
        control.setAttribute("aria-describedby", descId);
      }
      return h("div", { class: "hud-row", "data-testid": testId }, copy, control);
    };

    const makeSwitch = (key: keyof HudSettings, testId: string, title: string, desc: string): HTMLElement => {
      const button = h(
        "button",
        { type: "button", class: "hud-switch", role: "switch", "aria-checked": "false", "data-testid": testId },
        h("span", { class: "hud-switch-knob", "aria-hidden": "true" }),
      );
      button.addEventListener("click", () => {
        if (button.hasAttribute("disabled")) return;
        const current = Boolean(this.settings[key]);
        const next = !current;
        commands.updateSetting(key, next as never);
        this.deps.announce(`${title} ${next ? "on" : "off"}`, "polite");
      });
      this.switches.set(key, { button });
      return row(String(key), title, desc, button, `set-row-${testId.replace(/^set-toggle-/, "")}`);
    };

    // DISPLAY
    this.textMinus = h(
      "button",
      { type: "button", class: "hud-step-btn", "data-testid": "set-text-size-minus", "aria-label": "Decrease text size" },
      h("span", { "aria-hidden": "true" }, "−"),
    );
    this.textValue = h("output", { class: "hud-step-value", "data-testid": "set-text-size-value", "aria-live": "polite" });
    this.textPlus = h(
      "button",
      { type: "button", class: "hud-step-btn", "data-testid": "set-text-size-plus", "aria-label": "Increase text size" },
      h("span", { "aria-hidden": "true" }, "+"),
    );
    this.textMinus.addEventListener("click", () => this.nudgeTextScale(-1));
    this.textPlus.addEventListener("click", () => this.nudgeTextScale(1));
    const stepper = h(
      "div",
      { class: "hud-stepper", role: "group", "aria-label": "Text size", "aria-labelledby": "hud-set-textSize-title" },
      this.textMinus,
      this.textValue,
      this.textPlus,
    );
    const textRow = h(
      "div",
      { class: "hud-row", "data-testid": "set-row-text-size" },
      h(
        "div",
        { class: "hud-row-copy" },
        h("p", { class: "hud-row-title", id: "hud-set-textSize-title" }, "Text size"),
        h("p", { class: "hud-row-desc", id: "hud-set-textSize-desc" }, "Scale HUD text and touch targets without zooming the scene"),
      ),
      stepper,
    );

    const displayGroup = h(
      "section",
      { class: "hud-card hud-settings-group", "data-testid": "set-group-display", "aria-labelledby": "hud-grp-display" },
      h("h3", { class: "overline", id: "hud-grp-display" }, "DISPLAY"),
      textRow,
      makeSwitch("highContrast", "set-toggle-high-contrast", "High contrast outlines", "Stronger panel fills, borders and bar outlines"),
      makeSwitch("reduceMotion", "set-toggle-reduce-motion", "Reduce motion", "Fade-only transitions, static effects and no camera shake"),
      makeSwitch("haptics", "set-toggle-haptics", "Haptics", "Vibrate on impacts, stamps and key events"),
    );

    // VISION & COLOR
    this.colorblindValue = h("span", { class: "hud-value-text", "data-testid": "set-value-colorblind-value" });
    this.colorblindButton = h(
      "button",
      { type: "button", class: "hud-value-btn", "data-testid": "set-value-colorblind", "aria-haspopup": "dialog" },
      this.colorblindValue,
    );
    this.colorblindButton.addEventListener("click", () => this.openColorblindPicker());
    const colorblindRow = row(
      "colorblind",
      "Colorblind mode",
      "Palette tuned for colour vision deficiency",
      this.colorblindButton,
      "set-row-colorblind",
    );

    const visionGroup = h(
      "section",
      { class: "hud-card hud-settings-group", "data-testid": "set-group-vision", "aria-labelledby": "hud-grp-vision" },
      h("h3", { class: "overline", id: "hud-grp-vision" }, "VISION & COLOR"),
      colorblindRow,
      makeSwitch("enemyHpPatterns", "set-toggle-enemy-hp-patterns", "Enemy HP patterns", "Hatch the enemy bar and add a text cue"),
    );

    this.flashValue = h("span", { class: "hud-value-text", "data-testid": "set-value-flash-value" });
    this.flashButton = h(
      "button",
      { type: "button", class: "hud-value-btn", "data-testid": "set-value-flash", "aria-haspopup": "dialog" },
      this.flashValue,
    );
    this.flashButton.addEventListener("click", () => this.openFlashPicker());
    const flashRow = row("flash", "Flash intensity", "Limit burst flashes in combat overlays", this.flashButton, "set-row-flash");
    visionGroup.append(flashRow);

    // CONTROLS & AUDIO
    this.audioValue = h("span", { class: "hud-value-text", "data-testid": "set-value-audio-value" });
    this.audioButton = h(
      "button",
      { type: "button", class: "hud-value-btn", "data-testid": "set-value-audio", "aria-haspopup": "dialog" },
      this.audioValue,
    );
    this.audioButton.addEventListener("click", () => this.openAudioPicker());
    const audioRow = row("audio", "Music & SFX", "Master, music and effects volumes", this.audioButton, "set-row-audio");

    this.replayButton = h("button", { type: "button", class: "hud-link-btn hud-replay", "data-testid": "set-replay" }, "Replay tutorial");
    this.replayButton.addEventListener("click", () => {
      commands.replayOnboarding();
      this.deps.announce("Replaying tutorial", "polite");
    });

    const controlsGroup = h(
      "section",
      { class: "hud-card hud-settings-group", "data-testid": "set-group-controls", "aria-labelledby": "hud-grp-controls" },
      h("h3", { class: "overline", id: "hud-grp-controls" }, "CONTROLS & AUDIO"),
      makeSwitch("oneThumb", "set-toggle-one-thumb", "One-thumb layout", "Keep every control in the lower 40% of the screen"),
      makeSwitch("autoBattleDefault", "set-toggle-auto-battle-default", "Auto-battle by default", "Start idle combat automatically when combat begins"),
      audioRow,
      this.replayButton,
    );

    this.backButton = h("button", { type: "button", class: "hud-icon-btn", "data-testid": "set-back", "aria-label": "Back to game" }, iconEl("back"));
    this.backButton.addEventListener("click", () => {
      if (this.picker) this.closePicker();
      else commands.closeSheet("settings");
    });
    this.heading = h("h2", { class: "hud-sheet-title", id: "hud-set-title", tabindex: "-1" }, "Accessibility");
    this.resetButton = h("button", { type: "button", class: "hud-btn hud-btn-ghost", "data-testid": "set-reset" }, "Reset defaults");
    this.resetButton.addEventListener("click", () => this.handleReset());
    this.doneButton = h("button", { type: "button", class: "hud-btn hud-btn-ember", "data-testid": "set-done" }, "Done");
    this.doneButton.addEventListener("click", () => commands.closeSheet("settings"));

    const header = h(
      "header",
      { class: "hud-sheet-head" },
      this.backButton,
      h(
        "div",
        { class: "hud-sheet-heading" },
        h("p", { class: "overline", id: "hud-set-overline" }, "SETTINGS"),
        this.heading,
        h("p", { class: "hud-sheet-sub", id: "hud-set-sub" }, "WCAG 2.2 AA targets · one-thumb layout · reduced motion"),
      ),
    );
    const body = h(
      "div",
      { class: "hud-sheet-body", tabindex: "0", role: "region", "aria-label": "Settings" },
      displayGroup,
      visionGroup,
      controlsGroup,
    );
    const footer = h("footer", { class: "hud-sheet-footer" }, this.resetButton, this.doneButton);
    this.element = h(
      "section",
      {
        class: "hud-sheet hud-sheet-settings",
        "data-testid": "sheet-settings",
        role: "dialog",
        "aria-modal": "true",
        "aria-labelledby": "hud-set-title",
        "aria-describedby": "hud-set-sub",
      },
      header,
      body,
      footer,
    );
    this.updateSettings(initial, true);
  }

  focusInitial(): void {
    tryFocus(this.heading);
  }

  update(snapshot: HudSnapshot): void {
    if (this.destroyed) return;
    this.vibration = snapshot.capabilities.vibration;
    this.updateSettings(snapshot.settings, false);
  }

  private updateSettings(settings: HudSettings, force: boolean): void {
    if (!force) {
      const same =
        settings.textScale === this.settings.textScale &&
        settings.highContrast === this.settings.highContrast &&
        settings.reduceMotion === this.settings.reduceMotion &&
        settings.haptics === this.settings.haptics &&
        settings.colorblind === this.settings.colorblind &&
        settings.enemyHpPatterns === this.settings.enemyHpPatterns &&
        settings.flashIntensity === this.settings.flashIntensity &&
        settings.oneThumb === this.settings.oneThumb &&
        settings.autoBattleDefault === this.settings.autoBattleDefault &&
        settings.audio.master === this.settings.audio.master &&
        settings.audio.music === this.settings.audio.music &&
        settings.audio.sfx === this.settings.audio.sfx;
      if (same) return;
    }
    const previousTextScale = this.settings.textScale;
    const previousAudio = this.settings.audio;
    this.settings = settings;
    const scaleIndex = TEXT_SCALES.indexOf(settings.textScale);
    setText(this.textValue, formatTextScale(settings.textScale));
    this.textMinus.disabled = scaleIndex <= 0;
    this.textPlus.disabled = scaleIndex >= TEXT_SCALES.length - 1;
    this.textMinus.setAttribute("aria-disabled", this.textMinus.disabled ? "true" : "false");
    this.textPlus.setAttribute("aria-disabled", this.textPlus.disabled ? "true" : "false");

    const updateSwitch = (key: keyof HudSettings, extraDisabled = false) => {
      const refs = this.switches.get(key);
      if (!refs) return;
      const checked = Boolean(settings[key]);
      setAttr(refs.button, "aria-checked", checked ? "true" : "false");
      setAttr(refs.button, "data-checked", checked ? "true" : "false");
      refs.button.disabled = extraDisabled;
      refs.button.setAttribute("aria-disabled", extraDisabled ? "true" : "false");
    };
    for (const key of this.switches.keys()) updateSwitch(key, key === "haptics" && !this.vibration);

    setText(this.colorblindValue, COLORBLIND_LABELS[settings.colorblind]);
    this.colorblindButton.setAttribute("aria-label", `Colorblind mode: ${COLORBLIND_LABELS[settings.colorblind]}`);
    setText(this.flashValue, FLASH_LABELS[settings.flashIntensity]);
    this.flashButton.setAttribute("aria-label", `Flash intensity: ${FLASH_LABELS[settings.flashIntensity]}`);
    setText(this.audioValue, formatAudioPercent(settings.audio));
    this.audioButton.setAttribute("aria-label", `Music & SFX: ${formatAudioPercent(settings.audio)}`);

    if (this.picker) this.picker.update?.(settings);
    void previousTextScale;
    void previousAudio;
  }

  private nudgeTextScale(delta: 1 | -1): void {
    const next: TextScale = stepTextScale(this.settings.textScale, delta);
    if (next === this.settings.textScale) return;
    this.deps.bridge.commands.updateSetting("textScale", next);
    this.deps.announce(`Text size ${TEXT_SCALE_LABELS[next]} ${next} percent`, "polite");
  }

  private handleReset(): void {
    this.deps.bridge.commands.resetSettings();
    this.deps.showToast(
      {
        id: "settings-reset",
        tone: "info",
        message: "Defaults restored",
        actionLabel: "Undo",
        action: () => {
          this.deps.bridge.commands.undoResetSettings();
          this.deps.dismissToast("settings-reset");
          this.deps.announce("Settings restored", "polite");
        },
      },
      5000,
    );
  }

  private openPicker(
    id: string,
    title: string,
    returnFocus: HTMLElement,
    buildBody: (dialog: HTMLElement, close: () => void) => { update?: (settings: HudSettings) => void; initialFocus?: HTMLElement },
    labelledBy?: string,
  ): void {
    if (this.picker) this.closePicker();
    // Value changes are applied asynchronously by the shell: refresh from the latest snapshot
    // before the picker builds so aria-checked and initial radio focus match the live value.
    const live = this.deps.bridge.getSnapshot()?.settings;
    if (live) this.updateSettings(live, false);
    const heading = h("h3", { class: "hud-picker-title", id: `hud-picker-${id}-title`, tabindex: "-1" }, title);
    const closeButton = h("button", { type: "button", class: "hud-icon-btn", "aria-label": "Close picker" }, iconEl("close"));
    const body = h("div", { class: "hud-picker-body" });
    const dialog = h(
      "div",
      {
        class: "hud-picker",
        role: "dialog",
        "aria-modal": "true",
        "aria-labelledby": `hud-picker-${id}-title`,
      },
      h("header", { class: "hud-picker-head" }, heading, closeButton),
      body,
    );
    if (labelledBy) dialog.setAttribute("aria-describedby", labelledBy);
    const root = h("div", { class: "hud-picker-backdrop", "data-testid": `hud-picker-${id}` }, dialog);
    const close = () => this.closePicker();
    closeButton.addEventListener("click", close);
    const inner = buildBody(body, close);
    const state: PickerState = {
      root,
      returnFocus,
      close,
      update: inner.update,
      initialFocus: inner.initialFocus ?? heading,
    };
    this.picker = state;
    (this.element.parentElement ?? this.element).append(root);
    tryFocus(state.initialFocus);
  }

  private closePicker(): void {
    const state = this.picker;
    if (!state) return;
    this.picker = null;
    state.root.remove();
    tryFocus(state.returnFocus);
  }

  private openColorblindPicker(): void {
    if (this.settings.colorblind === undefined) return;
    this.openPicker(
      "colorblind",
      "Colorblind mode",
      this.colorblindButton,
      (body) => {
        const options: ColorblindMode[] = ["off", "deuteranopia", "protanopia", "tritanopia"];
        const buttons = new Map<ColorblindMode, HTMLButtonElement>();
        const group = h("div", { class: "hud-options", role: "radiogroup", "aria-labelledby": "hud-picker-colorblind-title" });
        for (const mode of options) {
          const button = h(
            "button",
            { type: "button", class: "hud-option", role: "radio", "aria-checked": "false", "data-value": mode },
            h("span", { class: "hud-option-mark", "aria-hidden": "true" }, iconEl("check")),
            h("span", { class: "hud-option-label" }, COLORBLIND_LABELS[mode]),
          );
          button.addEventListener("click", () => {
            this.deps.bridge.commands.updateSetting("colorblind", mode);
            this.deps.announce(`Colorblind mode ${COLORBLIND_LABELS[mode]}`, "polite");
            this.closePicker();
          });
          buttons.set(mode, button);
          group.append(button);
        }
        body.append(group);
        const apply = (settings: HudSettings) => {
          for (const [mode, button] of buttons) {
            setAttr(button, "aria-checked", settings.colorblind === mode ? "true" : "false");
          }
        };
        apply(this.settings);
        return { update: apply, initialFocus: buttons.get(this.settings.colorblind) ?? buttons.get("off") ?? undefined };
      },
    );
  }

  private openFlashPicker(): void {
    this.openPicker(
      "flash",
      "Flash intensity",
      this.flashButton,
      (body) => {
        const options: FlashIntensity[] = ["off", "low", "full"];
        const buttons = new Map<FlashIntensity, HTMLButtonElement>();
        const group = h("div", { class: "hud-options", role: "radiogroup", "aria-labelledby": "hud-picker-flash-title" });
        for (const mode of options) {
          const button = h(
            "button",
            { type: "button", class: "hud-option", role: "radio", "aria-checked": "false", "data-value": mode },
            h("span", { class: "hud-option-mark", "aria-hidden": "true" }, iconEl("check")),
            h("span", { class: "hud-option-label" }, FLASH_LABELS[mode]),
          );
          button.addEventListener("click", () => {
            this.deps.bridge.commands.updateSetting("flashIntensity", mode);
            this.deps.announce(`Flash intensity ${FLASH_LABELS[mode]}`, "polite");
            this.closePicker();
          });
          buttons.set(mode, button);
          group.append(button);
        }
        body.append(group);
        const apply = (settings: HudSettings) => {
          for (const [mode, button] of buttons) {
            setAttr(button, "aria-checked", settings.flashIntensity === mode ? "true" : "false");
          }
        };
        apply(this.settings);
        return { update: apply, initialFocus: buttons.get(this.settings.flashIntensity) ?? buttons.get("low") ?? undefined };
      },
    );
  }

  private openAudioPicker(): void {
    this.openPicker(
      "audio",
      "Audio mixer",
      this.audioButton,
      (body) => {
        const rows: { key: "master" | "music" | "sfx"; label: string }[] = [
          { key: "master", label: "Master" },
          { key: "music", label: "Music" },
          { key: "sfx", label: "SFX" },
        ];
        const inputs = new Map<"master" | "music" | "sfx", HTMLInputElement>();
        const outputs = new Map<"master" | "music" | "sfx", HTMLOutputElement>();
        for (const rowDef of rows) {
          const id = `hud-audio-${rowDef.key}`;
          const input = h("input", {
            type: "range",
            class: "hud-range",
            id,
            min: "0",
            max: "100",
            step: "5",
            value: String(Math.round(this.settings.audio[rowDef.key] * 100)),
          });
          const output = h("output", { class: "hud-range-value", for: id });
          inputs.set(rowDef.key, input);
          outputs.set(rowDef.key, output);
          const syncOutput = () => setText(output, `${input.value}%`);
          syncOutput();
          input.addEventListener("input", () => {
            syncOutput();
            const nextAudio = {
              ...this.settings.audio,
              [rowDef.key]: Math.min(100, Math.max(0, Number(input.value))) / 100,
            };
            this.deps.bridge.commands.updateSetting("audio", nextAudio);
          });
          input.addEventListener("change", () => {
            this.deps.announce(`${rowDef.label} volume ${input.value} percent`, "polite");
          });
          body.append(
            h(
              "div",
              { class: "hud-audio-row" },
              h("label", { class: "hud-audio-label", for: id }, rowDef.label),
              input,
              output,
            ),
          );
        }
        const apply = (settings: HudSettings) => {
          for (const rowDef of rows) {
            const input = inputs.get(rowDef.key);
            const output = outputs.get(rowDef.key);
            if (!input || !output) continue;
            if (document.activeElement !== input) {
              input.value = String(Math.round(settings.audio[rowDef.key] * 100));
            }
            setText(output, `${input.value}%`);
          }
        };
        return { update: apply, initialFocus: inputs.get("master") ?? undefined };
      },
    );
  }

  /** Returns true when the key event was consumed by the sheet or its active picker. */
  handleKeydown(event: KeyboardEvent): boolean {
    if (this.picker) {
      const picker = this.picker;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        picker.close();
        return true;
      }
      if (event.key === "Tab") {
        trapTabKey(event, picker.root);
        return true;
      }
      // Keep typing/range keys inside the picker; block combat map.
      if (isEditableTarget(event.target) || event.key.startsWith("Arrow") || event.key === "Home" || event.key === "End") return true;
      return true;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      this.deps.bridge.commands.closeSheet("settings");
      return true;
    }
    if (event.key === "Tab") {
      trapTabKey(event, this.element);
      return true;
    }
    return false;
  }

  destroy(): void {
    this.destroyed = true;
    if (this.picker) {
      this.picker.root.remove();
      this.picker = null;
    }
    this.element.remove();
  }
}

export class SessionReturnSheet {
  readonly element: HTMLElement;
  private readonly heading: HTMLElement;
  private readonly closeButton: HTMLButtonElement;
  private readonly claimButton: HTMLButtonElement;
  private readonly boostButton: HTMLButtonElement;
  private readonly errorLine: HTMLElement;
  private payload: SessionReturnPayload;
  private readonly refs: {
    sub: HTMLElement;
    capTitle: HTMLElement;
    capSub: HTMLElement;
    capProgress: HTMLElement;
    capProgressFill: HTMLElement;
    rate: HTMLElement;
    earnings: HTMLElement;
    reportLine1: HTMLElement;
    reportLine2: HTMLElement;
    reportLine3: HTMLElement;
    reportProgress: HTMLElement;
    reportProgressFill: HTMLElement;
    dailyTitle: HTMLElement;
    dailySub: HTMLElement;
    footer: HTMLElement;
  };

  private claimKey = idempotencyKey("claim");
  private boostKey = idempotencyKey("boost");
  private pendingClaim = false;
  private pendingBoost = false;
  private claimDone = false;
  private boostDone = false;
  private claimError: string | null = null;
  private boostError: string | null = null;
  private sessionSig: string;

  constructor(private readonly deps: SheetDeps, payload: SessionReturnPayload) {
    this.payload = payload;
    this.sessionSig = `${payload.playerName}:${payload.awayMs}:${payload.floorHeld.current}`;
    const strings = formatSessionReturn(payload);
    const commands = deps.bridge.commands;

    this.heading = h("h2", { class: "hud-sheet-title", id: "hud-ret-title", tabindex: "-1" }, strings.title);
    this.refs = {
      sub: h("p", { class: "hud-sheet-sub", id: "hud-ret-sub" }, strings.sub),
      capTitle: h("h3", { class: "hud-card-title" }, strings.capTitle),
      capSub: h("p", { class: "hud-card-sub" }, strings.capSub),
      capProgress: h("div", {
        class: "hud-progress",
        role: "progressbar",
        "aria-valuemin": "0",
        "aria-valuemax": "100",
        "aria-label": "Idle cap used",
        "data-testid": "ret-cap-progress",
      }),
      capProgressFill: h("span", { class: "hud-progress-fill" }),
      rate: h("span", { class: "ret-rate", "data-testid": "ret-rate" }, strings.rateChip),
      earnings: h("ul", { class: "ret-earnings-list" }),
      reportLine1: h("p", { class: "ret-report-line" }, strings.reportLine1),
      reportLine2: h("p", { class: "ret-report-line" }, strings.reportLine2),
      reportLine3: h("p", { class: "ret-report-line" }, strings.reportLine3),
      reportProgress: h("div", {
        class: "hud-progress",
        role: "progressbar",
        "aria-valuemin": "0",
        "aria-valuemax": "100",
        "aria-label": "Auto-battle report progress",
      }),
      reportProgressFill: h("span", { class: "hud-progress-fill" }),
      dailyTitle: h("h3", { class: "hud-card-title" }, strings.dailyTitle),
      dailySub: h("p", { class: "hud-card-sub" }, strings.dailySub),
      footer: h("p", { class: "ret-footer-note", "data-testid": "ret-footer-note" }, strings.footer),
    };
    this.refs.capProgress.append(this.refs.capProgressFill);
    this.refs.reportProgress.append(this.refs.reportProgressFill);

    const capCard = h(
      "section",
      { class: "hud-card ret-card", "data-testid": "ret-cap" },
      h("div", { class: "ret-card-head" }, h("span", { class: "ret-card-icon", "aria-hidden": "true" }, iconEl("clock")), h("div", { class: "ret-card-copy" }, this.refs.capTitle, this.refs.capSub)),
      this.refs.capProgress,
    );

    const earningsCard = h(
      "section",
      { class: "hud-card hud-parchment ret-card", "data-testid": "ret-earnings", "aria-labelledby": "hud-ret-earnings-title" },
      h("div", { class: "ret-earnings-head" }, h("h3", { class: "hud-card-title ret-ink", id: "hud-ret-earnings-title" }, "IDLE EARNINGS"), this.refs.rate),
      this.refs.earnings,
    );

    const reportCard = h(
      "section",
      { class: "hud-card ret-card", "data-testid": "ret-report", "aria-labelledby": "hud-ret-report-title" },
      h("h3", { class: "hud-card-title", id: "hud-ret-report-title" }, "AUTO-BATTLE REPORT"),
      this.refs.reportLine1,
      this.refs.reportLine2,
      this.refs.reportLine3,
      this.refs.reportProgress,
    );

    const dailyCard = h(
      "section",
      { class: "hud-card ret-card hud-daily", "data-testid": "ret-daily" },
      h("span", { class: "ret-card-icon ret-gift", "aria-hidden": "true" }, iconEl("gift")),
      h("div", { class: "ret-card-copy" }, this.refs.dailyTitle, this.refs.dailySub),
    );

    this.errorLine = h("p", { class: "hud-sheet-error", role: "status", hidden: true });
    this.closeButton = h(
      "button",
      { type: "button", class: "hud-icon-btn", "data-testid": "ret-close", "aria-label": "Close summary" },
      iconEl("close"),
    );
    this.closeButton.addEventListener("click", () => commands.closeSheet("session-return"));

    this.claimButton = h("button", { type: "button", class: "hud-btn hud-btn-ember", "data-testid": "ret-claim" }, strings.claim);
    this.claimButton.addEventListener("click", () => this.handleClaim());
    this.boostButton = h("button", { type: "button", class: "hud-btn hud-btn-teal", "data-testid": "ret-boost" }, strings.boost);
    this.boostButton.addEventListener("click", () => this.handleBoost());

    const header = h(
      "header",
      { class: "hud-sheet-head" },
      h("div", { class: "hud-sheet-heading" }, this.heading, this.refs.sub),
      this.closeButton,
    );
    const body = h(
      "div",
      { class: "hud-sheet-body", tabindex: "0", role: "region", "aria-label": "Session return summary" },
      capCard,
      earningsCard,
      reportCard,
      dailyCard,
      this.errorLine,
      this.refs.footer,
    );
    const footer = h("footer", { class: "hud-sheet-footer hud-sheet-footer-stack" }, this.claimButton, this.boostButton);
    this.element = h(
      "section",
      {
        class: "hud-sheet hud-sheet-session",
        "data-testid": "sheet-session-return",
        role: "dialog",
        "aria-modal": "true",
        "aria-labelledby": "hud-ret-title",
        "aria-describedby": "hud-ret-sub",
      },
      header,
      body,
      footer,
    );
    this.updatePayload(payload);
    this.updateActions();
  }

  focusInitial(): void {
    tryFocus(this.heading);
  }

  update(snapshot: HudSnapshot): void {
    if (!snapshot.sessionReturn) return;
    const next = snapshot.sessionReturn;
    const sig = `${next.playerName}:${next.awayMs}:${next.floorHeld.current}`;
    if (sig !== this.sessionSig) {
      this.sessionSig = sig;
      this.claimKey = idempotencyKey("claim");
      this.boostKey = idempotencyKey("boost");
      this.pendingClaim = false;
      this.pendingBoost = false;
      this.claimDone = false;
      this.boostDone = false;
      this.claimError = null;
      this.boostError = null;
    }
    this.updatePayload(next);
    this.updateActions();
  }

  private updatePayload(payload: SessionReturnPayload): void {
    this.payload = payload;
    const strings = formatSessionReturn(payload);
    setText(this.heading, strings.title);
    setText(this.refs.sub, strings.sub);
    setText(this.refs.capTitle, strings.capTitle);
    setText(this.refs.capSub, strings.capSub);
    setText(this.refs.rate, strings.rateChip);
    setText(this.refs.reportLine1, strings.reportLine1);
    setText(this.refs.reportLine2, strings.reportLine2);
    setText(this.refs.reportLine3, strings.reportLine3);
    setText(this.refs.dailyTitle, strings.dailyTitle);
    setText(this.refs.dailySub, strings.dailySub);
    setText(this.refs.footer, strings.footer);
    setAttr(this.refs.capProgress, "aria-valuenow", strings.capValueNow);
    setAttr(this.refs.capProgress, "aria-valuetext", strings.capValueText);
    const capRatio = payload.idleCap.capMs > 0 ? (payload.idleCap.capMs - payload.idleCap.remainingMs) / payload.idleCap.capMs : 0;
    setScale(this.refs.capProgressFill, capRatio);
    setAttr(this.refs.reportProgress, "aria-valuenow", strings.reportValueNow);
    setAttr(this.refs.reportProgress, "aria-valuetext", strings.reportValueText);
    const reportRatio = payload.report.wavesTotal > 0 ? payload.report.wavesCleared / payload.report.wavesTotal : 0;
    setScale(this.refs.reportProgressFill, reportRatio);
    this.renderEarnings(payload);
    setText(this.boostButton, strings.boost);
    if (!this.pendingClaim && !this.claimDone && !this.claimError) setText(this.claimButton, strings.claim);
  }

  private renderEarnings(payload: SessionReturnPayload): void {
    const rows = payload.earnings.slice(0, 8);
    const sig = rows.map((row) => `${row.id}:${row.label}:${row.amountLabel}:${row.icon}:${row.kind}`).join("|");
    if (this.refs.earnings.getAttribute("data-sig") === sig) return;
    this.refs.earnings.setAttribute("data-sig", sig);
    clear(this.refs.earnings);
    for (const row of rows) {
      const shape = row.kind === "relic" ? "gem" : row.kind === "item" ? "crystal" : row.icon;
      const kindLabel = row.kind === "relic" ? "Relic" : row.kind === "item" ? "Item" : "Currency";
      this.refs.earnings.append(
        h(
          "li",
          { class: "ret-earning-row", "data-kind": row.kind },
          h("span", { class: "ret-earning-icon", "aria-hidden": "true" }, iconEl(shape)),
          h("span", { class: "ret-earning-label" }, h("span", { class: "sr-only" }, `${kindLabel}: `), row.label),
          h("span", { class: "ret-earning-amount" }, row.amountLabel),
        ),
      );
    }
  }

  private updateActions(): void {
    const canBoost = this.payload.boosts.available > 0 && !this.boostDone;
    setAttr(this.claimButton, "aria-busy", this.pendingClaim ? "true" : "false");
    setAttr(this.claimButton, "aria-disabled", this.pendingClaim || this.claimDone ? "true" : "false");
    this.claimButton.disabled = this.claimDone;
    setText(this.claimButton, this.pendingClaim ? "Claiming…" : this.claimError ? "Retry claim" : this.claimDone ? "Claimed" : "Claim & Continue");

    setAttr(this.boostButton, "aria-busy", this.pendingBoost ? "true" : "false");
    setAttr(this.boostButton, "aria-disabled", !canBoost || this.pendingBoost ? "true" : "false");
    // Native disabled only after the boost lands; before/while pending the button must stay
    // focusable and clickable so a failed boost can be retried.
    this.boostButton.disabled = this.boostDone;
    if (this.pendingBoost) {
      setText(this.boostButton, "Boosting…");
    } else if (this.boostDone) {
      setText(this.boostButton, "Boost active");
    }

    const error = this.claimError ?? this.boostError;
    setHidden(this.errorLine, error === null);
    if (error) setText(this.errorLine, error);
  }

  private handleClaim(): void {
    if (this.pendingClaim || this.claimDone) return;
    this.pendingClaim = true;
    this.claimError = null;
    this.updateActions();
    this.deps.bridge.commands.claimIdle({ idempotencyKey: this.claimKey });
  }

  private handleBoost(): void {
    if (this.pendingBoost || this.boostDone || this.payload.boosts.available <= 0) return;
    this.pendingBoost = true;
    this.boostError = null;
    this.updateActions();
    this.deps.bridge.commands.useBoost({ idempotencyKey: this.boostKey });
  }

  /** Handles save-API result events; returns true when the event belonged to this sheet. */
  handleEvent(event: HudEvent): boolean {
    if (event.type === "session:claim-result") {
      this.pendingClaim = false;
      if (event.ok) {
        this.claimDone = true;
        this.claimError = null;
        this.deps.announce("Idle rewards claimed", "polite");
        this.updateActions();
        this.deps.bridge.commands.closeSheet("session-return");
      } else {
        this.claimError = event.error ? `Claim failed: ${event.error}` : "Claim failed. Retry keeps the same request.";
        this.deps.announce(this.claimError, "polite");
        this.updateActions();
      }
      return true;
    }
    if (event.type === "session:boost-result") {
      this.pendingBoost = false;
      if (event.ok) {
        this.boostDone = true;
        this.boostError = null;
        this.deps.announce("Boost activated", "polite");
      } else {
        this.boostError = event.error ? `Boost failed: ${event.error}` : "Boost failed";
        this.deps.announce(this.boostError, "polite");
      }
      this.updateActions();
      return true;
    }
    return false;
  }

  handleKeydown(event: KeyboardEvent): boolean {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      this.deps.bridge.commands.closeSheet("session-return");
      return true;
    }
    if (event.key === "Tab") {
      trapTabKey(event, this.element);
      return true;
    }
    return false;
  }

  destroy(): void {
    this.element.remove();
  }
}

export function modalFocusables(sheetEl: HTMLElement): HTMLElement[] {
  return focusableIn(sheetEl);
}
