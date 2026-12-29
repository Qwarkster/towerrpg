# TowerRPG HUD 2.0 (Phase 2.0 foundations + screens 01/02/07/08/10 from fixtures)

Owner: frontend. Contract: `src/contracts/hud-bridge.ts` + `docs/HUD-BRIDGE-SIGNOFF.md`.
This slice lands `src/hud/index.ts` (the HUD module consumed through `src/app/hud-host.ts`)
against the eight vendored fixtures; it does not require the WebGL scene.

## What is implemented

- `src/hud/index.ts` — `mountHud(root, bridge): HudHandle`. Owns `#hud-root` DOM; subscribes
  to snapshots (revision-guarded, stale snapshots ignored), handles `HudEvent`s, routes
  keyboard/pointer input to `HudCommands`, loads CSS via a dynamic import (`./hud.css`),
  exposes `loadFixture`/`advanceClock` in dev fixture mode, and cleans up all listeners and
  timers in `destroy()`.
- `src/hud/chrome.ts` — screens 01/02 + large-text/colour-blind/reduced-motion variants:
  floor header + direction pill + progressbar, resource pills, gear, enemy HUD (trail,
  hatch pattern, alert glyph, text cue), auto-battle pill, player HP + shield cap, four
  skill tiles (ready/active/cooldown veil+seconds/charging bar+%/disabled), Strike button
  with timing ring, telegraph banner, Perfect-Cast prompt, combo/DPS chip, pooled
  floaters (max 6). DOM is updated in place; hidden transient nodes are detached lazily.
- `src/hud/sheets.ts` — screen 07 session-return sheet (cap/earnings/report/daily/footer,
  idempotent claim + boost with busy/error/retry reusing one key, close/Escape, focus trap)
  and screen 08 settings sheet (all 10 settings keys: text-size stepper with bounds, six
  `role=switch` rows, colour-blind/flash/audio nested pickers with focus trap + restore,
  Reset defaults + 5 s wall-clock Undo toast, Done/Back/Escape). Settings changes are sent
  through `updateSetting` and reflected from the snapshot; nothing mutates gameplay state.
- `src/hud/coach.ts` — screen 10 coach mark card (step chip, 3 dots, note, Back/Next tip,
  Skip) and dashed highlight ring tracking the target tile rect (`data-coach-target`),
  focus trap including the highlighted control, Escape = Skip.
- `src/hud/format.ts` — pure formatters reproducing every fixture `expected.formatted`
  string; `src/hud/state.ts` — live-region queue (min 500 ms gap, coalesced, max 3) and
  toast controller (5 s wall-clock Undo); `src/hud/dom.ts`/`icons.ts` — textContent-only
  DOM helpers and inline SVG icon paths (no innerHTML, no external requests).
- `src/hud/hud.css` — design tokens from `hud-design-tokens.json`, safe-area tokens (the
  only `env()` references), 100/115/125/145% text scaling, 2×2+strike dock reflow at
  >=125% / container <340 px, high-contrast, reduced-motion (opacity-only) and forced-colors
  rules; no blur/backdrop/mix-blend, no external fonts/images, transform/opacity-only motion.
- `src/app/hud-host.ts` now re-exports `mountHud` from `../hud/index` (placeholder error
  path removed; `mountHudIfPresent` logging/test behaviour unchanged).
- Dev fixture gallery: `?hud=1` (with `?fixture=<id>&plate=...`) shows eight buttons that
  switch fixtures through `handle.loadFixture` (dev only, `import.meta.env.DEV`).

## Known gaps / follow-ups (not blocking 2.0)

- Self-hosted WOFF2 fonts (Merriweather/Montserrat/Inter + licences) are not added yet;
  the CSS uses the token fallback stacks and makes zero external requests.
- Audio playback is shell-owned and wired to the persisted mixer: Phase 2 slice 6 adds the
  procedural WebAudio cue engine in `src/audio/` (event/snapshot mapping, gesture unlock,
  mixer routing, reduced-motion parity and silent fallback; see `notes/AUDIO-CUES.md`).
- Save-API claim/boost wiring is shell/save-api side; the sheet handles result events when
  the shell emits them.
- `axe` automated scan and committed visual baselines (`test/visual/__screenshots__/`) are
  Phase 2.5 evidence; this PR ships the dev-server Chromium harness + local screenshots.

## Commands

```bash
npm test          # 81 tests: shell seam + HUD format/state + jsdom rendering/interactions + CSS/security lint
npm run typecheck
npm run build     # hud-host chunk ~20.3 KB gzip JS + ~6.5 KB gzip CSS (budget 40 / 20)
npm run test:hud  # headless Chromium against Vite dev fixtures; writes report.json + screenshots
```

`npm run test:hud` needs a local Chromium (set `HUD_CHROMIUM` or use the Playwright cache,
e.g. `~/.cache/ms-playwright/chromium_headless_shell-*`). Pass `-- --out <dir>` to choose
where screenshots/`report.json` land (default `test/visual/latest`, gitignored).
