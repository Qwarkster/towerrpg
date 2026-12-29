# TowerRPG accessibility audit and manual pass protocol

Owner: frontend. Scope: HUD DOM overlays (`src/hud/**`, `src/hud/hud.css`).

## Automated audit

- Command: `npm run test:a11y` (`scripts/a11y-audit.mjs`, axe-core 4.14.1 devDependency, WCAG 2.2 A/AA + best-practice, scoped to `#hud-root`).
- Matrix (42 scans): 8 fixtures x 3 viewports (390x844, 360x800, 320x568) = 24, scene-bright plate (5 fixtures), forced-colors and prefers-reduced-motion emulation (5 fixtures each), variant combinations at 320 px (3).
- Runs keyboard-only flows (global Space strike, focused-control activation, 1/4 tap and 2/E + 3/Q hold keys, arrows; Settings open/toggle/Escape/focus restore; Session-return dialog; Onboarding focus trap including the highlighted target and Escape -> `coachSkip`) and a visible-focus probe over every visible HUD tabbable (7 primary combat controls on idle-combat, 16 settings controls).
- Needs local Chromium (`HUD_CHROMIUM` or Playwright cache); CI runs `npm ci` without Chromium, so `npm test` stays green offline and `test:a11y` runs locally/PR evidence only.
- Output: `test/a11y/latest/report.json` + `findings.md`, tracked in git and regenerated from the fixed harness on the PR commit (`--out <dir>` overrides; `--only <fixture>` runs the 6-scan fixture subset and writes `report.json` only).
- Exit-code semantics: `npm run test:a11y` exits 0 only when 0 unallowlisted serious/critical violations remain and every flow step (including the focus probe) passes. It exits 1 on any unallowlisted serious/critical violation or failing flow; `--strict` additionally fails on any moderate/minor (`other`) finding. Allowlisted hits and axe `incomplete` items (needs manual review) do not fail the run. `--only` returns before this gate.
- Allowlist: axe 4.14 `label-content-name-mismatch` false positives on the keycap-labelled skill/strike buttons (visible `1\nCLEAVE` vs accessible name `CLEAVE, key 1, ready`); owner frontend.
- Current evidence (2026-12-29 run on this branch, artifact under `agents/frontend/artifacts/towerrpg-a11y-exit-2026-12-29/`): 42 scans, 0 unallowlisted serious/critical, 29 allowlisted `label-content-name-mismatch` hits, 0 moderate/minor (`landmark-no-duplicate-banner` cleared; `.hud-top` is the sole banner and the coach header is a non-landmark `div`), 48 incomplete. All flows PASS and both focus probes PASS (each focused primary control reports the two-tone cyan `--focus-ring` box-shadow; forced-colors uses the 3px Highlight outline).

## Manual pass protocol (results)

| Check | Status on this host |
|---|---|
| Keyboard-only combat flow (Tab order gear -> auto -> Cleave -> Ward -> Lance -> Inferno -> Strike; 1/4 tap, 2/E and 3/Q hold, Space strike, arrows floor) | Automated in `scripts/a11y-audit.mjs` flows; manual review via Playwright keyboard runs |
| Settings keyboard flow (Enter on Gear, focus heading, Tab trap, Space toggle, Escape close, focus restore to Gear) | Automated flow pass |
| Onboarding coach keyboard flow (modal dialog, focus cycle Skip -> highlighted target -> Back -> Next, Escape emits `coachSkip` and closes) | Automated flow pass |
| Visible focus order and two-tone cyan focus ring (>=3:1 on dark/parchment) | Automated focus probe PASS on idle-combat (7/7 primary controls report `--focus-ring`) and settings (16/16 controls); forced-colors outline: 3px Highlight |
| Live-region announcements (assertive telegraph, polite prompt/cooldown/claim/coach/settings, 500 ms coalescing) | Unit tests in `test/hud-format-state.test.mjs` + interaction tests |
| Target sizes (>=48 px at 100%, 52 px at 125%, 56 px at 145%; 2x2 + strike dock reflow at 125/145% and container <340 px) | `npm run test:hud` narrow-viewport checks at 360/320 px |
| VoiceOver (iOS Safari/PWA) and TalkBack (Android Chrome) swipe order, dialog focus, announcements | Cannot complete on this Linux headless host: no physical iOS/Android device or VoiceOver/TalkBack runtime. Requires device lab / emulator; recorded as open Phase 2.5 evidence. |
| Browser zoom 200% + text scale 145% at 360/320 px | Chromium check via `test:hud` + `test:a11y` at 320x568; physical pinch-zoom not testable headless |
| Reduced-motion OS default + override, colour-blind simulation, high contrast/forced colors | Emulated in Chromium (`prefers-reduced-motion`, `forced-colors`) and fixture variants; no OS-level colour-vision simulator on host |
