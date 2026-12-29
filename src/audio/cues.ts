import type { EnemyState, HudEvent, HudSettings, SkillId } from "../contracts/hud-bridge";

/**
 * Audio cue catalog and pure mapping rules for the shell-owned cue engine (Phase 2 slice 6).
 *
 * The five cue families mirror the SoundCraft package B design
 * (`agents/generalist/artifacts/towerrpg-visuals-3d/audio/README.md`) but are synthesized
 * procedurally with WebAudio in `src/audio/synth.ts`, so no audio bytes are shipped and no
 * network requests are made. See `notes/AUDIO-CUES.md`.
 */
export type SfxCueId = "melee-impact" | "floor-ascent" | "floor-descent" | "reward-chime" | "boss-stinger";
export type AudioCueId = SfxCueId | "idle-ambience";
export type AudioChannel = "music" | "sfx";

export interface SfxCueMeta {
  readonly channel: AudioChannel;
  /** Linear envelope peak before the mixer routing (master * channel) applies. */
  readonly baseGain: number;
  /** Minimum wall-clock gap between two plays of the same cue (anti-machine-gun). */
  readonly minIntervalMs: number;
}

export const SFX_CUES: Record<SfxCueId, SfxCueMeta> = {
  "melee-impact": { channel: "sfx", baseGain: 0.7, minIntervalMs: 110 },
  "floor-ascent": { channel: "sfx", baseGain: 0.65, minIntervalMs: 250 },
  "floor-descent": { channel: "sfx", baseGain: 0.65, minIntervalMs: 250 },
  "reward-chime": { channel: "sfx", baseGain: 0.7, minIntervalMs: 250 },
  "boss-stinger": { channel: "sfx", baseGain: 0.85, minIntervalMs: 500 },
};

export const AMBIENCE_CUE: { readonly id: "idle-ambience"; readonly channel: AudioChannel } = {
  id: "idle-ambience",
  channel: "music",
};

const SKILL_PITCH: Record<SkillId, number> = { cleave: 1, ward: 0.8, lance: 1.25, inferno: 0.65 };
const REDUCED_MOTION_FLOOR_GAIN = 0.5;
const MELEE_HIT_GAIN_SCALE = 0.55;

export interface SfxCuePlan {
  readonly cue: SfxCueId;
  readonly channel: AudioChannel;
  /** Frequency/size multiplier applied by the synth (skill colour, ascend vs descend). */
  readonly pitch: number;
  /** Linear envelope peak after reduced-motion scaling; the mixer is applied by node routing. */
  readonly gain: number;
  readonly minIntervalMs: number;
}

function clamp01(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

/** OS preference OR in-app setting: one effective flag shared with the scene and HUD (D-10). */
export function effectiveReducedMotion(
  settings: Pick<HudSettings, "reduceMotion">,
  osPrefersReducedMotion: boolean,
): boolean {
  return settings.reduceMotion || osPrefersReducedMotion;
}

/** Mixer routing values copied onto the master/music/sfx gain nodes; 0 is mute. */
export function mixerGains(audio: HudSettings["audio"]): { readonly master: number; readonly music: number; readonly sfx: number } {
  return {
    master: clamp01(audio.master),
    music: clamp01(audio.music),
    sfx: clamp01(audio.sfx),
  };
}

/** Effective linear gain of one channel after master; 0 means silent. */
export function channelGain(audio: HudSettings["audio"], channel: AudioChannel): number {
  const gains = mixerGains(audio);
  return gains.master * (channel === "music" ? gains.music : gains.sfx);
}

export interface AmbiencePolicy {
  readonly enabled: boolean;
  readonly gain: number;
}

/**
 * Reduced-motion parity: the continuous ambience bed accompanies the ambient bob, so it is
 * skipped under reduced motion; discrete state cues (impact, reward, boss, floor) still
 * play (floor whoosh attenuated). Hidden documents also silence the bed.
 */
export function ambiencePolicy(
  settings: Pick<HudSettings, "audio" | "reduceMotion">,
  osPrefersReducedMotion: boolean,
  documentHidden: boolean,
): AmbiencePolicy {
  const gain = channelGain(settings.audio, "music");
  const reducedMotion = effectiveReducedMotion(settings, osPrefersReducedMotion);
  return { enabled: !reducedMotion && !documentHidden && gain > 0, gain };
}

export function planSfxCue(cue: SfxCueId, pitch: number, gainScale: number, reducedMotion: boolean): SfxCuePlan {
  const meta = SFX_CUES[cue];
  const motionScale = reducedMotion && (cue === "floor-ascent" || cue === "floor-descent") ? REDUCED_MOTION_FLOOR_GAIN : 1;
  return {
    cue,
    channel: meta.channel,
    pitch,
    gain: meta.baseGain * gainScale * motionScale,
    minIntervalMs: meta.minIntervalMs,
  };
}

/** Maps one discrete HudEvent to its cue plan, or null when the event has no sound. */
export function resolveSfxCue(event: HudEvent, reducedMotion: boolean): SfxCuePlan | null {
  switch (event.type) {
    case "floor:change":
      return planSfxCue(
        event.direction === "descent" ? "floor-descent" : "floor-ascent",
        event.direction === "descent" ? 0.78 : 1,
        1,
        reducedMotion,
      );
    case "skill:started":
      return planSfxCue("melee-impact", SKILL_PITCH[event.skillId], 1, reducedMotion);
    case "enemy:damage":
      return planSfxCue("melee-impact", 0.9, MELEE_HIT_GAIN_SCALE, reducedMotion);
    case "wave:clear":
      return planSfxCue("reward-chime", 1, 1, reducedMotion);
    case "session:claim-result":
    case "session:boost-result":
      return event.ok ? planSfxCue("reward-chime", 1, 1, reducedMotion) : null;
    default:
      return null;
  }
}

/** Returns the guardian's enemy id for boss-stinger detection, or null for normal enemies. */
export function guardianIdOf(enemy: EnemyState | null | undefined): string | null {
  if (!enemy) return null;
  const isGuardian = enemy.levelLabel === "GUARDIAN" || enemy.id.startsWith("guardian");
  return isGuardian ? enemy.id : null;
}
