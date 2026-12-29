# TowerRPG Phase 2 audio cues (slice 6)

Owner: `generalist`. Created 2026-12-28 (Phase 2 slice 6). Scope source: amendment
`agents/pm/artifacts/towerrpg/towerrpg-phase1-scope-amendment-2026-12-28.md` §10(a) and
reviewer exit-record plan §6 gap 1. HUD bridge contract `src/contracts/hud-bridge.ts` is
unchanged; `src/hud/**` is untouched.

## What is implemented

- `src/audio/cues.ts` — pure cue catalog and mapping rules: the five package B cue families
  (`melee-impact`, `floor-ascent`, `floor-descent`, `reward-chime`, `boss-stinger`) plus
  the `idle-ambience` bed, the persisted mixer gain math (`mixerGains`, `channelGain`,
  `ambiencePolicy`), reduced-motion parity (`effectiveReducedMotion`, floor-whoosh
  attenuation), guardian detection for the boss stinger, and the `HudEvent` → cue mapper.
- `src/audio/synth.ts` — procedural WebAudio synthesis on a narrow, injectable
  `AudioContextLike` subset (oscillators, noise buffers, biquad filters, gain envelopes).
  The five cues approximate the SoundCraft designs (hit transient + blade ring, filtered
  updraft/downwash sweep, arpeggio chime, low brass/drum/sub stinger) and the ambience bed
  is a low drone + shimmer with a slow LFO swell. No audio files are loaded.
- `src/audio/director.ts` — shell-owned cue director: lazy `AudioContext` creation and
  resume on the first user gesture (`pointerdown`, `keydown`, `touchstart`), mixer routing
  (`sfx` and `music` buses → `master` → destination), live settings updates, per-cue
  throttling, ambience start/stop (visibility + reduced motion + mixer gating), cue
  scheduling, and safe teardown. `connectAudioToShell()` wires the director to the shell
  controller's event/snapshot stream and the shared settings store.
- `src/main.ts` — creates the director in live mode (fixture mode `?fixture=` stays
  silent/deterministic), connects it to the controller and settings store, exposes a small
  QA handle `window.__towerrpgAudio` (`isEnabled`, `isUnlocked`, `unlock`), and disposes it
  on `pagehide`.
- `docs/HUD-2.0.md` — known-gap wording updated: audio playback is now shell-owned and
  wired to the persisted mixer.

## Wired cue events

| Source | Trigger | Cue | Mixer bus | Notes |
| --- | --- | --- | --- | --- |
| `HudEvent` `floor:change` | `direction: "ascent"` | `floor-ascent` | `sfx` | pitch 1 |
| `HudEvent` `floor:change` | `direction: "descent"` | `floor-descent` | `sfx` | pitch 0.78 (animatable descend) |
| `HudEvent` `skill:started` | any of `cleave` / `ward` / `lance` / `inferno` | `melee-impact` | `sfx` | skill pitches 1 / 0.8 / 1.25 / 0.65 |
| `HudEvent` `enemy:damage` | basic/auto-battle hit | `melee-impact` | `sfx` | quieter (0.55×), pitch 0.9 |
| `HudEvent` `wave:clear` | wave cleared (reward/floor-clear) | `reward-chime` | `sfx` | shared 250 ms throttle |
| `HudEvent` `session:claim-result` / `session:boost-result` | `ok: true` | `reward-chime` | `sfx` | errors stay silent |
| `HudSnapshot` `combat.enemy` | guardian appears (`levelLabel === "GUARDIAN"` or `id` starts with `guardian`) | `boss-stinger` | `sfx` | once per guardian id (new encounter → new id) |
| Director lifecycle | first gesture, page visible, not reduced motion, music channel > 0 | `idle-ambience` | `music` | continuous bed; stops when hidden/muted/reduced/`pagehide` |

Cues emitted before the first user gesture are skipped (the browser has not unlocked
audio yet); the ambience bed starts on that gesture. Per-cue throttle windows: melee
110 ms, floor 250 ms, reward 250 ms, boss 500 ms (wall clock, not the pausable game
clock).

## Source design, licence and size check

The existing package B cue files live outside the repo at
`agents/generalist/artifacts/towerrpg-visuals-3d/audio/` (README plus five 48 kHz stereo
16-bit PCM WAVs created for this project with SoundCraft 0.21.0; original org-produced
cues, no third-party licence/attribution obligations, no Git LFS):

| File | Bytes | Length |
| --- | ---: | ---: |
| `idle_ambience_loop.wav` | 1,536,690 | 8.0 s |
| `melee_skill_impact.wav` | 288,690 | 1.5 s |
| `floor_ascent_whoosh.wav` | 499,890 | 2.6 s |
| `reward_chime.wav` | 461,490 | 2.4 s |
| `boss_stinger.wav` | 576,690 | 3.0 s |
| **Total** | **3,363,450** | |

Decision: this minimal slice synthesizes the same five cue families procedurally with
WebAudio instead of copying the 3.36 MB of uncompressed WAVs into `public/` (the current
runtime payload is already ~1.49 MB brotli against a 3 MB first-playable target). Shipped
audio asset bytes: **0**; no network requests; no secrets; no Git LFS. The WAVs remain the
reference design/provenance if a later slice wants to compress and ship them behind a
quality/asset gate.

## Mixer, reduced motion, fallback and lifecycle

- **Mixer:** `HudSettings.audio` (`master`, `music`, `sfx` 0..1) is the persisted mixer
  edited by the HUD settings sheet. The director routes `sfx` and `music` gain nodes
  through `master` to the destination and copies the values (clamped) on context creation
  and on every settings-store change. `master * channel === 0` skips scheduling that
  channel; `master = 0` is mute and stops the ambience bed. Mixer changes persist through
  the existing `towerrpg.settings.v1` store and server save path.
- **Reduced motion parity:** effective reduced motion is the OS
  `prefers-reduced-motion` OR the in-app `reduceMotion` setting (same rule as the scene
  and HUD, D-10). Under reduced motion the continuous ambience bed is skipped and the
  floor ascent/descent whoosh plays at half gain; impact, reward and boss cues remain at
  full gain because they carry state rather than motion. Toggling the setting live
  stops/starts the bed immediately.
- **User-gesture unlock:** the `AudioContext` is not constructed until the first
  `pointerdown`, `keydown` or `touchstart`; it is resumed if suspended and the gesture
  listeners are removed after unlock. Without a gesture target, `unlock()` can be called
  explicitly (tests/QA).
- **Graceful fallback:** missing `AudioContext`/`webkitAudioContext`, a throwing
  constructor, a rejected `resume()`, or a throwing synth node all degrade to silence;
  errors are reported via `onError` (default `console.warn`) and never propagate into the
  render loop or save path. Fixture mode (`?fixture=`) does not create the director.
- **Visibility / teardown:** `visibilitychange` stops the ambience bed while the tab is
  hidden and restarts it when visible (if music is unmuted and motion is full); `pagehide`
  disconnects events/snapshots/settings, stops the bed and closes the context.
- **QA hook:** `window.__towerrpgAudio.isEnabled()` / `.isUnlocked()` / `.unlock()` on
  the live app; no gameplay state is exposed or mutated.

## Tests

`test/audio-cues.test.mjs` (jsdom/Node-safe; no browser or AudioContext required, uses a
fake WebAudio subset, fake gesture/visibility targets and the real shell controller):

- cue mapping for all five families, skill pitches, descend pitch, reward claim/boost
  results, silent events, guardian detection;
- mixer clamping/multiplication, mute, hidden-tab and reduced-motion ambience policy;
- missing/throwing WebAudio fallback and default-factory behaviour without `AudioContext`;
- gesture-only context creation/resume, pre-unlock skipping, ambience start/stop,
  oscillator start/stop ordering, listener removal and dispose teardown;
- live persisted mixer updates through `controller.commands.updateSetting("audio", …)`,
  reload via `loadSettings`, gain-node routing, SFX mute vs ambience mute;
- per-cue throttling and one boss stinger per guardian id;
- reduced-motion parity (in-app toggle and OS preference) with measured half-gain floor
  cues and live ambience stop/restart;
- live shell integration (skill tap → impact, ascend floor → whoosh, wave clear and
  successful idle claim → reward chime, failed claim silent, guardian snapshot → boss
  stinger).

## Verification (2026-12-28, this branch)

```bash
node --import tsx --test test/audio-cues.test.mjs  # 9 pass / 0 fail
npm test                                           # 169 pass / 0 fail (was 160 before this slice)
npm run typecheck                                  # tsc --noEmit, exit 0
npm run build                                      # vite build + inject-sw, exit 0; no audio files in dist/
```

## Limits / follow-ups

- The procedural cues are an original timbre approximation of the SoundCraft WAV designs,
  not sample-identical playback; the 3.36 MB source WAVs are not shipped.
- Playback was verified structurally (fake WebAudio context, routing, envelopes, timings)
  and via build/typecheck/tests; audible output on physical Android/iOS devices is not
  measured on this host and remains part of the device-matrix evidence.
- Per-tier ambience cross-fade and one ambient loop per biome (proposal §2.6) are later
  content slices; this slice ships one procedural crypt-tier bed.
- Music bed remains post-release per proposal §2.6; the `music` mixer channel currently
  drives the ambience bed only.
