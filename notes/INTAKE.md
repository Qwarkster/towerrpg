# towerrpg — intake

## What

TowerRPG: a browser-served, mobile-first 3D idle/semi-interactive RPG set in a tower, dungeon, cave or mountain (Three.js + TypeScript + Vite).

## Why

Requested by the human through the org's `[PROJECT] new` workflow.

## Stack

Node.js 20+, TypeScript 5.9 + Vite 6.4 + `three@0.188.0` (MIT), `node:test` via `tsx`
(with `jsdom`, `playwright-core`, `ws` dev dependencies for tests/HUD checks).

## Policy

- Repo: `Qwarkster/towerrpg` (public), default branch `main`.
- Lead: `pm`. Contributors: `main`, `implementer`, `reviewer`, `generalist`, `frontend`,
  `ops`, `researcher`.
- Merge policy: `require_ci: false` in `system/config/org.json` (CI runs advisory until
  changed), lead approval not required.
- The scaffold commit is the only commit made directly on `main`; everything after
  goes through `agent/<agent>/<task>` branches and pull requests.

## Secrets

None committed. `.env.example` lists the variables; real values live in `copilot.env`
or the host environment.

## Next

First task: a read-only survey that writes `notes/OVERVIEW.md` (build/test commands,
CI, secrets) and proposes the first feature.
