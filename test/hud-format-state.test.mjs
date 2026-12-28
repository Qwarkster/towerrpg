import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  formatAutoLabel,
  formatAutoSub,
  formatCharge,
  formatCooldown,
  formatCombo,
  formatDirection,
  formatDuration,
  formatEnemyTag,
  formatFloorSub,
  formatFloorTitle,
  formatGoldSub,
  formatGoldValue,
  formatHp,
  formatInt,
  formatPlayerName,
  formatSessionReturn,
  formatTextScale,
  formatAudioPercent,
  enemyPercent,
  enemyValueText,
  floorProgressValueText,
  onboardingAnnouncement,
  onboardingStepLabel,
  playerGroupLabel,
  playerValueText,
  skillAccessibleName,
  stepTextScale,
  formatPercent,
  isLastOnboardingStep,
} from "../src/hud/format.ts";
import { createLiveAnnouncer, createToastController, designAnchorPercent } from "../src/hud/state.ts";

const fixtureDir = new URL("./fixtures/hud/", import.meta.url);
const fixture = (id) => JSON.parse(readFileSync(new URL(`${id}.json`, fixtureDir), "utf8"));

test("format helpers reproduce every fixture expected.formatted string", () => {
  const idle = fixture("idle-combat");
  const c = idle.snapshot.combat;
  const f = idle.expected.formatted;
  assert.equal(formatFloorTitle(c.floor), f.floorTitle);
  assert.equal(formatFloorSub(c.floor), f.floorSub);
  assert.equal(formatDirection(c.floor.direction), f.direction);
  assert.equal(formatGoldSub(c.resources.goldPerMin), f.goldSub);
  assert.equal(formatEnemyTag(c.enemy), f.enemyTag);
  assert.equal(enemyPercent(c.enemy), f.enemyPercent);
  assert.equal(formatAutoLabel(c.autoBattle), f.autoLabel);
  assert.equal(formatAutoSub(c.resources.goldPerMin), f.autoSub);
  assert.equal(formatPlayerName(c.player), f.playerName);
  assert.equal(formatHp(c.player.hp, c.player.hpMax), f.playerHp);
  assert.equal(formatCharge(c.skills.find((s) => s.id === "inferno").charge), f.infernoCharge);
  assert.equal(formatGoldValue(c.resources.gold), "12,480");
  assert.equal(formatInt(3860), "3,860");
  assert.equal(formatPercent(0.42), "42%");
  assert.equal(floorProgressValueText(c.floor), "68 percent to Floor 13");

  const active = fixture("active-combat");
  const a = active.snapshot.combat;
  const af = active.expected.formatted;
  assert.equal(formatFloorTitle(a.floor), af.floorTitle);
  assert.equal(formatFloorSub(a.floor), af.floorSub);
  assert.equal(a.enemy.levelLabel, af.enemyLevel);
  assert.equal(enemyPercent(a.enemy), af.enemyPercent);
  assert.equal(formatEnemyTag(a.enemy), af.enemyTag);
  assert.equal(a.telegraph.title, af.telegraphTitle);
  assert.equal(a.telegraph.hint, af.telegraphHint);
  assert.equal(a.prompt.text, af.prompt);
  const combo = formatCombo(a.combo);
  assert.equal(combo.combo, af.combo);
  assert.equal(combo.dps, af.dps);
  const lance = a.skills.find((s) => s.id === "lance");
  assert.equal(formatCooldown(lance.cooldownMs), af.lanceCooldown);
  assert.equal(formatCharge(a.skills.find((s) => s.id === "inferno").charge), af.infernoCharge);
  assert.equal(formatPlayerName(a.player), af.playerName);
  assert.equal(formatHp(a.player.hp, a.player.hpMax), af.playerHp);

  const session = fixture("session-return");
  const sf = session.expected.formatted;
  const strings = formatSessionReturn(session.snapshot.sessionReturn);
  assert.equal(strings.title, sf.title);
  assert.equal(strings.sub, sf.sub);
  assert.equal(strings.capTitle, sf.capTitle);
  assert.equal(strings.capSub, sf.capSub);
  assert.equal(strings.rateChip, sf.rateChip);
  assert.equal(strings.reportLine1, sf.reportLine1);
  assert.equal(strings.reportLine2, sf.reportLine2);
  assert.equal(strings.reportLine3, sf.reportLine3);
  assert.equal(strings.dailyTitle, sf.dailyTitle);
  assert.equal(strings.dailySub, sf.dailySub);
  assert.equal(strings.claim, sf.claim);
  assert.equal(strings.boost, sf.boost);
  assert.equal(strings.footer, sf.footer);
  assert.equal(strings.capValueNow, 96.25);
  assert.equal(strings.capValueText, "18 minutes until idle cap full");
  assert.equal(strings.reportValueNow, 40);
  assert.equal(strings.reportValueText, "2 of 5 waves cleared");

  const settings = fixture("settings");
  const setf = settings.expected.formatted;
  assert.equal(formatTextScale(settings.snapshot.settings.textScale), setf.textSize);
  assert.equal(formatTextScale(100), "Default · 100%");
  assert.equal(formatTextScale(115), "Medium · 115%");
  assert.equal(formatTextScale(145), "XL · 145%");
  assert.equal(formatAudioPercent(settings.snapshot.settings.audio), setf.values.audio);

  const onboarding = fixture("onboarding-step2");
  assert.equal(onboardingStepLabel(onboarding.snapshot.onboarding), onboarding.expected.formatted.stepLabel);
  assert.equal(onboarding.snapshot.onboarding.step.title, onboarding.expected.formatted.title);
  assert.equal(onboarding.snapshot.onboarding.step.body, onboarding.expected.formatted.body);
  assert.equal(onboarding.snapshot.onboarding.step.note, onboarding.expected.formatted.note);
  assert.equal(isLastOnboardingStep(onboarding.snapshot.onboarding), false);
  assert.match(onboardingAnnouncement(onboarding.snapshot.onboarding), /^Step 2 of 3\. Hold to aim, release to cast\./);
});

test("duration, cooldown and step helpers format deterministically", () => {
  assert.equal(formatDuration(28_800_000), "8h");
  assert.equal(formatDuration(27_720_000), "7h 42m");
  assert.equal(formatDuration(1_080_000), "18m");
  assert.equal(formatDuration(15_120_000), "4h 12m");
  assert.equal(formatDuration(1_800_000), "30m");
  assert.equal(formatDuration(1200), "1.2s");
  assert.equal(formatDuration(2000), "2s");
  assert.equal(formatCooldown(800), "0.8s");
  assert.equal(formatCooldown(undefined), "0.0s");
  assert.equal(formatCharge(0.86), "86%");
  assert.equal(formatCharge(undefined), "0%");
  assert.equal(stepTextScale(100, -1), 100);
  assert.equal(stepTextScale(100, 1), 115);
  assert.equal(stepTextScale(145, 1), 145);
  assert.equal(stepTextScale(125, -1), 115);
  assert.ok(Math.abs(designAnchorPercent(540, 960).left - 50) < 1e-9);
  assert.ok(Math.abs(designAnchorPercent(540, 960).top - 50) < 1e-9);
  assert.deepEqual(designAnchorPercent(-10, 4000), { left: 0, top: 100 });
});

test("accessible names describe skill state, cooldown, charge and shield without colour alone", () => {
  const ward = { id: "ward", key: "2", name: "WARD", icon: "shield", state: "active" };
  assert.equal(skillAccessibleName(ward), "WARD, key 2, active");
  const lance = { id: "lance", key: "3", name: "LANCE", icon: "bolt", state: "cooldown", cooldownMs: 800, cooldownMsMax: 4000 };
  assert.equal(skillAccessibleName(lance), "LANCE, key 3, cooldown 0.8s");
  const inferno = { id: "inferno", key: "ULT", name: "INFERNO", icon: "flame", state: "charging", charge: 0.86 };
  assert.equal(skillAccessibleName(inferno), "INFERNO ultimate, 86% charged, key ULT");
  const enemy = { name: "Cinder Wraith", hp: 420, hpMax: 1000 };
  assert.equal(enemyValueText(enemy, false), "Cinder Wraith, 42 percent health");
  assert.equal(enemyValueText(enemy, true), "Cinder Wraith, 42 percent health, hatched bar, enemy");
  const player = { name: "Kael", archetype: "Ember Warden", level: 14, hp: 1840, hpMax: 2400, shield: 144 };
  assert.equal(playerValueText(player), "Kael, 1,840 of 2,400 health, shield 144");
  assert.equal(playerGroupLabel(player), "Kael, Ember Warden, level 14, 1,840 of 2,400 health, shield 144");
});

test("live announcer coalesces duplicates, keeps a 500 ms gap and caps the queue at 3", () => {
  let now = 0;
  const scheduled = [];
  const delivered = [];
  const announcer = createLiveAnnouncer({
    now: () => now,
    schedule: (run, delay) => {
      const timer = { run, delay, cancelled: false };
      scheduled.push(timer);
      return () => {
        timer.cancelled = true;
      };
    },
    onDeliver: (priority, message) => delivered.push({ priority, message, at: now }),
  });

  announcer.polite("one");
  assert.deepEqual(delivered, [{ priority: "polite", message: "one", at: 0 }]);
  announcer.polite("two");
  announcer.polite("two");
  assert.equal(delivered.length, 1, "second message waits for the 500 ms gap");
  assert.equal(announcer.pending(), 1, "duplicate pending message coalesces");
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0].delay, 500);

  now = 499;
  scheduled[0].run();
  assert.equal(delivered.length, 1);
  now = 500;
  scheduled.at(-1).run();
  assert.equal(delivered.at(-1).message, "two");

  announcer.polite("three");
  announcer.polite("four");
  announcer.polite("five");
  announcer.polite("six");
  assert.equal(announcer.pending(), 3, "queue is capped at 3 pending messages");
  now = 1000;
  announcer.assertive("Threat");
  assert.equal(delivered.at(-2).priority, "assertive", "assertive is delivered ahead of queued polite messages");
  assert.equal(delivered.at(-2).message, "Threat");

  announcer.dispose();
  assert.equal(announcer.pending(), 0);
});

test("toast controller uses a 5 s wall-clock undo window and dismisses on action", () => {
  const scheduled = [];
  const changes = [];
  const toasts = createToastController({
    schedule: (run, delay) => {
      const timer = { run, delay, cancelled: false };
      scheduled.push(timer);
      return () => {
        timer.cancelled = true;
      };
    },
    onChange: (items) => changes.push(items.map((item) => item.id)),
  });
  let undone = false;
  toasts.show({
    id: "settings-reset",
    tone: "info",
    message: "Defaults restored",
    actionLabel: "Undo",
    action: () => {
      undone = true;
      toasts.dismiss("settings-reset");
    },
  });
  assert.equal(scheduled.at(-1).delay, 5000, "reset undo toast dismisses after 5 s wall time");
  assert.deepEqual(changes.at(-1), ["settings-reset"]);
  scheduled.at(-1).run();
  assert.deepEqual(changes.at(-1), []);
  toasts.show({ id: "info", tone: "info", message: "Saved" });
  assert.equal(scheduled.at(-1).delay, 4000);
  toasts.show({ id: "custom", tone: "info", message: "Custom" }, 250);
  assert.equal(scheduled.at(-1).delay, 250);
  // trigger action button callback path indirectly via undo helper:
  toasts.show({
    id: "undo",
    tone: "info",
    message: "Undo",
    actionLabel: "Undo",
    action: () => {
      undone = true;
      toasts.dismiss("undo");
    },
  });
  const item = toasts.items().find((entry) => entry.id === "undo");
  item.action();
  assert.equal(undone, true);
  assert.equal(toasts.items().some((entry) => entry.id === "undo"), false);
  toasts.dispose();
  assert.deepEqual(toasts.items(), []);
});
