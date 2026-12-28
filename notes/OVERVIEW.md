# towerrpg first survey: stack, CI, hosting and secrets

Status: current as of 2026-12-28 (Phase 1). Owner: `pm` (lead); drafted by `generalist`.
Scope: `Qwarkster/towerrpg` `origin/main` `c26f7d0` plus open Phase 1 PRs #1 and #2 as
read on 2026-12-28. The authoritative scope is the 2026-12-28 amendment
(`agents/pm/artifacts/towerrpg/towerrpg-phase1-scope-amendment-2026-12-28.md`); where
the 2026-12-27 proposal conflicts with it (hosting, public release, Cloudflare), the
amendment wins.

## Summary

`main` is still the dependency-free Node scaffold (`c26f7d0`). Phase 1a PR #1 (open)
converts it to TypeScript + Vite 6 + `three@0.188.0` with a `node:test` suite and a
Three.js spike harness; Phase 1b PR #2 (open) adds an isolated PlayCanvas spike under
`spike/playcanvas/`. GitHub Actions now runs from `.github/workflows/ci.yml` on pull
requests and pushes to `main` (the towerrpg-only exception has landed), while
`npm run test:hud` stays local because it needs Chromium. Hosting scope is the home LAN
plus the human's personal Tailscale only; no public hosting, Cloudflare or domain.

## Stack and repository state

| Ref | State | Evidence |
| --- | --- | --- |
| `origin/main` `c26f7d0` | Bootstrap scaffold: ESM JavaScript, no dependencies, `src/index.js`, `test/smoke.test.js` | `package.json`, `test/smoke.test.js` |
| PR #1 `agent/implementer/phase1-foundation` | TypeScript 5.9 + Vite 6.4 + `three@0.188.0` (MIT); WebGL2 default, `WebGPURenderer` behind `?quality=high&webgpu=1`; `tsx` + `node:test`; budgets in `src/game/budget/budgets.ts`; Three.js spike harness | https://github.com/Qwarkster/towerrpg/pull/1 ; `notes/SPIKE-ENGINE.md` (PR #1) |
| PR #2 `agent/generalist/phase1-playcanvas-spike` | Isolated PlayCanvas 2.25.0 spike under `spike/playcanvas/` with its own `package.json`; root files unchanged | https://github.com/Qwarkster/towerrpg/pull/2 ; `notes/SPIKE-ENGINE-PLAYCANVAS.md` (PR #2) |
| This PR (`agent/generalist/phase1-docs`) | Docs only: `notes/OVERVIEW.md`, `notes/PHASE1-DEVICE-MATRIX.md` | this PR |

The engine is not locked: Three.js r188 is the advised default, PlayCanvas the runner-up
(proposal §3.1 lines 315-331; amendment §5 item 1).

## Commands

On `main` (scaffold only, no install step):

```bash
npm test          # node --test test/
npm start         # node src/index.js
```

Once PR #1 lands (also run these against its branch now):

```bash
npm install       # or npm ci
npm test          # node --import tsx --test test/*.test.mjs (16 pass on PR #1)
npm run typecheck # tsc --noEmit
npm run build     # tsc --noEmit && vite build -> dist/
npm run dev       # Vite dev server
npm run preview   # serve dist/
npm run spike:model    # hero GLB size/compression/chunks
npm run spike:glb      # hero GLB triangles/vertices/textures
npm run spike:browser  # headless Chromium CDP spike run (needs dist/ + Chromium); --throttle adds 4G + 4x CPU
```

PlayCanvas spike (PR #2, isolated; does not affect root `package.json` or root tests):

```bash
cd spike/playcanvas && npm ci
npm run spike -- --profile mobile-4g --asset meshopt --runs 3 --frames 10
npm run optimize-asset                 # rebuild meshopt hero GLB
npm run prepare-asset -- --src <glb>   # copy original package-B GLB for --asset original
npm run serve                          # manual check, binds 127.0.0.1:4173
```

Host caveat: `engines.node` is `>=20`, but this host runs Node 18.19.1 (EBADENGINE
warning only; documented in PR #1 `notes/SPIKE-ENGINE.md:33,105`).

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
- `npm run test:hud` stays **local** for now: it needs a local Chromium (`HUD_CHROMIUM`
  or the Playwright cache) and is not part of `npm test`; wiring it into CI is a
  follow-up.
- `merge_policy.require_ci` stays `false` (`system/config/org.json` towerrpg entry), so
  local `npm test` / `npm run build` output in the PR body remains the merge gate
  alongside the CI run; required status checks are not configured.
- GitHub reports `actions/permissions.enabled = true` for the public repo, allowed by
  the exception.
- `main` is protected; `c26f7d0` is the only direct commit. All work is on
  `agent/<agent>/<task>` branches and lands by PR; only `pm` merges (`AGENTS.md`,
  `notes/INTAKE.md`).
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
- PWA caveat: service workers/install need a secure context; LAN HTTP vs Tailscale HTTPS
  (`tailscale serve`) is being verified by `researcher` P1-G before Phase 2 PWA work
  (amendment `:57-60`). No deployment or service exists yet.

## Secrets and environment

- `.env.example` documents the variables (currently commented `LOG_LEVEL`, `API_TOKEN`);
  copy to `.env` for local runs. `.env` and `*.pem` are gitignored.
- Real values live in the org's `copilot.env` or the host environment; never commit
  credentials, never print secret values (`tailscale-runbook.md:37`), and do not edit
  `copilot.env` from a run (`AGENTS.md` Secrets).
- No secrets are needed for the current scaffold or the Phase 1 spikes.

## Key references

| Topic | Path |
| --- | --- |
| Intake (what/why/policy) | `notes/INTAKE.md` |
| Phase 1 device matrix | `notes/PHASE1-DEVICE-MATRIX.md` (this PR) |
| Three.js spike | `notes/SPIKE-ENGINE.md` (PR #1) |
| PlayCanvas spike | `notes/SPIKE-ENGINE-PLAYCANVAS.md` (PR #2) |
| Authoritative scope amendment (P1 table `:117-126`, exit gate `:128-138`) | `agents/pm/artifacts/towerrpg/towerrpg-phase1-scope-amendment-2026-12-28.md` |
| Proposal (A3-A5 `:34-36`, §2.5 budgets `:257-276`, §3.1 engines) | `agents/generalist/artifacts/towerrpg-proposal/towerrpg-proposal.md` |
| Tailscale runbook | `agents/docs/tailscale-runbook.md` |
| Org Actions policy + checker | `agents/org/WORKFLOWS.md`, `agents/system/tools/check_actions_policy.py` |

## Limits and follow-ups

- Written before PRs #1/#2 merge; keep commands current when they land (`implementer`
  owns `README.md`/`AGENTS.md` alignment).
- `test:hud` is not run in CI yet (needs Chromium); add it as a follow-up.
- Hosting facts are the accepted plan, not a running service; Tailscale join and PWA
  secure-context behaviour remain open (amendment §5).
- No physical-device numbers yet — see `notes/PHASE1-DEVICE-MATRIX.md`.
