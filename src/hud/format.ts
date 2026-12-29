import type {
  ColorblindMode,
  CombatSnapshot,
  EnemyState,
  FlashIntensity,
  FloorState,
  HudSettings,
  OnboardingState,
  PlayerState,
  SessionReturnPayload,
  SkillStateView,
  TextScale,
} from "../contracts/hud-bridge";

/** Exact production strings derived from structured payloads (see fixture expected.formatted). */

const NUMBER = new Intl.NumberFormat("en-US");

export function formatInt(value: number): string {
  if (!Number.isFinite(value)) return "0";
  return NUMBER.format(Math.round(value));
}

export function formatPercent(ratio: number): string {
  const clamped = Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : 0;
  return `${Math.round(clamped * 100)}%`;
}

export function percentValue(ratio: number): number {
  const clamped = Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : 0;
  return Math.round(clamped * 100);
}

export function formatFloorTitle(floor: FloorState): string {
  return `FLOOR ${floor.current} / ${floor.total}`;
}

export function formatFloorSub(floor: FloorState): string {
  return `${floor.tier} · Wave ${floor.wave} of ${floor.wavesTotal} · ${percentValue(floor.progress)}% to Floor ${floor.nextFloor}`;
}

export function formatDirection(direction: FloorState["direction"]): string {
  return direction === "descent" ? "DESCENT" : "ASCENT";
}

export function floorProgressValueText(floor: FloorState): string {
  return `${percentValue(floor.progress)} percent to Floor ${floor.nextFloor}`;
}

export function formatGoldValue(gold: number): string {
  return formatInt(gold);
}

export function formatGoldSub(goldPerMin: number): string {
  return `+${formatInt(goldPerMin)}/m`;
}

export function formatEnemyTag(enemy: Pick<EnemyState, "statusTags">): string {
  return enemy.statusTags.map((tag) => tag.label).join(" · ");
}

export function enemyPercent(enemy: Pick<EnemyState, "hp" | "hpMax">): string {
  return formatPercent(enemy.hpMax > 0 ? enemy.hp / enemy.hpMax : 0);
}

export function enemyValueText(enemy: Pick<EnemyState, "name" | "hp" | "hpMax">, patterned: boolean): string {
  const pct = enemy.hpMax > 0 ? Math.round((enemy.hp / enemy.hpMax) * 100) : 0;
  const base = `${enemy.name}, ${pct} percent health`;
  return patterned ? `${base}, hatched bar, enemy` : base;
}

export function formatAutoLabel(autoBattle: boolean): string {
  return autoBattle ? "AUTO-BATTLE ON" : "AUTO-BATTLE OFF";
}

export function formatAutoSub(goldPerMin: number): string {
  return `Idle yield: ${formatInt(goldPerMin)} gold/min`;
}

export function formatPlayerName(player: Pick<PlayerState, "name" | "archetype" | "level">): string {
  return `${player.name} · ${player.archetype} LV ${player.level}`.toUpperCase();
}

export function formatHp(hp: number, hpMax: number): string {
  return `${formatInt(hp)} / ${formatInt(hpMax)}`;
}

export function playerValueText(player: Pick<PlayerState, "name" | "hp" | "hpMax" | "shield">): string {
  return `${player.name}, ${formatInt(player.hp)} of ${formatInt(player.hpMax)} health, shield ${formatInt(player.shield)}`;
}

export function playerGroupLabel(player: PlayerState): string {
  return `${player.name}, ${player.archetype}, level ${player.level}, ${formatInt(player.hp)} of ${formatInt(player.hpMax)} health, shield ${formatInt(player.shield)}`;
}

export function formatCharge(charge: number | undefined): string {
  const clamped = charge === undefined || !Number.isFinite(charge) ? 0 : Math.min(1, Math.max(0, charge));
  return `${Math.round(clamped * 100)}%`;
}

export function formatCooldown(ms: number | undefined): string {
  const safe = ms === undefined || !Number.isFinite(ms) ? 0 : Math.max(0, ms);
  return `${(safe / 1000).toFixed(1)}s`;
}

export function skillAccessibleName(skill: SkillStateView, liveCooldownMs?: number): string {
  const isUltimate = skill.key === "ULT" || skill.id === "inferno";
  // WCAG 2.5.3 label-in-name: the accessible name must contain the visible skill label (and
  // the visible state text) exactly as rendered, case-insensitively.
  const name = isUltimate ? `${skill.name} ultimate` : skill.name;
  const key = `key ${skill.key}`;
  let state = skill.state as string;
  if (skill.state === "cooldown") {
    state = `cooldown ${formatCooldown(liveCooldownMs ?? skill.cooldownMs)}`;
  } else if (skill.state === "charging") {
    state = `${formatCharge(skill.charge)} charged`;
  }
  if (isUltimate) return `${name}, ${state}, ${key}`;
  return `${name}, ${key}, ${state}`;
}

export function formatCombo(combo: { count: number; dps: number }): { combo: string; dps: string } {
  return { combo: `COMBO ×${formatInt(combo.count)}`, dps: `DPS ${formatInt(combo.dps)}` };
}

export function comboAnnouncement(combo: { count: number; dps: number }): string {
  return `Combo times ${formatInt(combo.count)}. DPS ${formatInt(combo.dps)}.`;
}

/** Compact duration for sheet copy and countdowns: "8h", "7h 42m", "18m", "4h 12m", "30m", "1.2s". */
export function formatDuration(ms: number): string {
  const safe = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  if (safe < 60_000) {
    const seconds = safe / 1000;
    return Number.isInteger(seconds) ? `${seconds}s` : `${seconds.toFixed(1)}s`;
  }
  const totalMinutes = Math.round(safe / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0 && minutes > 0) return `${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h`;
  return `${minutes}m`;
}

export function formatCountdown(ms: number): string {
  const safe = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  return `${(safe / 1000).toFixed(1)}s`;
}

export function minutesWords(ms: number): string {
  const totalMinutes = Math.max(0, Math.round(ms / 60_000));
  return `${totalMinutes} ${totalMinutes === 1 ? "minute" : "minutes"}`;
}

export interface SessionReturnStrings {
  readonly title: string;
  readonly sub: string;
  readonly capTitle: string;
  readonly capSub: string;
  readonly rateChip: string;
  readonly reportLine1: string;
  readonly reportLine2: string;
  readonly reportLine3: string;
  readonly dailyTitle: string;
  readonly dailySub: string;
  readonly claim: string;
  readonly boost: string;
  readonly footer: string;
  readonly capValueNow: number;
  readonly capValueText: string;
  readonly reportValueNow: number;
  readonly reportValueText: string;
}

export function formatSessionReturn(payload: SessionReturnPayload): SessionReturnStrings {
  const capMinutes = Math.max(0, payload.idleCap.capMs - payload.idleCap.remainingMs);
  const capRatio = payload.idleCap.capMs > 0 ? capMinutes / payload.idleCap.capMs : 0;
  const reportRatio = payload.report.wavesTotal > 0 ? payload.report.wavesCleared / payload.report.wavesTotal : 0;
  const nextFloor = payload.floorHeld.current + 1;
  const upgrades = payload.report.autoEquipped;
  return {
    title: `Welcome back, ${payload.playerName}`,
    sub: `Away ${formatDuration(payload.awayMs)} · squad held Floor ${payload.floorHeld.current} in ${payload.floorHeld.tier}`,
    capTitle: `IDLE CAP ${formatDuration(payload.idleCap.capMs)} · ${formatDuration(payload.idleCap.remainingMs)} until full`,
    capSub: `Idle earns for ${formatDuration(payload.idleCap.capMs)} offline · extend to 12h in Settings`,
    rateChip: `${formatInt(payload.idleCap.ratePerMin)} gold / min`,
    reportLine1: `Waves cleared: ${payload.report.wavesCleared} of ${payload.report.wavesTotal} · now at Wave ${payload.report.nowAtWave}`,
    reportLine2: `Floor ${nextFloor} attempt: ${payload.report.floorAttempts} · Guardian awaits at ${payload.report.guardianAtPercent}%`,
    reportLine3: `Squad auto-equipped ${upgrades} ${upgrades === 1 ? "upgrade" : "upgrades"} while you were away`,
    dailyTitle: payload.dailyBonus.ready ? "DAILY FIRST CLEAR READY" : "DAILY BONUS CLAIMED",
    dailySub: `+${payload.dailyBonus.goldBonusPercent}% gold for ${minutesWords(payload.dailyBonus.durationMs)} · resets in ${formatDuration(payload.dailyBonus.resetsInMs)}`,
    claim: "Claim & Continue",
    boost: `Boost rewards ×2 · ${payload.boosts.available} free`,
    footer: payload.footerNote,
    capValueNow: Math.round(capRatio * 10000) / 100,
    capValueText: `${minutesWords(payload.idleCap.remainingMs)} until idle cap full`,
    reportValueNow: Math.round(reportRatio * 100),
    reportValueText: `${payload.report.wavesCleared} of ${payload.report.wavesTotal} waves cleared`,
  };
}

export const TEXT_SCALES: readonly TextScale[] = [100, 115, 125, 145];

export const TEXT_SCALE_LABELS: Readonly<Record<TextScale, string>> = {
  100: "Default",
  115: "Medium",
  125: "Large",
  145: "XL",
};

export const COLORBLIND_LABELS: Readonly<Record<ColorblindMode, string>> = {
  off: "Off",
  deuteranopia: "Deuteranopia",
  protanopia: "Protanopia",
  tritanopia: "Tritanopia",
};

export const FLASH_LABELS: Readonly<Record<FlashIntensity, string>> = {
  off: "Off",
  low: "Low · 20%",
  full: "Full",
};

export function formatTextScale(scale: TextScale): string {
  return `${TEXT_SCALE_LABELS[scale]} · ${scale}%`;
}

export function formatAudioPercent(audio: HudSettings["audio"]): string {
  const master = Number.isFinite(audio.master) ? Math.min(1, Math.max(0, audio.master)) : 0;
  return `${Math.round(master * 100)}%`;
}

export function stepTextScale(current: TextScale, delta: 1 | -1): TextScale {
  const index = TEXT_SCALES.indexOf(current);
  const nextIndex = Math.min(TEXT_SCALES.length - 1, Math.max(0, index + delta));
  return TEXT_SCALES[nextIndex];
}

export function settingsSummaryValue(settings: HudSettings): string {
  return formatTextScale(settings.textScale);
}

export function onboardingStepLabel(onboarding: OnboardingState): string {
  return `STEP ${onboarding.step.step} OF ${onboarding.step.totalSteps}`;
}

export function isLastOnboardingStep(onboarding: OnboardingState): boolean {
  return onboarding.step.step >= onboarding.step.totalSteps;
}

export function onboardingAnnouncement(onboarding: OnboardingState): string {
  return `Step ${onboarding.step.step} of ${onboarding.step.totalSteps}. ${onboarding.step.title}. ${onboarding.step.body} ${onboarding.step.note}`;
}

export function enemyHpPatternsActive(settings: HudSettings): boolean {
  return settings.enemyHpPatterns || settings.colorblind !== "off";
}

export function combatFloorLabel(combat: CombatSnapshot | null | undefined): string {
  if (!combat) return "";
  return `${combat.floor.tier}, Floor ${combat.floor.current} of ${combat.floor.total}`;
}
