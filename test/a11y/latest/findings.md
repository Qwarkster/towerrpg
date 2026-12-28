# Automated accessibility audit (axe-core)

- Generated: 2026-12-28T23:16:34.391Z
- axe-core: 4.14.1; Chromium 131.0.6778.33
- Scans: 42 (WCAG 2.2 A/AA + best-practice, scoped to #hud-root)
- Serious/critical remaining: 218
- Documented allowlisted: 0 ({})
- Other (moderate/minor): 12; incomplete: 48

## Flows

### keyboard-only combat + settings flow: FAIL
- [ ] Space on Cleave emits strikeTap
- [ ] 1 emits skillTap(cleave)
- [ ] 3 hold/release emits skillHoldStart/End(lance)
- [ ] E hold/release emits skillHoldStart/End(ward)
- [ ] ArrowDown emits descendFloor
- [x] Tab from Cleave moves to Ward (visual order) (focused=hud-skill-ward)
- [x] Enter on Gear opens Settings dialog
- [x] Settings heading receives focus (focused=hud-set-title)
- [x] Tab traps inside Settings dialog and reaches all controls (set-back,set-text-size-plus,set-toggle-high-contrast,set-toggle-reduce-motion,set-toggle-haptics,set-value-colorblind,set-toggle-enemy-hp-patterns,set-value-flash,set-toggle-one-thumb,set-toggle-auto-battle-default,set-value-audio,set-replay,set-reset,set-done)
- [ ] Space toggles Reduce motion switch (false -> false)
- [x] Escape closes Settings
- [x] Focus returns to Gear on close

### session-return keyboard flow: PASS
- [x] Session-return heading receives focus (hud-ret-title)
- [x] Session-return sheet is a modal dialog
- [x] Tab moves to Close summary (ret-close)
- [x] Tab stays inside dialog and reaches Claim/Boost (ret-close,ret-claim,ret-boost)
- [x] Escape closes Session-return

### onboarding-step2 keyboard flow: FAIL
- [x] Coach card is a modal dialog
- [ ] Coach focus cycle includes Skip, highlighted target, Back, Next (coach-skip,coach-back,coach-next)
- [ ] Escape skips onboarding

### visible focus probe (idle-combat, keyboard Tab): FAIL
- [x] hud-gear shows visible focus ring (focus-visible=true outline=0px none rgb(245, 208, 97) boxShadow=rgba(0, 0, 0, 0.6) 0px 6px 14px 0px)
- [x] hud-auto-battle shows visible focus ring (focus-visible=true outline=0px none rgb(94, 234, 212) boxShadow=rgba(0, 0, 0, 0.6) 0px 6px 14px 0px)
- [x] hud-skill-cleave shows visible focus ring (focus-visible=true outline=0px none rgb(238, 242, 255) boxShadow=rgba(0, 0, 0, 0.6) 0px 6px 14px 0px)
- [x] hud-skill-ward shows visible focus ring (focus-visible=true outline=0px none rgb(238, 242, 255) boxShadow=rgba(0, 0, 0, 0.6) 0px 6px 14px 0px)
- [x] hud-skill-lance shows visible focus ring (focus-visible=true outline=0px none rgb(238, 242, 255) boxShadow=rgba(0, 0, 0, 0.6) 0px 6px 14px 0px)
- [x] hud-skill-inferno shows visible focus ring (focus-visible=true outline=0px none rgb(238, 242, 255) boxShadow=rgba(0, 0, 0, 0.6) 0px 6px 14px 0px)
- [x] hud-strike shows visible focus ring (focus-visible=true outline=0px none rgb(36, 20, 3) boxShadow=rgba(0, 0, 0, 0.6) 0px 6px 14px 0px)
- [ ]  shows visible focus ring (focus-visible=false outline=0px none rgb(238, 242, 255) boxShadow=none)
- [x] hud-gear shows visible focus ring (focus-visible=true outline=0px none rgb(245, 208, 97) boxShadow=rgba(0, 0, 0, 0.6) 0px 6px 14px 0px)
- [x] hud-auto-battle shows visible focus ring (focus-visible=true outline=0px none rgb(94, 234, 212) boxShadow=rgba(0, 0, 0, 0.6) 0px 6px 14px 0px)

### visible focus probe (settings, keyboard Tab): PASS
- [x] set-back shows visible focus ring (focus-visible=true outline=0px none rgb(238, 242, 255) boxShadow=rgb(11, 14, 34) 0px 0px 0px 2px, rgb(56, 189, 248) 0px 0px 0px 4px)
- [x] set-text-size-minus shows visible focus ring (focus-visible=true outline=0px none rgb(245, 208, 97) boxShadow=rgb(11, 14, 34) 0px 0px 0px 2px, rgb(56, 189, 248) 0px 0px 0px 4px)
- [x] set-text-size-plus shows visible focus ring (focus-visible=true outline=0px none rgb(245, 208, 97) boxShadow=rgb(11, 14, 34) 0px 0px 0px 2px, rgb(56, 189, 248) 0px 0px 0px 4px)
- [x] set-toggle-high-contrast shows visible focus ring (focus-visible=true outline=0px none rgb(238, 242, 255) boxShadow=rgb(11, 14, 34) 0px 0px 0px 2px, rgb(56, 189, 248) 0px 0px 0px 4px)
- [x] set-toggle-reduce-motion shows visible focus ring (focus-visible=true outline=0px none rgb(238, 242, 255) boxShadow=rgb(11, 14, 34) 0px 0px 0px 2px, rgb(56, 189, 248) 0px 0px 0px 4px)
- [x] set-toggle-haptics shows visible focus ring (focus-visible=true outline=0px none rgb(238, 242, 255) boxShadow=rgb(11, 14, 34) 0px 0px 0px 2px, rgb(56, 189, 248) 0px 0px 0px 4px)
- [x] set-value-colorblind shows visible focus ring (focus-visible=true outline=0px none rgb(238, 242, 255) boxShadow=rgb(11, 14, 34) 0px 0px 0px 2px, rgb(56, 189, 248) 0px 0px 0px 4px)
- [x] set-toggle-enemy-hp-patterns shows visible focus ring (focus-visible=true outline=0px none rgb(238, 242, 255) boxShadow=rgb(11, 14, 34) 0px 0px 0px 2px, rgb(56, 189, 248) 0px 0px 0px 4px)
- [x] set-value-flash shows visible focus ring (focus-visible=true outline=0px none rgb(238, 242, 255) boxShadow=rgb(11, 14, 34) 0px 0px 0px 2px, rgb(56, 189, 248) 0px 0px 0px 4px)
- [x] set-toggle-one-thumb shows visible focus ring (focus-visible=true outline=0px none rgb(238, 242, 255) boxShadow=rgb(11, 14, 34) 0px 0px 0px 2px, rgb(56, 189, 248) 0px 0px 0px 4px)

## Findings

- **serious/critical** aria-progressbar-name @ idle-combat@390x844: .hud-progress — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ idle-combat@390x844: .hud-enemy-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ idle-combat@390x844: .hud-player-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** label-content-name-mismatch @ idle-combat@390x844: button[data-testid="hud-skill-cleave"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ idle-combat@390x844: button[data-testid="hud-skill-ward"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ idle-combat@390x844: button[data-testid="hud-skill-lance"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ idle-combat@390x844: button[data-testid="hud-skill-inferno"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** aria-progressbar-name @ idle-combat@360x800: .hud-progress — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ idle-combat@360x800: .hud-enemy-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ idle-combat@360x800: .hud-player-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** label-content-name-mismatch @ idle-combat@360x800: button[data-testid="hud-skill-cleave"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ idle-combat@360x800: button[data-testid="hud-skill-ward"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ idle-combat@360x800: button[data-testid="hud-skill-lance"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ idle-combat@360x800: button[data-testid="hud-skill-inferno"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** aria-progressbar-name @ idle-combat@320x568: .hud-progress — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ idle-combat@320x568: .hud-enemy-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ idle-combat@320x568: .hud-player-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** label-content-name-mismatch @ idle-combat@320x568: button[data-testid="hud-skill-cleave"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ idle-combat@320x568: button[data-testid="hud-skill-ward"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ idle-combat@320x568: button[data-testid="hud-skill-lance"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ idle-combat@320x568: button[data-testid="hud-skill-inferno"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** aria-progressbar-name @ active-combat@390x844: .hud-progress — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ active-combat@390x844: .hud-enemy-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ active-combat@390x844: .hud-player-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** label-content-name-mismatch @ active-combat@390x844: button[data-testid="hud-skill-cleave"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ active-combat@390x844: button[data-testid="hud-skill-ward"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ active-combat@390x844: button[data-testid="hud-skill-lance"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ active-combat@390x844: button[data-testid="hud-skill-inferno"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** aria-progressbar-name @ active-combat@360x800: .hud-progress — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ active-combat@360x800: .hud-enemy-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ active-combat@360x800: .hud-player-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** label-content-name-mismatch @ active-combat@360x800: button[data-testid="hud-skill-cleave"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ active-combat@360x800: button[data-testid="hud-skill-ward"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ active-combat@360x800: button[data-testid="hud-skill-lance"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ active-combat@360x800: button[data-testid="hud-skill-inferno"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** aria-progressbar-name @ active-combat@320x568: .hud-progress — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ active-combat@320x568: .hud-enemy-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ active-combat@320x568: .hud-player-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ session-return@390x844: div[data-testid="ret-cap-progress"] — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ session-return@390x844: div[aria-valuetext="2 of 5 waves cleared"] — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ session-return@360x800: div[data-testid="ret-cap-progress"] — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ session-return@360x800: div[aria-valuetext="2 of 5 waves cleared"] — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** scrollable-region-focusable @ session-return@360x800: .hud-sheet-body — Scrollable region must have keyboard access (Fix any of the following:
  Element should have focusable content
  Element should be focusable)
- **serious/critical** aria-progressbar-name @ session-return@320x568: div[data-testid="ret-cap-progress"] — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ session-return@320x568: div[aria-valuetext="2 of 5 waves cleared"] — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** scrollable-region-focusable @ session-return@320x568: .hud-sheet-body — Scrollable region must have keyboard access (Fix any of the following:
  Element should have focusable content
  Element should be focusable)
- **serious/critical** aria-progressbar-name @ onboarding-step2@390x844: .hud-progress — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ onboarding-step2@390x844: .hud-enemy-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ onboarding-step2@390x844: .hud-player-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** label-content-name-mismatch @ onboarding-step2@390x844: button[data-testid="hud-skill-cleave"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ onboarding-step2@390x844: button[data-testid="hud-skill-ward"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ onboarding-step2@390x844: button[data-testid="hud-skill-lance"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ onboarding-step2@390x844: button[data-testid="hud-skill-inferno"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **moderate** landmark-no-duplicate-banner @ onboarding-step2@390x844: .hud-top — Document should not have more than one banner landmark (Fix any of the following:
  Document has more than one banner landmark)
- **moderate** landmark-no-duplicate-contentinfo @ onboarding-step2@390x844: .hud-dock — Document should not have more than one contentinfo landmark (Fix any of the following:
  Document has more than one contentinfo landmark)
- **moderate** landmark-unique @ onboarding-step2@390x844: .hud-top — Landmarks should have a unique role or role/label/title (i.e. accessible name) combination (Fix any of the following:
  The landmark must have a unique aria-label, aria-labelledby, or title to make landmarks distinguishable)
- **moderate** landmark-unique @ onboarding-step2@390x844: .hud-dock — Landmarks should have a unique role or role/label/title (i.e. accessible name) combination (Fix any of the following:
  The landmark must have a unique aria-label, aria-labelledby, or title to make landmarks distinguishable)
- **serious/critical** aria-progressbar-name @ onboarding-step2@360x800: .hud-progress — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ onboarding-step2@360x800: .hud-enemy-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ onboarding-step2@360x800: .hud-player-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** label-content-name-mismatch @ onboarding-step2@360x800: button[data-testid="hud-skill-cleave"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ onboarding-step2@360x800: button[data-testid="hud-skill-ward"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ onboarding-step2@360x800: button[data-testid="hud-skill-lance"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ onboarding-step2@360x800: button[data-testid="hud-skill-inferno"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **moderate** landmark-no-duplicate-banner @ onboarding-step2@360x800: .hud-top — Document should not have more than one banner landmark (Fix any of the following:
  Document has more than one banner landmark)
- **moderate** landmark-no-duplicate-contentinfo @ onboarding-step2@360x800: .hud-dock — Document should not have more than one contentinfo landmark (Fix any of the following:
  Document has more than one contentinfo landmark)
- **moderate** landmark-unique @ onboarding-step2@360x800: .hud-top — Landmarks should have a unique role or role/label/title (i.e. accessible name) combination (Fix any of the following:
  The landmark must have a unique aria-label, aria-labelledby, or title to make landmarks distinguishable)
- **moderate** landmark-unique @ onboarding-step2@360x800: .hud-dock — Landmarks should have a unique role or role/label/title (i.e. accessible name) combination (Fix any of the following:
  The landmark must have a unique aria-label, aria-labelledby, or title to make landmarks distinguishable)
- **serious/critical** aria-progressbar-name @ onboarding-step2@320x568: .hud-progress — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ onboarding-step2@320x568: .hud-enemy-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ onboarding-step2@320x568: .hud-player-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** label-content-name-mismatch @ onboarding-step2@320x568: button[data-testid="hud-skill-cleave"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ onboarding-step2@320x568: button[data-testid="hud-skill-ward"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ onboarding-step2@320x568: button[data-testid="hud-skill-lance"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ onboarding-step2@320x568: button[data-testid="hud-skill-inferno"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **moderate** landmark-no-duplicate-banner @ onboarding-step2@320x568: .hud-top — Document should not have more than one banner landmark (Fix any of the following:
  Document has more than one banner landmark)
- **moderate** landmark-no-duplicate-contentinfo @ onboarding-step2@320x568: .hud-dock — Document should not have more than one contentinfo landmark (Fix any of the following:
  Document has more than one contentinfo landmark)
- **moderate** landmark-unique @ onboarding-step2@320x568: .hud-top — Landmarks should have a unique role or role/label/title (i.e. accessible name) combination (Fix any of the following:
  The landmark must have a unique aria-label, aria-labelledby, or title to make landmarks distinguishable)
- **moderate** landmark-unique @ onboarding-step2@320x568: .hud-dock — Landmarks should have a unique role or role/label/title (i.e. accessible name) combination (Fix any of the following:
  The landmark must have a unique aria-label, aria-labelledby, or title to make landmarks distinguishable)
- **serious/critical** aria-progressbar-name @ variant-large-text@390x844: .hud-progress — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-large-text@390x844: .hud-enemy-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-large-text@390x844: .hud-player-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** label-content-name-mismatch @ variant-large-text@390x844: button[data-testid="hud-skill-cleave"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-large-text@390x844: button[data-testid="hud-skill-ward"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-large-text@390x844: button[data-testid="hud-skill-lance"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-large-text@390x844: button[data-testid="hud-skill-inferno"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** aria-progressbar-name @ variant-large-text@360x800: .hud-progress — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-large-text@360x800: .hud-enemy-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-large-text@360x800: .hud-player-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** label-content-name-mismatch @ variant-large-text@360x800: button[data-testid="hud-skill-cleave"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-large-text@360x800: button[data-testid="hud-skill-ward"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-large-text@360x800: button[data-testid="hud-skill-lance"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-large-text@360x800: button[data-testid="hud-skill-inferno"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** aria-progressbar-name @ variant-large-text@320x568: .hud-progress — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-large-text@320x568: .hud-enemy-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-large-text@320x568: .hud-player-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-colorblind@390x844: .hud-progress — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-colorblind@390x844: .hud-enemy-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-colorblind@390x844: .hud-player-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** label-content-name-mismatch @ variant-colorblind@390x844: button[data-testid="hud-skill-cleave"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-colorblind@390x844: button[data-testid="hud-skill-ward"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-colorblind@390x844: button[data-testid="hud-skill-lance"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-colorblind@390x844: button[data-testid="hud-skill-inferno"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** aria-progressbar-name @ variant-colorblind@360x800: .hud-progress — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-colorblind@360x800: .hud-enemy-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-colorblind@360x800: .hud-player-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** label-content-name-mismatch @ variant-colorblind@360x800: button[data-testid="hud-skill-cleave"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-colorblind@360x800: button[data-testid="hud-skill-ward"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-colorblind@360x800: button[data-testid="hud-skill-lance"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-colorblind@360x800: button[data-testid="hud-skill-inferno"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** aria-progressbar-name @ variant-colorblind@320x568: .hud-progress — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-colorblind@320x568: .hud-enemy-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-colorblind@320x568: .hud-player-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** label-content-name-mismatch @ variant-colorblind@320x568: button[data-testid="hud-skill-cleave"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-colorblind@320x568: button[data-testid="hud-skill-ward"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** aria-progressbar-name @ variant-reduced-motion@390x844: .hud-progress — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-reduced-motion@390x844: .hud-enemy-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-reduced-motion@390x844: .hud-player-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** label-content-name-mismatch @ variant-reduced-motion@390x844: button[data-testid="hud-skill-cleave"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-reduced-motion@390x844: button[data-testid="hud-skill-ward"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-reduced-motion@390x844: button[data-testid="hud-skill-lance"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-reduced-motion@390x844: button[data-testid="hud-skill-inferno"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** aria-progressbar-name @ variant-reduced-motion@360x800: .hud-progress — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-reduced-motion@360x800: .hud-enemy-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-reduced-motion@360x800: .hud-player-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** label-content-name-mismatch @ variant-reduced-motion@360x800: button[data-testid="hud-skill-cleave"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-reduced-motion@360x800: button[data-testid="hud-skill-ward"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-reduced-motion@360x800: button[data-testid="hud-skill-lance"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-reduced-motion@360x800: button[data-testid="hud-skill-inferno"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** aria-progressbar-name @ variant-reduced-motion@320x568: .hud-progress — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-reduced-motion@320x568: .hud-enemy-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-reduced-motion@320x568: .hud-player-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** label-content-name-mismatch @ variant-reduced-motion@320x568: button[data-testid="hud-skill-cleave"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-reduced-motion@320x568: button[data-testid="hud-skill-ward"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-reduced-motion@320x568: button[data-testid="hud-skill-lance"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-reduced-motion@320x568: button[data-testid="hud-skill-inferno"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** aria-progressbar-name @ idle-combat@390x844 bright: .hud-progress — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ idle-combat@390x844 bright: .hud-enemy-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ idle-combat@390x844 bright: .hud-player-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** label-content-name-mismatch @ idle-combat@390x844 bright: button[data-testid="hud-skill-cleave"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ idle-combat@390x844 bright: button[data-testid="hud-skill-ward"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ idle-combat@390x844 bright: button[data-testid="hud-skill-lance"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ idle-combat@390x844 bright: button[data-testid="hud-skill-inferno"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** aria-progressbar-name @ active-combat@390x844 bright: .hud-progress — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ active-combat@390x844 bright: .hud-enemy-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ active-combat@390x844 bright: .hud-player-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** label-content-name-mismatch @ active-combat@390x844 bright: button[data-testid="hud-skill-cleave"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ active-combat@390x844 bright: button[data-testid="hud-skill-ward"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ active-combat@390x844 bright: button[data-testid="hud-skill-lance"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ active-combat@390x844 bright: button[data-testid="hud-skill-inferno"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** aria-progressbar-name @ session-return@390x844 bright: div[data-testid="ret-cap-progress"] — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ session-return@390x844 bright: div[aria-valuetext="2 of 5 waves cleared"] — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-colorblind@390x844 bright: .hud-progress — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-colorblind@390x844 bright: .hud-enemy-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-colorblind@390x844 bright: .hud-player-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** label-content-name-mismatch @ variant-colorblind@390x844 bright: button[data-testid="hud-skill-cleave"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-colorblind@390x844 bright: button[data-testid="hud-skill-ward"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-colorblind@390x844 bright: button[data-testid="hud-skill-lance"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-colorblind@390x844 bright: button[data-testid="hud-skill-inferno"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** aria-progressbar-name @ idle-combat@390x844 forced-colors: .hud-progress — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ idle-combat@390x844 forced-colors: .hud-enemy-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ idle-combat@390x844 forced-colors: .hud-player-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** label-content-name-mismatch @ idle-combat@390x844 forced-colors: button[data-testid="hud-skill-cleave"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ idle-combat@390x844 forced-colors: button[data-testid="hud-skill-ward"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ idle-combat@390x844 forced-colors: button[data-testid="hud-skill-lance"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ idle-combat@390x844 forced-colors: button[data-testid="hud-skill-inferno"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** aria-progressbar-name @ idle-combat@390x844 reduced-motion: .hud-progress — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ idle-combat@390x844 reduced-motion: .hud-enemy-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ idle-combat@390x844 reduced-motion: .hud-player-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** label-content-name-mismatch @ idle-combat@390x844 reduced-motion: button[data-testid="hud-skill-cleave"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ idle-combat@390x844 reduced-motion: button[data-testid="hud-skill-ward"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ idle-combat@390x844 reduced-motion: button[data-testid="hud-skill-lance"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ idle-combat@390x844 reduced-motion: button[data-testid="hud-skill-inferno"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** aria-progressbar-name @ variant-large-text@390x844 forced-colors: .hud-progress — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-large-text@390x844 forced-colors: .hud-enemy-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-large-text@390x844 forced-colors: .hud-player-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** label-content-name-mismatch @ variant-large-text@390x844 forced-colors: button[data-testid="hud-skill-cleave"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-large-text@390x844 forced-colors: button[data-testid="hud-skill-ward"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-large-text@390x844 forced-colors: button[data-testid="hud-skill-lance"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-large-text@390x844 forced-colors: button[data-testid="hud-skill-inferno"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** aria-progressbar-name @ variant-large-text@390x844 reduced-motion: .hud-progress — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-large-text@390x844 reduced-motion: .hud-enemy-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-large-text@390x844 reduced-motion: .hud-player-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** label-content-name-mismatch @ variant-large-text@390x844 reduced-motion: button[data-testid="hud-skill-cleave"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-large-text@390x844 reduced-motion: button[data-testid="hud-skill-ward"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-large-text@390x844 reduced-motion: button[data-testid="hud-skill-lance"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-large-text@390x844 reduced-motion: button[data-testid="hud-skill-inferno"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** aria-progressbar-name @ variant-colorblind@390x844 forced-colors: .hud-progress — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-colorblind@390x844 forced-colors: .hud-enemy-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-colorblind@390x844 forced-colors: .hud-player-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** label-content-name-mismatch @ variant-colorblind@390x844 forced-colors: button[data-testid="hud-skill-cleave"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-colorblind@390x844 forced-colors: button[data-testid="hud-skill-ward"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-colorblind@390x844 forced-colors: button[data-testid="hud-skill-lance"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-colorblind@390x844 forced-colors: button[data-testid="hud-skill-inferno"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** aria-progressbar-name @ variant-colorblind@390x844 reduced-motion: .hud-progress — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-colorblind@390x844 reduced-motion: .hud-enemy-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-colorblind@390x844 reduced-motion: .hud-player-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** label-content-name-mismatch @ variant-colorblind@390x844 reduced-motion: button[data-testid="hud-skill-cleave"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-colorblind@390x844 reduced-motion: button[data-testid="hud-skill-ward"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-colorblind@390x844 reduced-motion: button[data-testid="hud-skill-lance"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-colorblind@390x844 reduced-motion: button[data-testid="hud-skill-inferno"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** aria-progressbar-name @ variant-reduced-motion@390x844 forced-colors: .hud-progress — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-reduced-motion@390x844 forced-colors: .hud-enemy-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-reduced-motion@390x844 forced-colors: .hud-player-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** label-content-name-mismatch @ variant-reduced-motion@390x844 forced-colors: button[data-testid="hud-skill-cleave"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-reduced-motion@390x844 forced-colors: button[data-testid="hud-skill-ward"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-reduced-motion@390x844 forced-colors: button[data-testid="hud-skill-lance"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-reduced-motion@390x844 forced-colors: button[data-testid="hud-skill-inferno"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** aria-progressbar-name @ variant-reduced-motion@390x844 reduced-motion: .hud-progress — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-reduced-motion@390x844 reduced-motion: .hud-enemy-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-reduced-motion@390x844 reduced-motion: .hud-player-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** label-content-name-mismatch @ variant-reduced-motion@390x844 reduced-motion: button[data-testid="hud-skill-cleave"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-reduced-motion@390x844 reduced-motion: button[data-testid="hud-skill-ward"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-reduced-motion@390x844 reduced-motion: button[data-testid="hud-skill-lance"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-reduced-motion@390x844 reduced-motion: button[data-testid="hud-skill-inferno"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** aria-progressbar-name @ variant-large-text@320x568 bright: .hud-progress — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-large-text@320x568 bright: .hud-enemy-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-large-text@320x568 bright: .hud-player-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-colorblind@320x568: .hud-progress — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-colorblind@320x568: .hud-enemy-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-colorblind@320x568: .hud-player-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** label-content-name-mismatch @ variant-colorblind@320x568: button[data-testid="hud-skill-cleave"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-colorblind@320x568: button[data-testid="hud-skill-ward"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** aria-progressbar-name @ variant-reduced-motion@320x568: .hud-progress — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-reduced-motion@320x568: .hud-enemy-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** aria-progressbar-name @ variant-reduced-motion@320x568: .hud-player-bar — ARIA progressbar nodes must have an accessible name (Fix any of the following:
  aria-label attribute does not exist or is empty
  aria-labelledby attribute does not exist, references elements that do not exist or references elements that are empty
  Element has no title attribute)
- **serious/critical** label-content-name-mismatch @ variant-reduced-motion@320x568: button[data-testid="hud-skill-cleave"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-reduced-motion@320x568: button[data-testid="hud-skill-ward"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-reduced-motion@320x568: button[data-testid="hud-skill-lance"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)
- **serious/critical** label-content-name-mismatch @ variant-reduced-motion@320x568: button[data-testid="hud-skill-inferno"] — Elements must have their visible text as part of their accessible name (Fix any of the following:
  Text inside the element is not included in the accessible name)

## Matrix

| scenario | violations | serious/critical | documented | other | incomplete |
|---|---|---|---|---|---|
| idle-combat@390x844 | 2 | 7 | 0 | 0 | 1 |
| idle-combat@360x800 | 2 | 7 | 0 | 0 | 1 |
| idle-combat@320x568 | 2 | 7 | 0 | 0 | 1 |
| active-combat@390x844 | 2 | 7 | 0 | 0 | 1 |
| active-combat@360x800 | 2 | 7 | 0 | 0 | 1 |
| active-combat@320x568 | 1 | 3 | 0 | 0 | 1 |
| session-return@390x844 | 1 | 2 | 0 | 0 | 1 |
| session-return@360x800 | 2 | 3 | 0 | 0 | 1 |
| session-return@320x568 | 2 | 3 | 0 | 0 | 1 |
| settings@390x844 | 0 | 0 | 0 | 0 | 2 |
| settings@360x800 | 0 | 0 | 0 | 0 | 2 |
| settings@320x568 | 0 | 0 | 0 | 0 | 2 |
| onboarding-step2@390x844 | 5 | 7 | 0 | 4 | 1 |
| onboarding-step2@360x800 | 5 | 7 | 0 | 4 | 1 |
| onboarding-step2@320x568 | 5 | 7 | 0 | 4 | 1 |
| variant-large-text@390x844 | 2 | 7 | 0 | 0 | 1 |
| variant-large-text@360x800 | 2 | 7 | 0 | 0 | 1 |
| variant-large-text@320x568 | 1 | 3 | 0 | 0 | 1 |
| variant-colorblind@390x844 | 2 | 7 | 0 | 0 | 1 |
| variant-colorblind@360x800 | 2 | 7 | 0 | 0 | 1 |
| variant-colorblind@320x568 | 2 | 5 | 0 | 0 | 1 |
| variant-reduced-motion@390x844 | 2 | 7 | 0 | 0 | 1 |
| variant-reduced-motion@360x800 | 2 | 7 | 0 | 0 | 1 |
| variant-reduced-motion@320x568 | 2 | 7 | 0 | 0 | 1 |
| idle-combat@390x844 bright | 2 | 7 | 0 | 0 | 1 |
| active-combat@390x844 bright | 2 | 7 | 0 | 0 | 1 |
| settings@390x844 bright | 0 | 0 | 0 | 0 | 2 |
| session-return@390x844 bright | 1 | 2 | 0 | 0 | 1 |
| variant-colorblind@390x844 bright | 2 | 7 | 0 | 0 | 1 |
| idle-combat@390x844 forced-colors | 2 | 7 | 0 | 0 | 1 |
| idle-combat@390x844 reduced-motion | 2 | 7 | 0 | 0 | 1 |
| settings@390x844 forced-colors | 0 | 0 | 0 | 0 | 2 |
| settings@390x844 reduced-motion | 0 | 0 | 0 | 0 | 2 |
| variant-large-text@390x844 forced-colors | 2 | 7 | 0 | 0 | 1 |
| variant-large-text@390x844 reduced-motion | 2 | 7 | 0 | 0 | 1 |
| variant-colorblind@390x844 forced-colors | 2 | 7 | 0 | 0 | 1 |
| variant-colorblind@390x844 reduced-motion | 2 | 7 | 0 | 0 | 1 |
| variant-reduced-motion@390x844 forced-colors | 2 | 7 | 0 | 0 | 1 |
| variant-reduced-motion@390x844 reduced-motion | 2 | 7 | 0 | 0 | 1 |
| variant-large-text@320x568 bright | 1 | 3 | 0 | 0 | 1 |
| variant-colorblind@320x568 | 2 | 5 | 0 | 0 | 1 |
| variant-reduced-motion@320x568 | 2 | 7 | 0 | 0 | 1 |
