# Automated accessibility audit (axe-core)

- Generated: 2026-12-29T14:17:32.174Z
- axe-core: 4.14.1; Chromium 131.0.6778.33
- Scans: 42 (WCAG 2.2 A/AA + best-practice, scoped to #hud-root)
- Serious/critical remaining: 0
- Documented allowlisted: 29 ({"label-content-name-mismatch":29})
- Other (moderate/minor): 0; incomplete: 48

## Flows

### keyboard-only combat + settings flow: PASS
- [x] Space (no button focused) emits strikeHoldStart/End (strikeHoldStart,strikeHoldEnd)
- [x] Space on focused Cleave activates skillTap(cleave) (skillTap(cleave))
- [x] 1 emits skillTap(cleave)
- [x] 3 hold/release emits skillHoldStart/End(lance) (skillHoldStart(lance),skillHoldEnd(lance))
- [x] E hold/release emits skillHoldStart/End(ward) (skillHoldStart(ward),skillHoldEnd(ward))
- [x] ArrowDown emits descendFloor (descendFloor)
- [x] Tab from Cleave moves to Ward (visual order) (focused=hud-skill-ward)
- [x] Enter on Gear opens Settings dialog
- [x] Settings heading receives focus (focused=hud-set-title)
- [x] Tab traps inside Settings dialog and reaches all controls (set-back,DIV,set-text-size-plus,set-toggle-high-contrast,set-toggle-reduce-motion,set-toggle-haptics,set-value-colorblind,set-toggle-enemy-hp-patterns,set-value-flash,set-toggle-one-thumb,set-toggle-auto-battle-default,set-value-audio,set-replay,set-reset)
- [x] Space toggles Enemy HP patterns switch (false -> true)
- [x] Switch emits updateSetting(enemyHpPatterns) (["enemyHpPatterns",true])
- [x] Escape closes Settings
- [x] Focus returns to Gear on close
- [x] Escape emits closeSheet(settings) (["settings"])

### session-return keyboard flow: PASS
- [x] Session-return heading receives focus (hud-ret-title)
- [x] Session-return sheet is a modal dialog
- [x] Tab moves to Close summary (ret-close)
- [x] Tab stays inside dialog and reaches Claim/Boost (ret-close,ret-claim,ret-boost)
- [x] Escape closes Session-return

### onboarding-step2 keyboard flow: PASS
- [x] Coach card is a modal dialog
- [x] Coach focus cycle includes Skip, highlighted target, Back, Next (coach-skip,hud-skill-lance,coach-back,coach-next)
- [x] Escape emits coachSkip and closes onboarding (closed=true coachSkip=true)

### visible focus probe (idle-combat, keyboard Tab): PASS
- [x] hud-gear shows visible focus ring (focus-visible=true outline=0px none rgb(245, 208, 97) boxShadow=rgb(11, 14, 34) 0px 0px 0px 2px, rgb(56, 189, 248) 0px 0px 0px 4px)
- [x] hud-auto-battle shows visible focus ring (focus-visible=true outline=0px none rgb(94, 234, 212) boxShadow=rgb(11, 14, 34) 0px 0px 0px 2px, rgb(56, 189, 248) 0px 0px 0px 4px)
- [x] hud-skill-cleave shows visible focus ring (focus-visible=true outline=0px none rgb(238, 242, 255) boxShadow=rgb(11, 14, 34) 0px 0px 0px 2px, rgb(56, 189, 248) 0px 0px 0px 4px)
- [x] hud-skill-ward shows visible focus ring (focus-visible=true outline=0px none rgb(238, 242, 255) boxShadow=rgb(11, 14, 34) 0px 0px 0px 2px, rgb(56, 189, 248) 0px 0px 0px 4px)
- [x] hud-skill-lance shows visible focus ring (focus-visible=true outline=0px none rgb(238, 242, 255) boxShadow=rgb(11, 14, 34) 0px 0px 0px 2px, rgb(56, 189, 248) 0px 0px 0px 4px)
- [x] hud-skill-inferno shows visible focus ring (focus-visible=true outline=0px none rgb(238, 242, 255) boxShadow=rgb(11, 14, 34) 0px 0px 0px 2px, rgb(56, 189, 248) 0px 0px 0px 4px)
- [x] hud-strike shows visible focus ring (focus-visible=true outline=0px none rgb(36, 20, 3) boxShadow=rgb(11, 14, 34) 0px 0px 0px 2px, rgb(56, 189, 248) 0px 0px 0px 4px)

### visible focus probe (settings, keyboard Tab): PASS
- [x] set-back shows visible focus ring (focus-visible=true outline=0px none rgb(238, 242, 255) boxShadow=rgb(11, 14, 34) 0px 0px 0px 2px, rgb(56, 189, 248) 0px 0px 0px 4px)
- [x] DIV shows visible focus ring (focus-visible=true outline=0px none rgb(238, 242, 255) boxShadow=rgb(11, 14, 34) 0px 0px 0px 2px, rgb(56, 189, 248) 0px 0px 0px 4px)
- [x] set-text-size-minus shows visible focus ring (focus-visible=true outline=0px none rgb(245, 208, 97) boxShadow=rgb(11, 14, 34) 0px 0px 0px 2px, rgb(56, 189, 248) 0px 0px 0px 4px)
- [x] set-text-size-plus shows visible focus ring (focus-visible=true outline=0px none rgb(245, 208, 97) boxShadow=rgb(11, 14, 34) 0px 0px 0px 2px, rgb(56, 189, 248) 0px 0px 0px 4px)
- [x] set-toggle-high-contrast shows visible focus ring (focus-visible=true outline=0px none rgb(238, 242, 255) boxShadow=rgb(11, 14, 34) 0px 0px 0px 2px, rgb(56, 189, 248) 0px 0px 0px 4px)
- [x] set-toggle-reduce-motion shows visible focus ring (focus-visible=true outline=0px none rgb(238, 242, 255) boxShadow=rgb(11, 14, 34) 0px 0px 0px 2px, rgb(56, 189, 248) 0px 0px 0px 4px)
- [x] set-toggle-haptics shows visible focus ring (focus-visible=true outline=0px none rgb(238, 242, 255) boxShadow=rgb(11, 14, 34) 0px 0px 0px 2px, rgb(56, 189, 248) 0px 0px 0px 4px)
- [x] set-value-colorblind shows visible focus ring (focus-visible=true outline=0px none rgb(238, 242, 255) boxShadow=rgb(11, 14, 34) 0px 0px 0px 2px, rgb(56, 189, 248) 0px 0px 0px 4px)
- [x] set-toggle-enemy-hp-patterns shows visible focus ring (focus-visible=true outline=0px none rgb(238, 242, 255) boxShadow=rgb(11, 14, 34) 0px 0px 0px 2px, rgb(56, 189, 248) 0px 0px 0px 4px)
- [x] set-value-flash shows visible focus ring (focus-visible=true outline=0px none rgb(238, 242, 255) boxShadow=rgb(11, 14, 34) 0px 0px 0px 2px, rgb(56, 189, 248) 0px 0px 0px 4px)
- [x] set-toggle-one-thumb shows visible focus ring (focus-visible=true outline=0px none rgb(238, 242, 255) boxShadow=rgb(11, 14, 34) 0px 0px 0px 2px, rgb(56, 189, 248) 0px 0px 0px 4px)
- [x] set-toggle-auto-battle-default shows visible focus ring (focus-visible=true outline=0px none rgb(238, 242, 255) boxShadow=rgb(11, 14, 34) 0px 0px 0px 2px, rgb(56, 189, 248) 0px 0px 0px 4px)
- [x] set-value-audio shows visible focus ring (focus-visible=true outline=0px none rgb(238, 242, 255) boxShadow=rgb(11, 14, 34) 0px 0px 0px 2px, rgb(56, 189, 248) 0px 0px 0px 4px)
- [x] set-replay shows visible focus ring (focus-visible=true outline=0px none rgb(94, 234, 212) boxShadow=rgb(11, 14, 34) 0px 0px 0px 2px, rgb(56, 189, 248) 0px 0px 0px 4px)
- [x] set-reset shows visible focus ring (focus-visible=true outline=0px none rgb(238, 242, 255) boxShadow=rgb(11, 14, 34) 0px 0px 0px 2px, rgb(56, 189, 248) 0px 0px 0px 4px)
- [x] set-done shows visible focus ring (focus-visible=true outline=0px none rgb(36, 20, 3) boxShadow=rgb(11, 14, 34) 0px 0px 0px 2px, rgb(56, 189, 248) 0px 0px 0px 4px)

## Findings

No remaining serious/critical or moderate/minor violations.

## Matrix

| scenario | violations | serious/critical | documented | other | incomplete |
|---|---|---|---|---|---|
| idle-combat@390x844 | 1 | 0 | 1 | 0 | 1 |
| idle-combat@360x800 | 1 | 0 | 1 | 0 | 1 |
| idle-combat@320x568 | 1 | 0 | 1 | 0 | 1 |
| active-combat@390x844 | 1 | 0 | 1 | 0 | 1 |
| active-combat@360x800 | 1 | 0 | 1 | 0 | 1 |
| active-combat@320x568 | 0 | 0 | 0 | 0 | 1 |
| session-return@390x844 | 0 | 0 | 0 | 0 | 1 |
| session-return@360x800 | 0 | 0 | 0 | 0 | 1 |
| session-return@320x568 | 0 | 0 | 0 | 0 | 1 |
| settings@390x844 | 0 | 0 | 0 | 0 | 2 |
| settings@360x800 | 0 | 0 | 0 | 0 | 2 |
| settings@320x568 | 0 | 0 | 0 | 0 | 2 |
| onboarding-step2@390x844 | 1 | 0 | 1 | 0 | 1 |
| onboarding-step2@360x800 | 1 | 0 | 1 | 0 | 1 |
| onboarding-step2@320x568 | 1 | 0 | 1 | 0 | 1 |
| variant-large-text@390x844 | 1 | 0 | 1 | 0 | 1 |
| variant-large-text@360x800 | 1 | 0 | 1 | 0 | 1 |
| variant-large-text@320x568 | 0 | 0 | 0 | 0 | 1 |
| variant-colorblind@390x844 | 1 | 0 | 1 | 0 | 1 |
| variant-colorblind@360x800 | 1 | 0 | 1 | 0 | 1 |
| variant-colorblind@320x568 | 1 | 0 | 1 | 0 | 1 |
| variant-reduced-motion@390x844 | 1 | 0 | 1 | 0 | 1 |
| variant-reduced-motion@360x800 | 1 | 0 | 1 | 0 | 1 |
| variant-reduced-motion@320x568 | 1 | 0 | 1 | 0 | 1 |
| idle-combat@390x844 bright | 1 | 0 | 1 | 0 | 1 |
| active-combat@390x844 bright | 1 | 0 | 1 | 0 | 1 |
| settings@390x844 bright | 0 | 0 | 0 | 0 | 2 |
| session-return@390x844 bright | 0 | 0 | 0 | 0 | 1 |
| variant-colorblind@390x844 bright | 1 | 0 | 1 | 0 | 1 |
| idle-combat@390x844 forced-colors | 1 | 0 | 1 | 0 | 1 |
| idle-combat@390x844 reduced-motion | 1 | 0 | 1 | 0 | 1 |
| settings@390x844 forced-colors | 0 | 0 | 0 | 0 | 2 |
| settings@390x844 reduced-motion | 0 | 0 | 0 | 0 | 2 |
| variant-large-text@390x844 forced-colors | 1 | 0 | 1 | 0 | 1 |
| variant-large-text@390x844 reduced-motion | 1 | 0 | 1 | 0 | 1 |
| variant-colorblind@390x844 forced-colors | 1 | 0 | 1 | 0 | 1 |
| variant-colorblind@390x844 reduced-motion | 1 | 0 | 1 | 0 | 1 |
| variant-reduced-motion@390x844 forced-colors | 1 | 0 | 1 | 0 | 1 |
| variant-reduced-motion@390x844 reduced-motion | 1 | 0 | 1 | 0 | 1 |
| variant-large-text@320x568 bright | 0 | 0 | 0 | 0 | 1 |
| variant-colorblind@320x568 | 1 | 0 | 1 | 0 | 1 |
| variant-reduced-motion@320x568 | 1 | 0 | 1 | 0 | 1 |
