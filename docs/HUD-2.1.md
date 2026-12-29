# TowerRPG HUD 2.1 (live combat snapshot/events wiring, shell-side)

Owner: implementer. Contract: `src/contracts/hud-bridge.ts` v0.1 (unchanged) +
`docs/HUD-BRIDGE-SIGNOFF.md`. This slice replaces the Phase 2.1 placeholder combat producer
behind the same `HudSnapshot`/`HudEvent`/`HudCommands` surface. `src/hud/**` is untouched.

## What is implemented

- `src/game/combat/simulator.ts` — deterministic Tier 1 combat simulation (DOM-free, pure,
  seeded `SeededRng`, fixed 50 ms timestep). It owns one archetype (Kael, Ember Warden),
  auto-battle (default from `HudSettings.autoBattleDefault`), four skills (`cleave`, `ward`,
  `lance`, `inferno` with ready/active/cooldown/charging/disabled + cooldown/charge values),
  the Perfect Cast strike timing window (`strikeHoldStart` opens it, `closeAtMs = now() +
  windowMs`, `strikeHoldEnd`/`strikeTap` resolve perfect/good/miss, ring expiry misses),
  telegraph block (hold `ward`) / dodge (tap `lance`) / interrupt (tap `cleave`) windows,
  combo/DPS, floaters, five waves per floor, 30 floors of floor progress, and gold/ember
  shard rewards with a 60 s `goldPerMin` window.
- `src/app/settings-store.ts` (`createShellController`) — owns the simulation in live mode,
  advances it from `tick(deltaMs)` only while `mode === "combat"`, not paused and context
  is ok (contract obligation 3: `openSettings`/`closeSheet`/`scene.paused`/hidden tab stop
  the game clock), routes every `HudCommands` combat command to the simulation, keeps
  settings update/reset/undo on the shared store, and relays `claimIdle`/`useBoost` to the
  save-API client (`src/app/save-api.ts`) so its `session:claim-result` /
  `session:boost-result` events reach the HUD (ok:false + error on network/HTTP failure;
  never throws into the render loop). The HUD's per-sheet `idempotencyKey` is passed
  through and reused for retries; in-flight double taps coalesce.
- `src/main.ts` — render loop calls `controller.tick(delta)` with the same unpaused delta as
  the pausable shell clock; reduced-motion/quality projection is unchanged.
- Fixture mode (`?fixture=<id>`) keeps its deterministic seeded fixture snapshot static (the
  HUD 2.0 dev harness), as before.

## Events emitted by the live shell

`enemy:damage`, `enemy:defeated`, `player:damage`, `skill:started`, `skill:cooldown`,
`skill:ready`, `skill:charge`, `strike:timing-window`, `strike:timing-result`,
`telegraph:start`, `telegraph:end`, `prompt:show`, `prompt:hide`, `floater`,
`combo:changed`, `wave:clear`, `floor:change`, plus `session:claim-result` /
`session:boost-result` from the save-API relay.

## Commands

`skillTap` / `skillHoldStart` / `skillHoldEnd` / `skillCancel`, `strikeTap` /
`strikeHoldStart` / `strikeHoldEnd`, `setAutoBattle`, `ascendFloor`, `descendFloor`,
settings commands, `openSettings`/`closeSheet`, `claimIdle`/`useBoost`.

## Verification

```bash
npm test          # includes test/combat-sim.test.mjs and test/combat-controller.test.mjs
npm run typecheck
npm run build
npm run test:hud  # needs Chromium (HUD_CHROMIUM or Playwright cache); 173/173 on host
```

Headless Chromium on the host creates a WebGL2 context when launched with the headless
SwiftShader flags (`--ozone-platform=headless --use-gl=angle --use-angle=swiftshader
--enable-unsafe-swiftshader --ignore-gpu-blocklist --disable-dev-shm-usage`; see
`docs/ASSET-PIPELINE.md` "Headless WebGL2 on the home host"). Slice-7 captures render
WebGL2 via ANGLE Vulkan SwiftShader at 42 calls / 138,502 triangles with context-loss
4/4. That is a software-rasterizer proxy, not physical-device GPU evidence: live-combat
frame timing is verified at the simulation / controller / contract level, and the HUD
harness still runs against the deterministic dev fixtures.
