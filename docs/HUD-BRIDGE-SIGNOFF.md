# HUD bridge sign-off (P1-A app shell ↔ P1-F HUD plan)

Status: **adopted as written (v0.1)** by the P1-A app shell for frontend sign-off at the
start of Phase 2.0 (plan §5.10 step 1, Q-01). Contract source:
`src/contracts/hud-bridge.ts` (verbatim lift of frontend's
`agents/frontend/artifacts/towerrpg-phase1-hud-plan/hud-bridge.d.ts`, plus seam notes at
the bottom of the file). Draft owner: frontend (P1-F, artifact `art-20261228-1ebd4c`).

## What is agreed

1. **One typed bridge**: `HudBridge` = `getSnapshot()`, `subscribe(listener)` (coalesced
   to ≤ 1 call per animation frame), `onEvent(listener)`, `commands: HudCommands`, and
   monotonic `now(): number` in ms. No globals, no canvas pixel reads, no DOM writes
   from the scene.
2. **Shell owns the seam**: `src/app/hud-bridge.ts` creates the bridge over the shell
   controller (`src/app/settings-store.ts`) and a pausable monotonic clock
   (`createShellClock`). `src/app/dom-document.ts` is the only shell-side document writer
   (title, `meta[theme-color]`, `#app[data-mode|data-context|data-paused|data-quality|data-intensity]`)
   and is called at most once per frame.
3. **Mount point**: `index.html` has `#app > canvas#scene[aria-hidden="true"] + #hud-root`
   (no `#hud-root` children; no other shell HUD markup). The shell calls
   `mountHud(root, bridge)` once after boot through `src/app/hud-host.ts`; the
   placeholder throws so the shell boots with an empty `#hud-root` until frontend lands
   `src/hud/index`.
4. **Pause clock**: coach marks, settings and session-return sheets (`scene.paused` set by
   the shell when a sheet opens), a hidden document (`document.hidden`) and a lost WebGL
   context all stop `now()` and the scene animation clock. Opening `settings` via
   `openSettings()` sets `mode: "settings"` and `scene.paused: true`; closing returns to
   `mode: "combat"` and resumes. `now()` never goes backwards.
5. **Context loss + quality**: `bootApp` installs `webglcontextlost`/`webglcontextrestored`
   listeners that `preventDefault()` the loss event and report through `onContextChange`,
   which bumps `scene.context` (`ok`/`lost`) and emits `scene:context`. `scene.quality`
   mirrors the shell quality tier (`high`/`mid`/`low`).
6. **Shared settings**: `src/app/settings-store.ts` is the single store (OS defaults via
   `prefers-reduced-motion` + vibration detection, persisted under `towerrpg.settings.v1`,
   sanitised on load). `reset()` + `undoReset()` implement the 5 s undo window (D-11).
   The scene projection (`projectSceneSettings`) exposes `qualityTier`, `reduceMotion`
   (OS default OR user setting), `flashIntensity`, `colorblind`, `highContrast`,
   `enemyHpPatterns`, `oneThumb`, `audio`; the frame loop stops animating when
   `reduceMotion` is on (frames still render).
7. **Deterministic fixture mode**: the eight fixtures are vendored at
   `test/fixtures/hud/*.json` (`towerrpg.hud-fixture/v0.1`) with `manifest.json`;
   `parseFixtureQuery` reads `?fixture=<id>&plate=scene-dark|scene-bright&hud=1&test=1&perf=1`.
   The shell provides stub plates (`#app[data-plate]`) via CSS so visual tests never need
   WebGL (D-12). Fixtures are not imported by the production entry.
8. **Scene framing**: the fixed portrait pose reserves the top 25% and bottom 40% for
   the HUD (`src/app/stage-pose.ts`, `stagePose()`, applied by `stage.applyPose`); the
   hero sits lower-centre in the clear band. Both HUD bands are meant to stay dark and
   low-detail behind the HUD (obligation 1; validated on the spike scene in 2.1, Q-09).
9. **Idle claim/boost idempotency**: `src/app/save-api.ts` `createSaveApiClient` reuses
   the sheet's `idempotencyKey` (or the per-command key) for retries, coalesces an
   in-flight double tap, never throws, and emits `session:claim-result` /
   `session:boost-result` to the HUD. Paths are placeholders (`/api/idle/claim`,
   `/api/idle/boost`) pending the P1-I/ops save API contract (Q-06).

## Deltas from the draft (for frontend to sign or amend)

| # | Draft | Adopted seam | Why |
|---|---|---|---|
| D1 | `export declare function mountHud(...)` in `hud-bridge.d.ts` | Interface `HudModule { mountHud(...) }` in `src/contracts/hud-bridge.ts`; real export lives in frontend's `src/hud/index`, loaded by `src/app/hud-host.ts` | The contract file stays type-only; the shell compiles and boots before `src/hud/` exists |
| D2 | Commands do not change gameplay state directly | `HudCommands` matches the draft exactly; commands are recorded with `bridge.now()`. `setAutoBattle`, `openSettings`/`closeSheet` are the only state-changing ones in the placeholder | Zero renames; the real combat producer replaces `createShellSnapshot` in 2.1 |
| D3 | `strike:timing-window` carries `closeAtMs` | The shell clock is the authority: `closeAtMs = bridge.now() + windowMs`; the scene emits the window event and the `strike:timing-result` event | Matches obligation 4 (scene decides perfect/good/miss) without adding a bridge field |
| D4 | Fixture loader proposal `src/hud/fixtures/` | `test/fixtures/hud/` vendored from the P1-F artifact; `src/app/hud-fixtures.ts` parses/validates | Q-02 default; keeps fixtures out of `src/` and the production bundle |
| D5 | Playwright/axe devDependencies | Not added in this PR | Q-02 ownership; add in the HUD 2.0 harness PR |
| D6 | Visual harness page | `?fixture=<id>&plate=scene-dark|scene-bright` on the real app entry (dev/test) | Reuses the real shell; no second entry point to keep in sync |

## Answers to the plan's open questions owned here (Q-01, Q-02, Q-06)

- **Q-01**: vanilla TS HUD, zero HUD runtime deps; contract adopted with the D1-only
  delta. Confirmed.
- **Q-02**: `src/hud/` and `test/hud/` are frontend's; fixtures live in
  `test/fixtures/hud/`; visual harness/baselines `test/visual/`; the implementer adds
  Playwright/axe to `package.json` when HUD 2.0 is opened.
- **Q-06**: settings persist locally now (`towerrpg.settings.v1`); the save API schema
  (versioned `settings` object, last-write-wins per key) waits on P1-I/ops.

## What the shell still needs from frontend

- `src/hud/index.ts` exporting `mountHud(root, bridge)` (frontend replaces the body of
  `src/app/hud-host.ts` with `export { mountHud } from "../hud/index"`).
- Sign-off on this file and the D1 delta; ping `implementer` with any rename request
  before HUD 2.1 combat wiring.

## Shell fixes requested at sign-off (B1–B5 + minor)

Frontend signed off contract v0.1 and D1–D6 with no renames (artifact
`art-20261228-2f25da`) and requested these shell-only fixes before HUD 2.0/2.1:

- **B1 — reset restores OS defaults**: `createSettingsStore` takes a `defaults` option
  (OS defaults from `osDefaultSettings(...)`) separate from `initial` (persisted
  settings). `main.ts` passes both, so `reset()` restores OS defaults after a reload
  rather than the persisted settings (D-11).
- **B2 — D6 fixture mode wired in `src/main.ts`**: `?fixture=<id>&plate=...` is parsed
  with `parseFixtureQuery` and gated on `import.meta.env.DEV` via
  `resolveFixtureMode`, so it is inert in production builds. In dev it sets
  `#app[data-plate]`, loads the fixture (`loadHudFixture`; the dynamic import keeps
  fixtures out of the prod bundle), seeds the controller snapshot and fake clock
  (`fixture.clock.nowMs`), skips `bootApp` and the render loop (no fallback panel, no
  rAF clock advance), hides the loading overlay, and exposes `window.__towerrpgHud`
  with closure `loadFixture`/`advanceClock` (advances the shell fake clock) plus
  `getSnapshot`/`commands`.
- **B3 — loading/fallback above the HUD**: `.stage-layer` is `z-index: 30`, above
  `#hud-root` (`z-index: 20`), so the loading overlay and WebGL2 fallback panel are
  never covered once the HUD mounts.
- **B4 — HUD mount failures are not silent**: `mountHudIfPresent` keeps the
  placeholder "HUD module not built yet" miss silent, logs any other load/mount failure
  with `console.error`, and accepts an injectable loader for tests. The dynamic import
  literal `import("./hud-host")` no longer carries `@vite-ignore`, so Vite dev resolves
  it (`/src/app/hud-host.ts`) and the build emits the `hud-host` chunk. The shell test
  accepts either `null` (placeholder) or a real `HudHandle`, so replacing
  `hud-host.ts` with the real HUD needs no test edit.
- **B5 — wall-clock undo window**: the settings store's `now` is a wall-clock source
  (defaults to `performance.now`) for the 5 s reset undo window; `main.ts` no longer
  passes the pausable scene clock, so opening settings cannot keep undo alive. The HUD
  should dismiss its reset toast after 5 s wall time (e.g. `setTimeout`), not
  `bridge.now()`.

Minor fixes/notes:
- `applyDocumentState` now calls `setMetaDescription`.
- `window.__towerrpgHud.loadFixture/advanceClock` are closures over the `HudHandle`
  (receiver-safe); `advanceClock` advances the shell fake clock before delegating.
- `loadHudFixture` still uses a `@vite-ignore` template import relative to
  `src/app/hud-fixtures.ts`, so it resolves under the Vite dev server only; the visual
  harness must run `npm run dev` (or pass a custom loader).
- Onboarding pause remains shell-owned (there is no `setPaused` command in the
  contract); settings updates surface through `subscribe` snapshots
  (`settings:changed` is not a separate event).

## Verification in this PR

```bash
npm test          # 33 tests (16 existing + 17 shell-seam tests)
npm run typecheck # tsc --noEmit
npm run build     # tsc --noEmit && vite build (emits hud-host chunk; no fixture chunks)
```

Headless Chromium boot check (home host, SwiftShader unavailable so WebGL falls back):
`title: "TowerRPG — Floor 1"`, `#app` attributes `mode=combat context=ok paused=false quality=mid`,
`#hud-root` empty (mount degraded to no-op), WebGL2 fallback panel shown, `webglcontextlost`
prevented by the shell listener.
