# CI

`.github/workflows/ci.yml` runs on every pull request and every push to `main`.

## What runs in CI

One `ci` job on `ubuntu-latest` with Node 20 and `permissions: contents: read`:

1. `actions/checkout@v4`
2. `actions/setup-node@v4` (`node-version: 20`, `cache: npm`)
3. `npm ci`
4. `npm test` (includes `test/assets-gate.test.mjs`: offline manifest/hash/LOD/decoder gate)
5. `npm run typecheck`
6. `npm run build`

No secrets and no deploy step. `merge_policy.require_ci` stays `false`; local
`npm test` / `npm run build` evidence in the PR body remains the merge gate
alongside the CI run.

## What stays local

- `npm run test:hud` (`scripts/hud-check.mjs`) needs a local Chromium
  (`HUD_CHROMIUM` or the Playwright cache) and Vite dev mode, so it is not part
  of `npm test` or CI yet. Wiring it into Actions (with Chromium install) is a
  follow-up.
- `npm run spike:*` and the isolated `spike/playcanvas/` measurements stay
  manual/reproducible commands.

## Policy exception

GitHub Actions is banned org-wide by default; `Qwarkster/towerrpg` is the only
project in `ACTIONS_EXEMPT_PROJECTS` (landed in `Qwarkster/agents#1748`).
`agents/system/tools/check_actions_policy.py` exempts towerrpg and still flags
other projects.
