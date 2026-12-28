import { test } from "node:test";
import assert from "node:assert/strict";

import {
  allByTestId,
  byTestId,
  loadFixture,
  loadManifest,
  mountFixture,
  nodeCount,
} from "./helpers/hud-harness.mjs";

const manifest = loadManifest();
const fixtureIds = manifest.fixtures.map((entry) => entry.id);

test("manifest lists the eight deterministic HUD fixtures", () => {
  assert.equal(manifest.fixtures.length, 8);
  assert.deepEqual(fixtureIds, [
    "idle-combat",
    "active-combat",
    "session-return",
    "settings",
    "onboarding-step2",
    "variant-large-text",
    "variant-colorblind",
    "variant-reduced-motion",
  ]);
});

for (const id of fixtureIds) {
  test(`fixture ${id}: required test ids render once and root mirrors mode/settings`, () => {
    const mounted = mountFixture(id);
    try {
      const { fixture, root } = mounted;
      const expected = fixture.expected;
      const snapshot = fixture.snapshot;
      const ids = allByTestId(root);

      for (const testId of [...new Set(expected.requiredTestIds)]) {
        const found = ids.get(testId);
        assert.ok(found && found.length === 1, `fixture ${id}: expected exactly one [data-testid="${testId}"], found ${found?.length ?? 0}`);
      }

      assert.equal(root.getAttribute("data-mode"), snapshot.mode);
      assert.equal(root.getAttribute("data-text-scale"), String(snapshot.settings.textScale));
      assert.equal(root.getAttribute("data-reduced-motion"), snapshot.settings.reduceMotion ? "true" : "false");
      assert.equal(root.getAttribute("data-colorblind"), snapshot.settings.colorblind);
      assert.equal(root.getAttribute("data-enemy-hp-patterns"), snapshot.settings.enemyHpPatterns ? "true" : "false");
      assert.equal(root.getAttribute("data-high-contrast"), snapshot.settings.highContrast ? "true" : "false");
      assert.equal(root.getAttribute("data-context"), snapshot.scene.context);
      assert.equal(root.getAttribute("data-paused"), snapshot.scene.paused ? "true" : "false");
      if (expected.intensity) assert.equal(root.getAttribute("data-intensity"), expected.intensity);

      // The shell canvas remains aria-hidden and the HUD never reads/writes it.
      const canvas = document.getElementById("scene");
      assert.equal(canvas.getAttribute("aria-hidden"), "true");
      assert.equal(canvas.childNodes.length, 0);
      assert.equal(root.parentElement.id, "app");
      assert.equal(root.id, "hud-root");
    } finally {
      mounted.cleanup();
    }
  });

  test(`fixture ${id}: expected formatted strings are present and accessible structure holds`, () => {
    const mounted = mountFixture(id);
    try {
      const { fixture, root } = mounted;
      const allText = root.textContent ?? "";
      const formatted = fixture.expected.formatted ?? {};
      const flatStrings = [];
      const collect = (value, key = "") => {
        if (key === "settings") return;
        if (typeof value === "string") flatStrings.push(value);
        else if (Array.isArray(value)) value.forEach((entry) => collect(entry));
        else if (value && typeof value === "object") {
          for (const [childKey, child] of Object.entries(value)) collect(child, childKey);
        }
      };
      collect(formatted);
      for (const expected of flatStrings) {
        assert.ok(allText.includes(expected), `fixture ${id}: missing formatted string ${JSON.stringify(expected)}`);
      }

      // Every interactive button has an accessible name.
      for (const button of root.querySelectorAll("button")) {
        const labelledby = button.getAttribute("aria-labelledby");
        const labelText = labelledby
          ? labelledby
              .split(/\s+/)
              .map((ref) => root.querySelector(`#${ref}`)?.textContent ?? "")
              .join(" ")
          : "";
        const explicitLabel = button.getAttribute("aria-label") ?? labelText;
        const name = (explicitLabel || button.textContent || "").trim();
        assert.ok(name.length > 0, `fixture ${id}: button without accessible name: ${button.outerHTML.slice(0, 120)}`);
      }

      // Dialogs are modal, labelled and described where present.
      for (const dialog of root.querySelectorAll('[role="dialog"]')) {
        assert.equal(dialog.getAttribute("aria-modal"), "true");
        const labelledby = dialog.getAttribute("aria-labelledby");
        assert.ok(labelledby, "dialog must have aria-labelledby");
        for (const ref of labelledby.split(/\s+/)) {
          const target = root.querySelector(`#${ref}`);
          assert.ok(target && (target.textContent ?? "").trim().length > 0, `dialog label ${ref} missing`);
        }
      }

      // Progress bars expose value and text.
      for (const bar of root.querySelectorAll('[role="progressbar"]')) {
        assert.ok(bar.hasAttribute("aria-valuenow"), "progressbar needs aria-valuenow");
        assert.ok((bar.getAttribute("aria-valuetext") ?? "").length > 0, "progressbar needs aria-valuetext");
      }

      // Switches expose aria-checked and a label.
      for (const sw of root.querySelectorAll('[role="switch"]')) {
        assert.ok(["true", "false"].includes(sw.getAttribute("aria-checked")), "switch needs aria-checked");
        assert.ok(sw.getAttribute("aria-labelledby"), "switch needs a label reference");
      }

      // Live regions exist for every screen.
      assert.ok(byTestId(root, "hud-live-polite"));
      assert.ok(byTestId(root, "hud-live-assertive"));
      assert.ok(byTestId(root, "hud-toast-root"));
    } finally {
      mounted.cleanup();
    }
  });
}

test("combat fixtures satisfy DOM node budgets", () => {
  for (const [id, max] of [
    ["idle-combat", 250],
    ["active-combat", 350],
    ["variant-large-text", 350],
    ["variant-colorblind", 350],
    ["variant-reduced-motion", 350],
  ]) {
    const mounted = mountFixture(id);
    try {
      assert.ok(nodeCount(mounted.root) <= max, `${id} DOM nodes ${nodeCount(mounted.root)} exceed ${max}`);
    } finally {
      mounted.cleanup();
    }
  }
  for (const [id, max] of [
    ["session-return", 250],
    ["settings", 250],
    ["onboarding-step2", 250],
  ]) {
    const mounted = mountFixture(id);
    try {
      assert.ok(nodeCount(mounted.root) <= max, `${id} sheet DOM nodes ${nodeCount(mounted.root)} exceed ${max}`);
    } finally {
      mounted.cleanup();
    }
  }
});

test("idle-combat exposes floor, resources, enemy, auto-battle, player and skills semantics", () => {
  const mounted = mountFixture("idle-combat");
  try {
    const { root } = mounted;
    const floor = byTestId(root, "hud-floor");
    assert.match(floor.getAttribute("aria-label"), /FLOOR 12 \/ 30/);
    const floorProgress = byTestId(root, "hud-floor-progress");
    assert.equal(floorProgress.getAttribute("role"), "progressbar");
    assert.equal(floorProgress.getAttribute("aria-valuenow"), "68");
    assert.equal(floorProgress.getAttribute("aria-valuetext"), "68 percent to Floor 13");
    const direction = byTestId(root, "hud-floor-direction");
    assert.equal(direction.textContent.trim(), "ASCENT");
    assert.ok(direction.querySelector("svg"), "direction has an arrow icon, not colour alone");

    assert.equal(byTestId(root, "hud-resource-gold").getAttribute("aria-label"), "Gold: 12,480, plus 412 per minute");
    assert.equal(byTestId(root, "hud-resource-embers").getAttribute("aria-label"), "Ember Shards: 36");
    assert.equal(byTestId(root, "hud-resource-gems").getAttribute("aria-label"), "Gems: 85");
    assert.equal(byTestId(root, "hud-gear").getAttribute("aria-label"), "Settings and accessibility");

    const enemyHp = byTestId(root, "hud-enemy-hp");
    assert.equal(enemyHp.getAttribute("aria-valuenow"), "420");
    assert.equal(enemyHp.getAttribute("aria-valuemax"), "1000");
    assert.equal(enemyHp.getAttribute("aria-valuetext"), "Cinder Wraith, 42 percent health");
    assert.equal(byTestId(root, "hud-enemy-pct").textContent, "42%");

    const auto = byTestId(root, "hud-auto-battle");
    assert.equal(auto.getAttribute("aria-pressed"), "true");
    assert.equal(auto.textContent.trim(), "AUTO-BATTLE ON");
    assert.equal(byTestId(root, "hud-auto-yield").textContent, "Idle yield: 412 gold/min");

    const player = byTestId(root, "hud-player");
    assert.match(player.getAttribute("aria-label"), /Kael, Ember Warden, level 14, 1,840 of 2,400 health, shield 144/);
    assert.equal(byTestId(root, "hud-player-hp").getAttribute("aria-valuenow"), "1840");
    assert.equal(byTestId(root, "hud-player-hp").getAttribute("aria-valuetext"), "Kael, 1,840 of 2,400 health, shield 144");
    assert.match(byTestId(root, "hud-player-hp-text").textContent, /1,840 \/ 2,400/);
    assert.match(root.textContent, /Shield 144/);

    assert.equal(byTestId(root, "hud-skill-cleave").getAttribute("aria-label"), "CLEAVE, key 1, ready");
    assert.equal(byTestId(root, "hud-skill-ward").getAttribute("aria-label"), "WARD, key 2, ready");
    assert.equal(byTestId(root, "hud-skill-lance").getAttribute("aria-label"), "LANCE, key 3, ready");
    assert.equal(byTestId(root, "hud-skill-inferno").getAttribute("aria-label"), "INFERNO ultimate, 80% charged, key ULT");
    assert.match(byTestId(root, "hud-skill-inferno").textContent, /80%/);

    assert.equal(byTestId(root, "hud-strike").getAttribute("aria-label"), "Strike, key Space");
    assert.equal(byTestId(root, "hud-strike").getAttribute("data-state"), "ready");

    const floaters = byTestId(root, "hud-float-layer");
    assert.equal(floaters.getAttribute("aria-hidden"), "true");
    assert.ok(floaters.querySelectorAll(".hud-floater").length <= 6);
    assert.match(floaters.textContent, /412/);
  } finally {
    mounted.cleanup();
  }
});

test("active-combat exposes guardian, telegraph, prompt, timing ring, combo/DPS and skill states", () => {
  const mounted = mountFixture("active-combat");
  try {
    const { root } = mounted;
    assert.equal(byTestId(root, "hud-enemy-level").textContent, "GUARDIAN");
    assert.equal(byTestId(root, "hud-enemy-pct").textContent, "28%");
    assert.equal(byTestId(root, "hud-enemy-hp").getAttribute("aria-valuetext"), "Vault Sentinel, 28 percent health");

    const telegraph = byTestId(root, "hud-telegraph");
    assert.equal(telegraph.getAttribute("role"), "alert");
    assert.equal(byTestId(root, "hud-telegraph-title").textContent, "CINDER SLAM");
    assert.equal(byTestId(root, "hud-telegraph-hint").textContent, "Tap WARD to block · 1.2s");
    assert.equal(byTestId(root, "hud-telegraph-countdown").textContent, "1.2s");

    const prompt = byTestId(root, "hud-prompt");
    assert.equal(prompt.getAttribute("role"), "status");
    assert.equal(prompt.textContent.trim(), "Tap when the ring closes · PERFECT CAST +35%");

    const ring = byTestId(root, "hud-timing-ring");
    assert.equal(ring.getAttribute("aria-hidden"), "true");
    assert.equal(ring.hasAttribute("hidden"), false);
    assert.match(ring.getAttribute("data-progress"), /^0\.350$/);
    assert.equal(ring.querySelectorAll("circle").length, 1);

    assert.equal(byTestId(root, "hud-combo").textContent, "COMBO ×7");
    assert.equal(byTestId(root, "hud-dps").textContent, "DPS 3,860");

    const ward = byTestId(root, "hud-skill-ward");
    assert.equal(ward.getAttribute("data-state"), "active");
    assert.equal(ward.getAttribute("aria-label"), "WARD, key 2, active");
    const lance = byTestId(root, "hud-skill-lance");
    assert.equal(lance.getAttribute("data-state"), "cooldown");
    assert.match(lance.textContent, /0\.8s/);
    assert.equal(lance.getAttribute("aria-label"), "LANCE, key 3, cooldown 0.8s");
    assert.ok(lance.querySelector(".hud-skill-veil"), "cooldown veil is rendered");
    const inferno = byTestId(root, "hud-skill-inferno");
    assert.equal(inferno.getAttribute("data-state"), "charging");
    assert.match(inferno.textContent, /86%/);
    assert.ok(inferno.querySelector(".hud-skill-charge"), "charge bar is rendered");
  } finally {
    mounted.cleanup();
  }
});

test("session-return sheet exposes cap, earnings, report, daily bonus, actions and footer", () => {
  const mounted = mountFixture("session-return");
  try {
    const { root } = mounted;
    const sheet = byTestId(root, "sheet-session-return");
    assert.equal(sheet.getAttribute("role"), "dialog");
    assert.equal(sheet.getAttribute("aria-modal"), "true");
    assert.equal(byTestId(root, "ret-close").getAttribute("aria-label"), "Close summary");
    const cap = byTestId(root, "ret-cap-progress");
    assert.equal(cap.getAttribute("role"), "progressbar");
    assert.equal(cap.getAttribute("aria-valuenow"), "96.25");
    assert.equal(cap.getAttribute("aria-valuetext"), "18 minutes until idle cap full");
    const report = byTestId(root, "ret-report");
    const reportBar = report.querySelector('[role="progressbar"]');
    assert.equal(reportBar.getAttribute("aria-valuenow"), "40");
    assert.equal(reportBar.getAttribute("aria-valuetext"), "2 of 5 waves cleared");
    const earnings = byTestId(root, "ret-earnings");
    assert.equal(earnings.querySelectorAll("li").length, 5);
    for (const label of ["Gold", "Ember Shards", "Soul Embers", "Ember-forged Plate", "Cinder Dust"]) {
      assert.ok(earnings.textContent.includes(label), `earnings row ${label}`);
    }
    assert.equal(byTestId(root, "ret-rate").textContent, "412 gold / min");
    assert.equal(byTestId(root, "ret-footer-note").textContent, "Offline idle starts after 2 min · saves every 15s · install PWA for push reminders");
    assert.equal(byTestId(root, "ret-claim").textContent, "Claim & Continue");
    assert.equal(byTestId(root, "ret-boost").textContent, "Boost rewards ×2 · 1 free");
    assert.equal(byTestId(root, "hud-enemy") ?? null, null, "session return with no combat hides combat chrome");
  } finally {
    mounted.cleanup();
  }
});

test("settings sheet exposes all 10 controls with fixture values and bounds", () => {
  const mounted = mountFixture("settings");
  try {
    const { root } = mounted;
    assert.equal(byTestId(root, "sheet-settings").getAttribute("role"), "dialog");
    assert.equal(root.querySelector("#hud-set-title").textContent, "Accessibility");
    assert.equal(byTestId(root, "set-group-display").querySelector("h3").textContent, "DISPLAY");
    assert.equal(byTestId(root, "set-group-vision").querySelector("h3").textContent, "VISION & COLOR");
    assert.equal(byTestId(root, "set-group-controls").querySelector("h3").textContent, "CONTROLS & AUDIO");
    assert.equal(byTestId(root, "set-text-size-value").textContent, "Large · 125%");
    assert.equal(byTestId(root, "set-text-size-minus").disabled, false);
    assert.equal(byTestId(root, "set-text-size-plus").disabled, false);
    const expectedSwitches = {
      "set-toggle-high-contrast": "true",
      "set-toggle-reduce-motion": "true",
      "set-toggle-haptics": "true",
      "set-toggle-enemy-hp-patterns": "true",
      "set-toggle-one-thumb": "true",
      "set-toggle-auto-battle-default": "true",
    };
    for (const [testId, checked] of Object.entries(expectedSwitches)) {
      const sw = byTestId(root, testId);
      assert.equal(sw.getAttribute("role"), "switch");
      assert.equal(sw.getAttribute("aria-checked"), checked);
      assert.ok(sw.getAttribute("aria-labelledby").startsWith("hud-set-"));
    }
    assert.equal(byTestId(root, "set-value-colorblind").textContent.trim(), "Deuteranopia");
    assert.equal(byTestId(root, "set-value-colorblind").getAttribute("aria-label"), "Colorblind mode: Deuteranopia");
    assert.equal(byTestId(root, "set-value-flash").textContent.trim(), "Low · 20%");
    assert.equal(byTestId(root, "set-value-audio").textContent.trim(), "70%");
    assert.equal(byTestId(root, "set-reset").textContent, "Reset defaults");
    assert.equal(byTestId(root, "set-done").textContent, "Done");
    assert.equal(root.querySelectorAll(".hud-row [role='switch']").length, 6);
    assert.equal(root.querySelectorAll('input[type="range"]').length, 0, "audio mixer is a nested picker");
  } finally {
    mounted.cleanup();
  }
});

test("onboarding-step2 renders the coach card, dots, highlight target and format copy", () => {
  const mounted = mountFixture("onboarding-step2");
  try {
    const { root } = mounted;
    const card = byTestId(root, "coach-card");
    assert.equal(card.getAttribute("role"), "dialog");
    assert.equal(card.getAttribute("aria-modal"), "true");
    assert.equal(byTestId(root, "coach-step").textContent, "STEP 2 OF 3");
    assert.equal(byTestId(root, "coach-title").textContent, "Hold to aim, release to cast");
    assert.match(byTestId(root, "coach-body").textContent, /Press and hold EMBER LANCE/);
    assert.equal(byTestId(root, "coach-note").textContent, "One-thumb reach: all skills sit in the lower 40% of the screen");
    assert.equal(byTestId(root, "coach-skip").textContent, "Skip tutorial");
    assert.equal(byTestId(root, "coach-back").textContent, "Back");
    assert.equal(byTestId(root, "coach-back").disabled, false, "Back stays enabled after step 1");
    assert.equal(byTestId(root, "coach-next").textContent, "Next tip");
    const dots = byTestId(root, "coach-dots");
    assert.equal(dots.querySelectorAll(".hud-coach-dot").length, 3);
    assert.match(dots.textContent, /Step 2 of 3/);
    assert.equal(byTestId(root, "hud-skill-lance").getAttribute("data-coach-target"), "true");
    assert.ok(byTestId(root, "coach-highlight"));
    assert.equal(byTestId(root, "hud-auto-battle").getAttribute("aria-pressed"), "false");
    assert.equal(root.getAttribute("data-paused"), "true");
  } finally {
    mounted.cleanup();
  }
});
