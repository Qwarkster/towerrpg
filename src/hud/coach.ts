import type { HudBridge, OnboardingState } from "../contracts/hud-bridge";
import { clear, focusableIn, h, setAttr, setHidden, setText, trapTabKey, tryFocus } from "./dom";
import { iconEl } from "./icons";
import { isLastOnboardingStep, onboardingAnnouncement, onboardingStepLabel } from "./format";

export interface CoachDeps {
  readonly bridge: HudBridge;
  readonly root: HTMLElement;
  readonly announce: (message: string) => void;
}

interface HighlightRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export class CoachView {
  readonly element: HTMLElement;
  private readonly scrim: HTMLElement;
  private readonly ring: HTMLElement;
  private readonly card: HTMLElement;
  private readonly heading: HTMLElement;
  private readonly stepChip: HTMLElement;
  private readonly skipButton: HTMLButtonElement;
  private readonly body: HTMLElement;
  private readonly dots: HTMLElement;
  private readonly note: HTMLElement;
  private readonly backButton: HTMLButtonElement;
  private readonly nextButton: HTMLButtonElement;
  private state: OnboardingState | null = null;
  private target: HTMLElement | null = null;
  private previouslyTargeted: HTMLElement | null = null;
  private rafId: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private destroyed = false;
  private lastAnnouncedStep = "";

  constructor(private readonly deps: CoachDeps) {
    const commands = deps.bridge.commands;
    this.scrim = h("div", { class: "hud-coach-scrim", "aria-hidden": "true" });
    this.ring = h("div", { class: "hud-coach-highlight", "data-testid": "coach-highlight", "aria-hidden": "true" });
    this.stepChip = h("span", { class: "hud-coach-chip", "data-testid": "coach-step" });
    this.skipButton = h("button", { type: "button", class: "hud-link-btn hud-coach-skip", "data-testid": "coach-skip" }, "Skip tutorial");
    this.skipButton.addEventListener("click", () => commands.coachSkip());
    this.heading = h("h2", { class: "hud-coach-title", id: "hud-coach-title", "data-testid": "coach-title", tabindex: "-1" });
    this.body = h("p", { class: "hud-coach-body", id: "hud-coach-body", "data-testid": "coach-body" });
    this.dots = h("div", { class: "hud-coach-dots", "data-testid": "coach-dots" });
    this.note = h("p", { class: "hud-coach-note", id: "hud-coach-note", "data-testid": "coach-note" });
    this.backButton = h("button", { type: "button", class: "hud-btn hud-btn-parchment", "data-testid": "coach-back" }, "Back");
    this.backButton.addEventListener("click", () => commands.coachBack());
    this.nextButton = h("button", { type: "button", class: "hud-btn hud-btn-ember", "data-testid": "coach-next" }, "Next tip");
    this.nextButton.addEventListener("click", () => commands.coachNext());

    this.card = h(
      "section",
      {
        class: "hud-coach-card",
        "data-testid": "coach-card",
        role: "dialog",
        "aria-modal": "true",
        "aria-labelledby": "hud-coach-title",
        "aria-describedby": "hud-coach-body hud-coach-note",
      },
      h("header", { class: "hud-coach-head" }, this.stepChip, this.skipButton),
      this.heading,
      this.body,
      this.dots,
      this.note,
      h("footer", { class: "hud-coach-actions" }, this.backButton, this.nextButton),
    );
    this.element = h("div", { class: "hud-coach-layer" }, this.scrim, this.ring, this.card);
  }

  open(state: OnboardingState): void {
    this.update(state, true);
    tryFocus(this.heading);
    this.scheduleHighlight();
  }

  update(state: OnboardingState, forceAnnounce = false): void {
    if (this.destroyed) return;
    const previous = this.state;
    this.state = state;
    setText(this.stepChip, onboardingStepLabel(state));
    setText(this.heading, state.step.title);
    setText(this.body, state.step.body);
    setText(this.note, state.step.note);
    setText(this.skipButton, "Skip tutorial");
    setHidden(this.skipButton, !state.step.skippable);
    setText(this.backButton, "Back");
    this.backButton.disabled = state.step.step <= 1;
    this.backButton.setAttribute("aria-disabled", this.backButton.disabled ? "true" : "false");
    setText(this.nextButton, isLastOnboardingStep(state) ? "Done" : "Next tip");
    setAttr(this.card, "data-step", state.step.step);

    clear(this.dots);
    for (let i = 1; i <= state.step.totalSteps; i += 1) {
      const dot = h("span", { class: "hud-coach-dot", "aria-hidden": "true", "data-current": i === state.step.step ? "true" : "false" });
      this.dots.append(dot);
    }
    this.dots.append(h("span", { class: "sr-only" }, `Step ${state.step.step} of ${state.step.totalSteps}`));

    const stepKey = `${state.step.step}:${state.step.totalSteps}:${state.step.targetTestId}`;
    if (forceAnnounce || stepKey !== this.lastAnnouncedStep || !previous || previous.active !== state.active) {
      this.lastAnnouncedStep = stepKey;
      this.deps.announce(onboardingAnnouncement(state));
    }
    this.setTarget(state.step.targetTestId);
    this.scheduleHighlight();
  }

  private setTarget(testId: string): void {
    if (this.previouslyTargeted && this.previouslyTargeted !== this.target) {
      this.previouslyTargeted.removeAttribute("data-coach-target");
    }
    let found: HTMLElement | null = null;
    for (const el of Array.from(this.deps.root.querySelectorAll<HTMLElement>("[data-testid]"))) {
      if (el.getAttribute("data-testid") === testId) {
        found = el;
        break;
      }
    }
    this.target = found;
    if (found) {
      found.setAttribute("data-coach-target", "true");
      this.previouslyTargeted = found;
    } else {
      this.previouslyTargeted = null;
    }
  }

  private measureHighlight(): HighlightRect | null {
    if (!this.target || !this.target.isConnected) return null;
    const rootRect = this.deps.root.getBoundingClientRect();
    const rect = this.target.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0 && rootRect.width === 0 && rootRect.height === 0) return null;
    return {
      left: rect.left - rootRect.left,
      top: rect.top - rootRect.top,
      width: rect.width,
      height: rect.height,
    };
  }

  private applyHighlight(): void {
    if (this.destroyed) return;
    this.rafId = null;
    const rect = this.measureHighlight();
    if (!rect) {
      setHidden(this.ring, true);
      return;
    }
    setHidden(this.ring, false);
    this.ring.style.transform = `translate(${Math.round(rect.left)}px, ${Math.round(rect.top)}px)`;
    this.ring.style.width = `${Math.max(0, Math.round(rect.width))}px`;
    this.ring.style.height = `${Math.max(0, Math.round(rect.height))}px`;

    const dock = this.deps.root.querySelector<HTMLElement>(".hud-dock");
    if (dock) {
      const rootRect = this.deps.root.getBoundingClientRect();
      const dockRect = dock.getBoundingClientRect();
      const dockHeight = Math.max(0, Math.round(rootRect.bottom - dockRect.top));
      this.deps.root.style.setProperty("--hud-dock-h", `${dockHeight}px`);
    }
  }

  scheduleHighlight(): void {
    if (this.destroyed) return;
    if (typeof requestAnimationFrame !== "function") {
      this.applyHighlight();
      return;
    }
    if (this.rafId !== null) return;
    this.rafId = requestAnimationFrame(() => this.applyHighlight());
  }

  attachObservers(): void {
    if (typeof ResizeObserver === "function") {
      this.resizeObserver = new ResizeObserver(() => this.scheduleHighlight());
      this.resizeObserver.observe(this.deps.root);
      const target = this.deps.root.querySelector(".hud-chrome");
      if (target) this.resizeObserver.observe(target);
    }
    if (typeof window !== "undefined") {
      window.addEventListener("resize", this.onResize);
      window.addEventListener("orientationchange", this.onResize);
    }
  }

  private readonly onResize = (): void => {
    this.scheduleHighlight();
  };

  private focusOrder(): HTMLElement[] {
    const order: HTMLElement[] = [];
    if (!this.skipButton.hasAttribute("hidden")) order.push(this.skipButton);
    if (this.target && focusableIn(this.target.parentElement ?? this.target).includes(this.target)) order.push(this.target);
    else if (this.target && this.target.matches('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')) order.push(this.target);
    order.push(this.backButton, this.nextButton);
    return order;
  }

  handleKeydown(event: KeyboardEvent): boolean {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      this.deps.bridge.commands.coachSkip();
      return true;
    }
    if (event.key === "Tab") {
      trapTabKey(event, this.card, this.focusOrder());
      return true;
    }
    return false;
  }

  destroy(): void {
    this.destroyed = true;
    if (this.rafId !== null && typeof cancelAnimationFrame === "function") cancelAnimationFrame(this.rafId);
    this.rafId = null;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (typeof window !== "undefined") {
      window.removeEventListener("resize", this.onResize);
      window.removeEventListener("orientationchange", this.onResize);
    }
    if (this.previouslyTargeted) this.previouslyTargeted.removeAttribute("data-coach-target");
    this.previouslyTargeted = null;
    this.target = null;
    this.element.remove();
  }
}

export function coachIcon(): SVGSVGElement {
  return iconEl("sparkles");
}
