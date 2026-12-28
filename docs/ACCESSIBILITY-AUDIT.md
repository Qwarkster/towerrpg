# TowerRPG accessibility audit and manual pass protocol

Owner: frontend. Scope: HUD DOM overlays (`src/hud/**`, `src/hud/hud.css`).

## Automated audit

- Command: `npm run test:a11y` (`scripts/a11y-audit.mjs`, axe-core 4.14.1 devDependency, WCAG 2.2 A/AA + best-practice, scoped to `#hud-root`).
- Matrix: 8 fixtures x 3 viewports (390x844, 360x800, 320x568), scene-bright plate (5 fixtures), forced-colors and prefers-reduced-motion emulation (5 fixtures), variant combinations at 320 px.
- Runs keyboard-only flows (combat keys, Settings open/toggle/Escape/focus restore, Session-return dialog, Onboarding Esc/Skip/focus cycle) and a visible-focus probe.
- Needs local Chromium (`HUD_CHROMIUM` or Playwright cache); CI runs `npm ci` without Chromium, so `npm test` stays green offline and `test:a11y` runs locally/PR evidence only.
- Output: `test/a11y/latest/report.json` + `findings.md` (gitignored).
- Allowlist: axe 4.14 `label-content-name-mismatch` false positives on the keycap-labelled skill/strike buttons (visible `1\nCLEAVE` vs accessible name `CLEAVE, key 1, ready`); owner frontend.
- Remaining items: see PR body / findings.md; no unallowlisted serious/critical violations.

## Manual pass protocol (results)

| Check | Status on this host |
|---|---|
| Keyboard-only combat flow (Tab order gear -> auto -> Cleave -> Ward -> Lance -> Inferno -> Strike; 1/4 tap, 2/E and 3/Q hold, Space strike, arrows floor) | Automated in `scripts/a11y-audit.mjs` flows; manual review via Playwright keyboard runs |
| Settings keyboard flow (Enter on Gear, focus heading, Tab trap, Space toggle, Escape close, focus restore to Gear) | Automated flow pass |
| Visible focus order and two-tone cyan focus ring (>=3:1 on dark/parchment) | Automated focus probe; forced-colors outline: 3px Highlight |
| Live-region announcements (assertive telegraph, polite prompt/cooldown/claim/coach/settings, 500 ms coalescing) | Unit tests in `test/hud-format-state.test.mjs` + interaction tests |
| Target sizes (>=48 px at 100%, 52 px at 125%, 56 px at 145%; 2x2 + strike dock reflow at 125/145% and container <340 px) | `npm run test:hud` narrow-viewport checks at 360/320 px |
| VoiceOver (iOS Safari/PWA) and TalkBack (Android Chrome) swipe order, dialog focus, announcements | Cannot complete on this Linux headless host: no physical iOS/Android device or VoiceOver/TalkBack runtime. Requires device lab / emulator; recorded as open Phase 2.5 evidence. |
| Browser zoom 200% + text scale 145% at 360/320 px | Chromium check via `test:hud` + `test:a11y` at 320x568; physical pinch-zoom not testable headless |
| Reduced-motion OS default + override, colour-blind simulation, high contrast/forced colors | Emulated in Chromium (`prefers-reduced-motion`, `forced-colors`) and fixture variants; no OS-level colour-vision simulator on host |
