# towerrpg survey: stack, CI, hosting and secrets

Status: current as of 2026-12-29 (Phase 2 exit; `origin/main` `8b90fcc`).
Owner: `pm` (lead); drafted by `generalist`.
Scope: `Qwarkster/towerrpg` `origin/main` `8b90fcc` (PRs #1–#24 merged, 0 open PRs).
The authoritative scope is the 2026-12-28 amendment
(`agents/pm/artifacts/towerrpg/towerrpg-phase1-scope-amendment-2026-12-28.md`); where
the 2026-12-27 proposal conflicts with it (hosting, public release, Cloudflare), the
amendment wins. The Phase 1 exit-gate verdict and engine lock are recorded in its §7
(independent review:
`agents/reviewer/artifacts/towerrpg-phase1-exit-gate-review-2026-12-28.md`); the
Phase 2 exit-gate decision (CONDITIONAL PASS) is recorded in its §12.

## Summary

`main` (`8b90fcc`) is TypeScript 5.9 + Vite 6.4 + `three@0.188.0` (MIT) with a
`node:test` suite via `tsx` (169 tests). PRs #1–#24 are merged: the Phase 1 foundation
(Three.js/Vite, the isolated PlayCanvas spike under `spike/playcanvas/`, HUD bridge/shell,
HUD 2.0/2.1, balance simulator, local-service API contract and CI) plus the Phase 2
slices (Tier 1 crypt 3D stage, durable local save service, PWA shell, HUD a11y audit and
fixes, enemy/guardian asset LODs, procedural audio cues, and Tier 1 live-shell acceptance
with performance re-measurement). Phase 1 exited GO-with-conditions on 2026-12-28:
Three.js r188 (`three@0.188.0`, pinned) is recorded as the v1 engine lock in amendment
§7.2, pending web/human confirmation. GitHub Actions runs from `.github/workflows/ci.yml`
on pull requests and pushes to `main` (the towerrpg-only exception has landed; see
`docs/CI.md`), while `npm run test:hud` stays local because it needs Chromium. The local
service runs via `npm start` (`src/server/main.mjs`, `127.0.0.1:8792` by default, durable
file store in `TOWER_RPG_STATE_DIR`, serving the built `dist/`). Hosting scope is the home
LAN plus the human's personal Tailscale only; no public hosting, Cloudflare or domain.

## Stack and repository state

| Ref | State | Evidence |
| --- | --- | --- |
| `origin/main` `8b90fcc` | TypeScript 5.9 + Vite 6.4 + `three@0.188.0`; app shell, HUD bridge/HUD 2.0/2.1, Tier 1 crypt stage, durable local save service (`src/server/`), PWA shell, HUD a11y harness, audio cues, balance simulator, API contract, CI workflow; 169 `node:test` cases; WebGL2 default, `WebGPURenderer` behind `?quality=high&webgpu=1` | `package.json`, `src/`, `test/`, `docs/`, `.github/workflows/ci.yml` |
| PRs #1–#24 (merged) | #1–#10 Phase 1 (Three.js/Vite foundation; PlayCanvas spike; Phase 1 docs; HUD bridge/shell; HUD 2.0; CI workflow; balance simulator; API contract stub; HUD 2.1 combat wiring); #11 Phase 1 docs drift fix; #12–#18 asset optimisation plan, hero/archetype LODs, asset gate and A5 verification docs; #19 durable local save store + shell persistence; #20 PWA shell; #21 Tier 1 enemy/guardian LODs; #22 HUD a11y audit/fixes; #23 procedural audio cues; #24 Tier 1 live-shell acceptance + performance re-measurement | https://github.com/Qwarkster/towerrpg/pulls?q=is%3Apr+is%3Amerged |
| Engine lock | Three.js r188 (`three@0.188.0`, pinned) recorded in amendment §7.2, pending web/human confirmation; PlayCanvas 2.25 remains the credible fallback | `agents/pm/artifacts/towerrpg/towerrpg-phase1-scope-amendment-2026-12-28.md` §7.2 |

The PlayCanvas spike is isolated under `spike/playcanvas/` with its own `package.json`;
it does not affect root `package.json` or root tests.

## Commands

On `main` (`8b90fcc`):

```bash
npm ci            # or npm install
npm test          # node --import tsx --test test/*.test.mjs (169 pass)
npm run typecheck # tsc --noEmit
npm run build     # tsc --noEmit && vite build -> dist/ (+ PWA service-worker injection)
npm start         # local service: durable store + API + built dist/ on 127.0.0.1:8792 (run npm run build first)
npm run dev       # Vite dev server (proxies /api and /healthz to TOWER_RPG_API_URL)
npm run preview   # serve dist/
npm run verify:persistence # scripted check: save/settings/boost state survives reload + service restart
npm run acceptance:tier1   # headless Tier 1 live-shell acceptance + idle-return run
npm run perf:payload       # reproducible first-playable payload arithmetic from dist/
npm run assets:verify      # verify public/assets/manifest.json and LOD artifacts offline
npm run assets:build       # deterministic hero + archetype LOD rebuild + manifest verification (Node 20+)
npm run test:a11y          # axe WCAG 2.2 audit harness
npm run sim:balance    # balance simulator (scripts/balance-sim.mjs)
npm run spike:model    # hero GLB size/compression/chunks
npm run spike:glb      # hero GLB triangles/vertices/textures
npm run spike:browser  # headless Chromium CDP spike run (needs dist/ + Chromium); --throttle adds 4G + 4x CPU
npm run test:hud       # local HUD browser checks; needs Chromium (not in CI)
```

PlayCanvas spike (`spike/playcanvas/`, isolated; does not affect root `package.json` or
root tests):

```bash
cd spike/playcanvas && npm ci
npm run spike -- --profile mobile-4g --asset meshopt --runs 3 --frames 10
npm run optimize-asset                 # rebuild meshopt hero GLB
npm run prepare-asset -- --src <glb>   # copy original package-B GLB for --asset original
npm run serve                          # manual check, binds 127.0.0.1:4173
```

Host caveat: `engines.node` is `>=20`, but this host runs Node 18.19.1 (EBADENGINE
warning only; documented in PR #1 `notes/SPIKE-ENGINE.md:33,106`).

## CI / GitHub Actions status

- Org default (2026-12-02 human directive): Actions is banned org-wide — no workflow
  files, `require_ci: false`, no required status checks; `system/tools/check_actions_policy.py`
  flags any workflow file, `require_ci: true`, Actions enabled, or a required check
  (`org/WORKFLOWS.md:206-208`, `:340-344`).
- Human approved a **towerrpg-only exception** on 2026-12-28 (amendment `:48`, `:74-88`);
  it landed in `Qwarkster/agents#1748` (`0116e28`), adding
  `ACTIONS_EXEMPT_PROJECTS = {"towerrpg"}` to the checker while leaving every other
  project under the ban.
- `.github/workflows/ci.yml` runs on every `pull_request` and every push to `main`: one
  `ci` job on `ubuntu-latest` with Node 20, `permissions: contents: read`, and steps
  `npm ci`, `npm test`, `npm run typecheck`, `npm run build`. No secrets, no deploy.
  See `docs/CI.md`; the Phase 1 audit recorded CI run `52335497855` success.
- `npm run test:hud` stays **local** for now: it needs a local Chromium (`HUD_CHROMIUM`
  or the Playwright cache) and is not part of `npm test`; wiring it into CI is a
  follow-up.
- `merge_policy.require_ci` stays `false` (`system/config/org.json` towerrpg entry), so
  local `npm test` / `npm run build` output in the PR body remains the merge gate
  alongside the CI run; required status checks are not configured.
- GitHub reports `actions/permissions.enabled = true` for the public repo, allowed by
  the exception.
- `main` is protected; `c26f7d0` (the bootstrap scaffold) is the only direct commit.
  All work is on `agent/<agent>/<task>` branches and lands by PR; only `pm` merges
  (`AGENTS.md`, `notes/INTAKE.md`). PRs #1–#24 are merged as of `8b90fcc`.
- `implementer` owns any `README.md` / `AGENTS.md` CI wording change.

## Hosting scope

- Audience: home LAN plus the human's own personal Tailscale access; **nothing public**
  (amendment `:17-19`, `:42`).
- Phase 3 target is the existing Linux home host as an always-on `systemd` user service
  with a local Node/TypeScript service and local persistent store; no Cloudflare
  Workers/D1/R2/Pages, no domain or public DNS unless later requested (amendment `:43`,
  `:53-56`, `:101-108`).
- Home host **not yet joined to the tailnet** as of the 2026-12-22 check
  (`agents/docs/tailscale-runbook.md:8`). `tailscale up`/`serve`/ACL changes are
  human-only; agents may run the read-only checks in the runbook (`:36`, `:73`). Do not
  claim Tailscale reachability you cannot verify.
- PWA caveat: service workers/install need a secure context; the shipped PWA shell degrades
  with a LAN-HTTP notice when not secure (amendment `:57-60`, `docs/PWA.md`).
- The local service exists: `npm start` (`src/server/main.mjs`) binds `127.0.0.1:8792` by
  default, persists durable state (`state.json`) under `TOWER_RPG_STATE_DIR` (default
  `./.towerrpg-state`) and serves the built `dist/`. The always-on Phase 3 systemd service
  on the home host is not deployed yet.

## Secrets and environment

- `.env.example` documents the variables (currently commented `LOG_LEVEL`, `API_TOKEN`);
  copy to `.env` for local runs. `.env` and `*.pem` are gitignored.
- Real values live in the org's `copilot.env` or the host environment; never commit
  credentials, never print secret values (`tailscale-runbook.md:37`), and do not edit
  `copilot.env` from a run (`AGENTS.md` Secrets).
- No committed secrets are needed for the app, local service or spikes; `.env` is optional
  for local configuration overrides.

## Key references

| Topic | Path |
| --- | --- |
| Intake (what/why/policy) | `notes/INTAKE.md` |
| CI workflow and policy exception | `.github/workflows/ci.yml`, `docs/CI.md` |
| Phase 1 device matrix | `notes/PHASE1-DEVICE-MATRIX.md` |
| Three.js spike | `notes/SPIKE-ENGINE.md` |
| PlayCanvas spike | `notes/SPIKE-ENGINE-PLAYCANVAS.md` |
| Phase 1 exit-gate decision record (§7 verdict, §7.2 engine lock) | `agents/pm/artifacts/towerrpg/towerrpg-phase1-scope-amendment-2026-12-28.md` |
| Independent Phase 1 exit-gate review | `agents/reviewer/artifacts/towerrpg-phase1-exit-gate-review-2026-12-28.md` |
| Authoritative scope amendment (P1 table `:117-126`, exit gate `:128-138`) | `agents/pm/artifacts/towerrpg/towerrpg-phase1-scope-amendment-2026-12-28.md` |
| Proposal (A3-A5 `:34-36`, §2.5 budgets `:257-276`, §3.1 engines) | `agents/generalist/artifacts/towerrpg-proposal/towerrpg-proposal.md` |
| Tailscale runbook | `agents/docs/tailscale-runbook.md` |
| Org Actions policy + checker | `agents/org/WORKFLOWS.md`, `agents/system/tools/check_actions_policy.py` |

## Limits and follow-ups

- Keep commands current as further PRs land (`implementer` owns `README.md`/`AGENTS.md`
  alignment).
- Engine lock is recorded as Three.js r188 (`three@0.188.0`, pinned) in amendment §7.2,
  pending web/human confirmation; PlayCanvas 2.25 remains the fallback.
- `test:hud` is not run in CI yet (needs Chromium); add it as a follow-up.
- The local service (`npm start`) exists; the always-on Phase 3 systemd/Tailscale
  deployment remains open (home host tailnet join, amendment §5).
- Phase 1 exited GO-with-conditions and Phase 2 exited CONDITIONAL PASS (amendment §12);
  physical 2 Android + 2 iPhone measurements remain pending and A3/thermal/memory stay
  unverified if devices are absent — see `notes/PHASE1-DEVICE-MATRIX.md` and amendment
  §7.3/§12.3.
