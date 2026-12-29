import { test } from "node:test";
import assert from "node:assert/strict";

import {
  byTestId,
  dispatchKey,
  dispatchPointer,
  mountFixture,
  setupDom,
  createFakeBridge,
  loadFixture,
} from "./helpers/hud-harness.mjs";
import { mountHud } from "../src/hud/index.ts";

const commandsOf = (log, name) => log.filter((entry) => entry.command === name);

test("gear opens settings with focus moved to the heading and chrome inert; Done/Escape restores focus", () => {
  const mounted = mountFixture("idle-combat");
  try {
    const { root, log, bridge } = mounted;
    const gear = byTestId(root, "hud-gear");
    gear.focus();
    gear.click();
    assert.equal(commandsOf(log, "openSettings").length, 1);
    const sheet = byTestId(root, "sheet-settings");
    assert.ok(sheet, "settings sheet opens from the gear");
    assert.equal(document.activeElement.id, "hud-set-title");
    assert.equal(root.querySelector(".hud-chrome").hasAttribute("inert"), true);
    assert.equal(root.querySelector(".hud-chrome").getAttribute("aria-hidden"), "true");

    // Combat keys are suppressed while a dialog is open.
    dispatchKey(window, "keydown", "1");
    assert.equal(commandsOf(log, "skillTap").length, 0);
    dispatchKey(window, "keydown", "Escape");
    assert.equal(commandsOf(log, "closeSheet").at(-1).args[0], "settings");
    assert.equal(byTestId(root, "sheet-settings") ?? null, null);
    assert.equal(root.querySelector(".hud-chrome").hasAttribute("inert"), false);
    assert.equal(document.activeElement, gear);
    void bridge;
  } finally {
    mounted.cleanup();
  }
});

test("settings switches, stepper bounds and value/text update live with snapshot changes", () => {
  const mounted = mountFixture("settings");
  try {
    const { root, log, bridge } = mounted;
    const highContrast = byTestId(root, "set-toggle-high-contrast");
    highContrast.click();
    const update = commandsOf(log, "updateSetting").at(-1);
    assert.deepEqual(update.args, ["highContrast", false]);

    byTestId(root, "set-text-size-minus").click();
    assert.deepEqual(commandsOf(log, "updateSetting").at(-1).args, ["textScale", 115]);
    byTestId(root, "set-text-size-plus").click();
    assert.deepEqual(commandsOf(log, "updateSetting").at(-1).args, ["textScale", 145]);

    const settings = bridge.getSnapshot().settings;
    bridge.patchSnapshot({ settings: { ...settings, textScale: 145, highContrast: false, reduceMotion: false } });
    assert.equal(byTestId(root, "set-text-size-value").textContent, "XL · 145%");
    assert.equal(byTestId(root, "set-text-size-plus").disabled, true, "plus is disabled at 145");
    assert.equal(byTestId(root, "set-text-size-minus").disabled, false);
    assert.equal(byTestId(root, "set-toggle-high-contrast").getAttribute("aria-checked"), "false");
    assert.equal(root.getAttribute("data-text-scale"), "145");
    assert.equal(root.getAttribute("data-reduced-motion"), "false");
    byTestId(root, "set-text-size-plus").click();
    assert.equal(commandsOf(log, "updateSetting").at(-1).args[1], 145, "disabled plus does not emit");

    bridge.patchSnapshot({ settings: { ...bridge.getSnapshot().settings, textScale: 100 } });
    assert.equal(byTestId(root, "set-text-size-minus").disabled, true, "minus is disabled at 100");
    assert.equal(byTestId(root, "set-text-size-plus").disabled, false);
  } finally {
    mounted.cleanup();
  }
});

test("nested pickers trap focus, emit correct settings, restore focus and close on Escape", () => {
  const mounted = mountFixture("settings");
  try {
    const { root, log } = mounted;
    const colorblind = byTestId(root, "set-value-colorblind");
    colorblind.click();
    const picker = byTestId(root, "hud-picker-colorblind");
    assert.ok(picker);
    assert.equal(picker.querySelector('[role="dialog"]').getAttribute("aria-modal"), "true");
    const options = [...picker.querySelectorAll('[role="radio"]')];
    assert.equal(options.length, 4);
    assert.equal(options.find((o) => o.getAttribute("aria-checked") === "true").getAttribute("data-value"), "deuteranopia");
    assert.equal(document.activeElement.getAttribute("data-value"), "deuteranopia");
    picker.querySelector('[data-value="tritanopia"]').click();
    assert.deepEqual(commandsOf(log, "updateSetting").at(-1).args, ["colorblind", "tritanopia"]);
    assert.equal(byTestId(root, "hud-picker-colorblind"), null);
    assert.equal(document.activeElement, colorblind, "focus returns to the invoking value button");

    byTestId(root, "set-value-flash").click();
    const flashPicker = byTestId(root, "hud-picker-flash");
    assert.equal(flashPicker.querySelectorAll('[role="radio"]').length, 3);
    flashPicker.querySelector('[data-value="full"]').click();
    assert.deepEqual(commandsOf(log, "updateSetting").at(-1).args, ["flashIntensity", "full"]);

    const audio = byTestId(root, "set-value-audio");
    audio.click();
    const audioPicker = byTestId(root, "hud-picker-audio");
    const sliders = [...audioPicker.querySelectorAll('input[type="range"]')];
    assert.equal(sliders.length, 3);
    assert.deepEqual(
      sliders.map((slider) => audioPicker.querySelector(`label[for="${slider.id}"]`).textContent),
      ["Master", "Music", "SFX"],
    );
    assert.equal(sliders[0].value, "70");
    sliders[0].value = "40";
    sliders[0].dispatchEvent(new window.Event("input", { bubbles: true }));
    assert.deepEqual(commandsOf(log, "updateSetting").at(-1).args, ["audio", { master: 0.4, music: 0.7, sfx: 0.7 }]);

    dispatchKey(window, "keydown", "Escape");
    assert.equal(byTestId(root, "hud-picker-audio"), null);
    assert.equal(document.activeElement, audio);
    assert.ok(byTestId(root, "sheet-settings"), "first Escape closes only the picker");

    dispatchKey(window, "keydown", "Escape");
    assert.equal(byTestId(root, "sheet-settings") ?? null, null, "second Escape closes the settings sheet");
    assert.equal(commandsOf(log, "closeSheet").at(-1).args[0], "settings");
  } finally {
    mounted.cleanup();
  }
});

test("Reset defaults applies immediately and shows a 5 s Undo toast that restores prior settings", () => {
  const fixture = loadFixture("settings");
  const defaults = { ...fixture.snapshot.settings, textScale: 100, highContrast: false };
  const mounted = mountFixture("settings", { defaults });
  try {
    const { root, log } = mounted;
    byTestId(root, "set-reset").click();
    assert.equal(commandsOf(log, "resetSettings").length, 1);
    assert.equal(byTestId(root, "set-text-size-value").textContent, "Default · 100%");
    assert.equal(byTestId(root, "set-toggle-high-contrast").getAttribute("aria-checked"), "false");
    const toast = byTestId(root, "hud-toast-settings-reset");
    assert.ok(toast, "reset toast appears");
    assert.equal(toast.getAttribute("role"), "status");
    assert.equal(toast.textContent.includes("Defaults restored"), true);
    const undo = toast.querySelector(".hud-toast-action");
    assert.equal(undo.textContent, "Undo");
    undo.click();
    assert.equal(commandsOf(log, "undoResetSettings").length, 1);
    assert.equal(byTestId(root, "hud-toast-settings-reset"), null, "undo dismisses the toast");
    assert.equal(byTestId(root, "set-text-size-value").textContent, "Large · 125%");
    assert.equal(byTestId(root, "set-toggle-high-contrast").getAttribute("aria-checked"), "true");
  } finally {
    mounted.cleanup();
  }
});

test("session return claim is idempotent, shows busy/error/retry with the same key and closes on success", () => {
  const mounted = mountFixture("session-return");
  try {
    const { root, log, bridge } = mounted;
    assert.equal(document.activeElement.id, "hud-ret-title");
    const claim = byTestId(root, "ret-claim");
    claim.click();
    assert.equal(commandsOf(log, "claimIdle").length, 1);
    const firstKey = commandsOf(log, "claimIdle")[0].args[0].idempotencyKey;
    assert.ok(firstKey.length > 0);
    assert.equal(claim.getAttribute("aria-busy"), "true");
    assert.equal(claim.textContent, "Claiming…");
    claim.click();
    assert.equal(commandsOf(log, "claimIdle").length, 1, "double activation is coalesced while pending");

    bridge.emit({ type: "session:claim-result", ok: false, error: "offline" });
    assert.equal(claim.getAttribute("aria-busy"), "false");
    assert.equal(claim.textContent, "Retry claim");
    const error = root.querySelector(".hud-sheet-error");
    assert.equal(error.hasAttribute("hidden"), false);
    assert.match(error.textContent, /Claim failed: offline/);

    claim.click();
    assert.equal(commandsOf(log, "claimIdle").length, 2);
    assert.equal(commandsOf(log, "claimIdle")[1].args[0].idempotencyKey, firstKey, "retry reuses the idempotency key");

    bridge.emit({ type: "session:claim-result", ok: true });
    assert.equal(commandsOf(log, "closeSheet").at(-1).args[0], "session-return");
    assert.equal(byTestId(root, "sheet-session-return") ?? null, null);
  } finally {
    mounted.cleanup();
  }
});

test("session return boost, close button, Escape and non-dismissing backdrop", () => {
  {
    const mounted = mountFixture("session-return");
    try {
      const { root, log, bridge } = mounted;
      const boost = byTestId(root, "ret-boost");
      boost.click();
      assert.equal(commandsOf(log, "useBoost").length, 1);
      const key = commandsOf(log, "useBoost")[0].args[0].idempotencyKey;
      assert.equal(boost.getAttribute("aria-busy"), "true");
      bridge.emit({ type: "session:boost-result", ok: false, error: "busy" });
      assert.equal(boost.getAttribute("aria-busy"), "false");
      assert.match(root.querySelector(".hud-sheet-error").textContent, /Boost failed: busy/);
      boost.click();
      assert.equal(commandsOf(log, "useBoost")[1].args[0].idempotencyKey, key);
      bridge.emit({ type: "session:boost-result", ok: true });
      assert.equal(boost.textContent, "Boost active");
      assert.equal(boost.disabled, true);

      root.querySelector(".hud-sheet-backdrop").click();
      assert.ok(byTestId(root, "sheet-session-return"), "backdrop tap does not dismiss screen 07");
      byTestId(root, "ret-close").click();
      assert.equal(commandsOf(log, "closeSheet").at(-1).args[0], "session-return");
      assert.equal(byTestId(root, "sheet-session-return") ?? null, null);
    } finally {
      mounted.cleanup();
    }
  }
  {
    const mounted = mountFixture("session-return");
    try {
      const { root, log } = mounted;
      dispatchKey(window, "keydown", "Escape");
      assert.equal(commandsOf(log, "closeSheet").at(-1).args[0], "session-return");
      assert.equal(byTestId(root, "sheet-session-return") ?? null, null);
    } finally {
      mounted.cleanup();
    }
  }
});

test("onboarding coach mark emits Back/Next/Skip, traps focus and restores focus to Strike", () => {
  const mounted = mountFixture("onboarding-step2");
  try {
    const { root, log } = mounted;
    assert.equal(document.activeElement.id, "hud-coach-title");
    const skip = byTestId(root, "coach-skip");
    const target = byTestId(root, "hud-skill-lance");
    const back = byTestId(root, "coach-back");
    const next = byTestId(root, "coach-next");
    assert.equal(target.getAttribute("data-coach-target"), "true");

    // Focus order: Skip -> target -> Back -> Next -> wrap to Skip.
    next.focus();
    const tab = dispatchKey(window, "keydown", "Tab");
    assert.equal(tab.defaultPrevented, true);
    assert.equal(document.activeElement, skip);
    const shiftTab = dispatchKey(window, "keydown", "Tab", { shiftKey: true });
    assert.equal(shiftTab.defaultPrevented, true);
    assert.equal(document.activeElement, next);
    target.focus();
    const middle = dispatchKey(window, "keydown", "Tab");
    assert.equal(middle.defaultPrevented, true, "explicit focus order advances from the highlighted target");
    assert.equal(document.activeElement, back);
    const backTab = dispatchKey(window, "keydown", "Tab", { shiftKey: true });
    assert.equal(backTab.defaultPrevented, true);
    assert.equal(document.activeElement, target);

    next.click();
    assert.equal(commandsOf(log, "coachNext").length, 1);
    back.click();
    assert.equal(commandsOf(log, "coachBack").length, 1);
    skip.click();
    assert.equal(commandsOf(log, "coachSkip").length, 1);
    assert.equal(byTestId(root, "coach-card") ?? null, null);
    assert.equal(target.hasAttribute("data-coach-target"), false);
    assert.equal(document.activeElement, byTestId(root, "hud-strike"));
  } finally {
    mounted.cleanup();
  }
  {
    const mounted = mountFixture("onboarding-step2");
    try {
      const { log } = mounted;
      dispatchKey(window, "keydown", "Escape");
      assert.equal(commandsOf(log, "coachSkip").length, 1);
    } finally {
      mounted.cleanup();
    }
  }
});

test("onboarding step updates from events: final step shows Done and end closes the coach", () => {
  const mounted = mountFixture("onboarding-step2");
  try {
    const { root, bridge } = mounted;
    const step3 = {
      active: true,
      step: {
        step: 3,
        totalSteps: 3,
        title: "Finish the floor",
        body: "Defeat the guardian to ascend.",
        note: "Ascend when the portal opens",
        targetTestId: "hud-strike",
        skippable: true,
      },
      paused: true,
    };
    bridge.emit({ type: "onboarding:step", state: step3 });
    assert.equal(byTestId(root, "coach-step").textContent, "STEP 3 OF 3");
    assert.equal(byTestId(root, "coach-title").textContent, "Finish the floor");
    assert.equal(byTestId(root, "coach-next").textContent, "Done");
    assert.equal(byTestId(root, "hud-strike").getAttribute("data-coach-target"), "true");
    bridge.emit({ type: "onboarding:end", reason: "completed" });
    assert.equal(byTestId(root, "coach-card") ?? null, null);
  } finally {
    mounted.cleanup();
  }
});

test("combat keyboard map: 1/4 taps, 2/E Ward hold, 3/Q Lance hold, Space strike, arrows floor, suppresses modifiers", () => {
  const mounted = mountFixture("idle-combat");
  try {
    const { log } = mounted;
    dispatchKey(window, "keydown", "1");
    assert.deepEqual(commandsOf(log, "skillTap").at(-1).args, ["cleave"]);
    dispatchKey(window, "keydown", "4");
    assert.deepEqual(commandsOf(log, "skillTap").at(-1).args, ["inferno"]);

    dispatchKey(window, "keydown", "2");
    dispatchKey(window, "keydown", "2", { repeat: true });
    assert.equal(commandsOf(log, "skillHoldStart").length, 1, "repeat does not double-start a hold");
    dispatchKey(window, "keyup", "2");
    assert.deepEqual(commandsOf(log, "skillHoldEnd").at(-1).args, ["ward"]);
    dispatchKey(window, "keydown", "3");
    dispatchKey(window, "keyup", "3");
    assert.deepEqual(commandsOf(log, "skillHoldEnd").at(-1).args, ["lance"]);
    dispatchKey(window, "keydown", "e");
    assert.deepEqual(commandsOf(log, "skillHoldStart").at(-1).args, ["ward"]);
    dispatchKey(window, "keyup", "e");
    dispatchKey(window, "keydown", "q");
    assert.deepEqual(commandsOf(log, "skillHoldStart").at(-1).args, ["lance"]);
    dispatchKey(window, "keyup", "q");

    const spaceDown = dispatchKey(window, "keydown", " ");
    assert.equal(spaceDown.defaultPrevented, true);
    assert.equal(commandsOf(log, "strikeHoldStart").length, 1);
    dispatchKey(window, "keydown", " ", { repeat: true });
    assert.equal(commandsOf(log, "strikeHoldStart").length, 1);
    dispatchKey(window, "keyup", " ");
    assert.equal(commandsOf(log, "strikeHoldEnd").length, 1);

    dispatchKey(window, "keydown", "ArrowUp");
    assert.equal(commandsOf(log, "ascendFloor").length, 1);
    dispatchKey(window, "keydown", "ArrowDown");
    assert.equal(commandsOf(log, "descendFloor").length, 1);

    const before = log.length;
    dispatchKey(window, "keydown", "1", { ctrlKey: true });
    dispatchKey(window, "keydown", "1", { metaKey: true });
    dispatchKey(window, "keydown", "1", { altKey: true });
    assert.equal(log.length, before, "modifier combos are ignored");
  } finally {
    mounted.cleanup();
  }
});

test("pointer input emits tap, hold/cancel and strike hold commands without stuck state", () => {
  const mounted = mountFixture("idle-combat");
  try {
    const { root, log } = mounted;
    byTestId(root, "hud-skill-cleave").click();
    assert.deepEqual(commandsOf(log, "skillTap").at(-1).args, ["cleave"]);

    const ward = byTestId(root, "hud-skill-ward");
    dispatchPointer(ward, "pointerdown", 11);
    assert.deepEqual(commandsOf(log, "skillHoldStart").at(-1).args, ["ward"]);
    assert.equal(ward.getAttribute("data-held"), "true");
    dispatchPointer(ward, "pointerup", 11);
    assert.deepEqual(commandsOf(log, "skillHoldEnd").at(-1).args, ["ward"]);
    assert.equal(ward.hasAttribute("data-held"), false);

    const lance = byTestId(root, "hud-skill-lance");
    dispatchPointer(lance, "pointerdown", 12);
    dispatchPointer(lance, "pointercancel", 12);
    assert.deepEqual(commandsOf(log, "skillCancel").at(-1).args, ["lance"]);

    const strike = byTestId(root, "hud-strike");
    dispatchPointer(strike, "pointerdown", 13);
    assert.equal(commandsOf(log, "strikeHoldStart").length, 1);
    dispatchPointer(strike, "pointerup", 13);
    assert.equal(commandsOf(log, "strikeHoldEnd").length, 1);

    // Lose focus while holding cancels holds (no stuck state).
    dispatchPointer(lance, "pointerdown", 14);
    window.dispatchEvent(new window.Event("blur"));
    assert.equal(commandsOf(log, "skillCancel").length >= 2, true);
  } finally {
    mounted.cleanup();
  }
});

test("auto-battle toggle emits setAutoBattle, re-renders ON/OFF and announces politely", () => {
  const mounted = mountFixture("idle-combat");
  try {
    const { root, log } = mounted;
    const auto = byTestId(root, "hud-auto-battle");
    auto.click();
    assert.deepEqual(commandsOf(log, "setAutoBattle").at(-1).args, [false]);
    assert.equal(auto.getAttribute("aria-pressed"), "false");
    assert.match(auto.textContent, /AUTO-BATTLE OFF/);
    assert.equal(byTestId(root, "hud-live-polite").textContent, "Auto-battle off");
  } finally {
    mounted.cleanup();
  }
});

test("telegraph, timing window, floater, toast, status and context events drive transient PR layers", () => {
  const mounted = mountFixture("idle-combat");
  try {
    const { root, bridge, handle, log } = mounted;
    const assertive = byTestId(root, "hud-live-assertive");
    const polite = byTestId(root, "hud-live-polite");

    bridge.emit({
      type: "telegraph:start",
      telegraph: { id: "cinder-slam", kind: "block", title: "CINDER SLAM", hint: "Tap WARD to block", durationMs: 1200, remainingMs: 1200 },
    });
    const telegraph = byTestId(root, "hud-telegraph");
    assert.ok(telegraph);
    assert.equal(telegraph.hasAttribute("hidden"), false);
    assert.equal(byTestId(root, "hud-telegraph-countdown").textContent, "1.2s");
    assert.equal(assertive.textContent, "CINDER SLAM. Tap WARD to block. 1.2 seconds.");
    bridge.advance(300);
    handle.advanceClock(300);
    assert.equal(byTestId(root, "hud-telegraph-countdown").textContent, "0.9s");
    bridge.emit({ type: "telegraph:end", telegraphId: "cinder-slam", blocked: true });
    assert.equal(byTestId(root, "hud-telegraph") ?? null, null);
    assert.equal(polite.textContent, "Telegraph blocked");

    const closeAtMs = bridge.now() + 1200;
    bridge.emit({ type: "strike:timing-window", windowMs: 1200, closeAtMs });
    const ring = byTestId(root, "hud-timing-ring");
    assert.ok(ring);
    assert.equal(ring.hasAttribute("hidden"), false);
    bridge.advance(600);
    handle.advanceClock(600);
    const progress = Number(byTestId(root, "hud-timing-ring").getAttribute("data-progress"));
    assert.ok(progress > 0.2 && progress < 0.8, `ring should animate with the fake clock, got ${progress}`);
    bridge.emit({ type: "strike:timing-result", result: "perfect" });
    assert.equal(byTestId(root, "hud-timing-ring").hasAttribute("hidden"), true);

    bridge.emit({ type: "floater", floater: { id: "f-live", kind: "crit", text: "999", sub: "CRIT!", x: 540, y: 960 } });
    const live = root.querySelector(".hud-floater.is-live");
    assert.ok(live);
    assert.match(live.textContent, /999/);
    assert.match(live.textContent, /CRIT!/);
    bridge.advance(700);
    handle.advanceClock(700);
    assert.equal(root.querySelector(".hud-floater.is-live:not([hidden])") ?? null, null, "live floaters expire on the game clock");

    bridge.emit({ type: "toast", id: "saved", tone: "success", message: "Progress saved" });
    const toast = byTestId(root, "hud-toast-saved");
    assert.ok(toast);
    assert.equal(toast.getAttribute("role"), "status");
    assert.match(toast.textContent, /Progress saved/);

    bridge.emit({ type: "scene:context", context: "lost" });
    const status = byTestId(root, "hud-status-overlay");
    assert.equal(status.hasAttribute("hidden"), false);
    assert.equal(status.textContent, "Reconnecting to the 3D scene…");
    byTestId(root, "hud-skill-cleave").click();
    assert.equal(commandsOf(log, "skillTap").length, 1, "controls stay usable while the scene reconnects");
    bridge.emit({ type: "scene:context", context: "ok" });
    assert.equal(status.hasAttribute("hidden"), true);
  } finally {
    mounted.cleanup();
  }
});

test("scene paused banner only shows in combat, not behind a sheet", () => {
  const mounted = mountFixture("idle-combat");
  try {
    const { root, bridge } = mounted;
    const status = byTestId(root, "hud-status-overlay");
    assert.equal(status.hasAttribute("hidden"), true);
    bridge.patchSnapshot({ scene: { ...bridge.getSnapshot().scene, paused: true } });
    assert.equal(status.hasAttribute("hidden"), false);
    assert.equal(status.textContent, "Paused");
    bridge.patchSnapshot({ mode: "settings", scene: { ...bridge.getSnapshot().scene, paused: true } });
    assert.equal(status.hasAttribute("hidden"), true, "open dialog already communicates pause");
  } finally {
    mounted.cleanup();
  }
});

test("hostile snapshot strings render literally everywhere (no HTML injection)", () => {
  const fixture = loadFixture("idle-combat");
  const mounted = mountFixture("idle-combat");
  try {
    const { root, bridge } = mounted;
    const hostile = structuredClone(fixture.snapshot);
    hostile.revision = 9;
    hostile.combat.enemy.name = `<script>window.__pwned=1</script> & "quotes"`;
    hostile.combat.enemy.levelLabel = `<img src=x onerror="window.__pwned=2">`;
    hostile.combat.player.name = `<b>Kael</b>`;
    hostile.combat.floor.tier = `<i>Tier</i> & <u>more</u>`;
    hostile.combat.skills[0].name = `<svg onload=1>`;
    bridge.setSnapshot(hostile);
    assert.equal(root.querySelectorAll("script, img, b, i, u").length, 0);
    assert.equal(byTestId(root, "hud-enemy-name").textContent, `<script>window.__pwned=1</script> & "quotes"`);
    assert.equal(byTestId(root, "hud-enemy-level").textContent, `<img src=x onerror="window.__pwned=2">`);
    assert.match(byTestId(root, "hud-player-name").textContent, /<B>KAEL<\/B>/i);
    assert.ok(byTestId(root, "hud-floor-sub").textContent.includes("<i>Tier</i> & <u>more</u>"));
    assert.equal(byTestId(root, "hud-skill-cleave").textContent.includes("<svg onload=1>"), true);
    assert.equal(window.__pwned, undefined);
  } finally {
    mounted.cleanup();
  }

  const session = loadFixture("session-return");
  const sessionMounted = mountFixture("session-return");
  try {
    const { root, bridge } = sessionMounted;
    const hostile = structuredClone(session.snapshot);
    hostile.revision = 4;
    hostile.sessionReturn.playerName = `<script>alert("x")</script>`;
    hostile.sessionReturn.earnings[0].label = `<img src=x onerror=1>`;
    hostile.sessionReturn.footerNote = `<style>body{display:none}</style> & more`;
    bridge.setSnapshot(hostile);
    assert.equal(root.querySelectorAll("script, img, style").length, 0);
    assert.ok(byTestId(root, "sheet-session-return").textContent.includes(`<script>alert("x")</script>`));
    assert.ok(byTestId(root, "ret-earnings").textContent.includes("<img src=x onerror=1>"));
    assert.equal(byTestId(root, "ret-footer-note").textContent, `<style>body{display:none}</style> & more`);
  } finally {
    sessionMounted.cleanup();
  }
});

test("reduced motion hides floaters; colour-blind mode adds hatch valuetext, alert glyph and cues", () => {
  const mounted = mountFixture("variant-colorblind");
  try {
    const { root } = mounted;
    assert.equal(byTestId(root, "hud-enemy-hp").getAttribute("aria-valuetext"), "Cinder Wraith, 42 percent health, hatched bar, enemy");
    assert.equal(byTestId(root, "hud-enemy-alert").hasAttribute("hidden"), false);
    assert.equal(byTestId(root, "hud-enemy-cue").hasAttribute("hidden"), false);
    assert.equal(byTestId(root, "hud-player-cue").hasAttribute("hidden"), false);
    assert.match(byTestId(root, "hud-player-hp").getAttribute("aria-valuetext"), /shield 144/);
  } finally {
    mounted.cleanup();
  }
  {
    const mounted = mountFixture("variant-reduced-motion");
    try {
      const { root } = mounted;
      assert.equal(root.getAttribute("data-reduced-motion"), "true");
      assert.equal(byTestId(root, "hud-enemy-alert") ?? null, null);
    } finally {
      mounted.cleanup();
    }
  }
  {
    const mounted = mountFixture("idle-combat");
    try {
      const { root, bridge } = mounted;
      assert.ok(root.querySelectorAll(".hud-floater:not([hidden])").length > 0);
      bridge.patchSnapshot({ settings: { ...bridge.getSnapshot().settings, reduceMotion: true } });
      assert.equal(root.querySelectorAll(".hud-floater:not([hidden])").length, 0);
    } finally {
      mounted.cleanup();
    }
  }
});

test("destroy removes all HUD DOM, listeners and timers", () => {
  const mounted = mountFixture("idle-combat");
  const { root, handle, log } = mounted;
  handle.destroy();
  assert.equal(root.childNodes.length, 0);
  const before = log.length;
  dispatchKey(window, "keydown", "1");
  assert.equal(log.length, before, "keyboard listeners are removed on destroy");
  mounted.bridge.patchSnapshot({ mode: "combat" });
  assert.equal(root.childNodes.length, 0, "late snapshots do not re-render a destroyed HUD");
  mounted.cleanup();
});

test("mountHud degrades to a no-op handle outside a browser DOM", () => {
  const handle = mountHud({ id: "hud-root" }, { now: () => 0 });
  assert.equal(typeof handle.destroy, "function");
  handle.destroy();
});
