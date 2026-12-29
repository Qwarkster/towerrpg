# Home-host deployment: systemd user service, LAN/Tailscale, release and rollback

Status: current (Phase 3 slice 1), implemented in repo only. Owner: implementer. Date: 2026-12-29.
Scope: always-on TowerRPG service on the existing Linux home host, replacing Cloudflare.
No public hosting, no 10k-DAU load test. The live host install, `loginctl enable-linger`
and Tailscale enrollment are operator/human steps; this slice ships versioned files,
scripts, tests and the runbook (`docs/RUNBOOK.md`) only.

## Summary

- `deploy/systemd/towerrpg.service` is a systemd user unit that runs the built app from
  `~/towerrpg` (`node --import tsx src/server/main.mjs`) with `TOWER_RPG_HOST=0.0.0.0`,
  `TOWER_RPG_PORT=8788`, state in `~/.local/share/towerrpg`, `dist/` served on the same
  origin and `TOWER_RPG_RELEASE` reported by `GET /healthz`.
- Default storage stays the durable JSON store (`state.json`, atomic temp+fsync+rename,
  quarantine on corruption, SHA-256 token hashes only); decision recorded in
  `docs/API-CONTRACT.md` section 6 and `notes/SAVE-PERSISTENCE.md`.
- Access is LAN plain HTTP (`http://<lan-ip>:8788`) plus, after human-only Tailscale
  enrollment, the canonical HTTPS PWA origin via `tailscale serve`.

## Host layout and prerequisites

- Dedicated checkout `~/towerrpg` (do not deploy from the org's shared worktree);
  Node 18.19.1 (host) or Node 20+ (CI/engines), `npm ci`, then `npm run build` -> `dist/`.
  The unit calls `/usr/bin/env node`, so `node` must be on the systemd user PATH
  (`/usr/bin/node` on the host).
- Durable state directory `~/.local/share/towerrpg/` (mode 0700; `state.json` is 0600 and
  never committed). It survives releases and git checkouts; never `git clean` it.
- Unit install directory `~/.config/systemd/user/`; optional overrides in
  `~/.config/towerrpg/towerrpg.env` (mode 0600, template in `deploy/towerrpg.env.example`).
- Health probe runs via `deploy/systemd/towerrpg-health.timer` +
  `towerrpg-health.service` (`scripts/health-probe.mjs`, every 60s). Results land in
  `journalctl --user -u towerrpg-health`; alert delivery to the org inbox/journal is
  refined in gated Phase 3 slice 2.

## Install (operator, once)

```bash
git clone https://github.com/Qwarkster/towerrpg.git ~/towerrpg
cd ~/towerrpg
git checkout <tag-or-commit>
npm ci
npm run build

install -d -m 0700 ~/.local/share/towerrpg ~/.config/towerrpg
install -d -m 0755 ~/.config/systemd/user
install -m 0644 ~/towerrpg/deploy/systemd/towerrpg.service \
  ~/towerrpg/deploy/systemd/towerrpg-health.service \
  ~/towerrpg/deploy/systemd/towerrpg-health.timer ~/.config/systemd/user/
printf 'TOWER_RPG_RELEASE=%s\n' \
  "$(git --git-dir="$HOME/towerrpg/.git" describe --always --tags --dirty)" \
  > ~/.config/towerrpg/towerrpg.env
chmod 0600 ~/.config/towerrpg/towerrpg.env

# Human/operator step (needs privilege/polkit): keep the user manager and service
# running at boot without a login session. Verify with the next line.
loginctl enable-linger "$USER"
loginctl show-user "$USER" -p Linger

systemctl --user daemon-reload
systemctl --user enable --now towerrpg.service
systemctl --user enable --now towerrpg-health.timer
curl -fsS http://127.0.0.1:8788/healthz
```

Expected `/healthz`: HTTP 200 with `status:"ok"`, `db:"ok"`, `disk_free_mb >= 100` and
`release` equal to the env-file marker. `TOWER_RPG_HOST=0.0.0.0` binds the LAN interface;
`tailscale serve` proxies `http://127.0.0.1:8788` on the same listener. The unit sets
`Restart=on-failure`, `RestartSec=5` and `WantedBy=default.target`; `~/.config/towerrpg/towerrpg.env`
overrides `Environment=` values (EnvironmentFile precedence), but not `ExecStart`.

## Release and rollback

Release (prior tag/commit stays in git history; state is untouched):

```bash
git -C ~/towerrpg fetch --tags origin
git -C ~/towerrpg checkout <tag-or-commit>
(cd ~/towerrpg && npm ci && npm run build)
printf 'TOWER_RPG_RELEASE=%s\n' \
  "$(git --git-dir="$HOME/towerrpg/.git" describe --always --tags --dirty)" \
  > ~/.config/towerrpg/towerrpg.env
systemctl --user restart towerrpg
curl -fsS http://127.0.0.1:8788/healthz
```

Rollback to a prior commit/tag and rebuild:

```bash
git -C ~/towerrpg checkout <previous-tag-or-commit>
(cd ~/towerrpg && npm ci && npm run build)
printf 'TOWER_RPG_RELEASE=%s\n' \
  "$(git --git-dir="$HOME/towerrpg/.git" describe --always --tags --dirty)" \
  > ~/.config/towerrpg/towerrpg.env
systemctl --user restart towerrpg
curl -fsS http://127.0.0.1:8788/healthz
```

Unit-file changes need `systemctl --user daemon-reload` before `restart`. Rollback relies
on the state schema staying compatible (`schemaVersion` 1 today); do not restore a state
file written by a newer schema onto an older build. Take a copy of `state.json` while the
service is stopped before a risky release; backup/restore automation is Phase 3 slice 2.

## LAN and Tailscale access

- LAN: `http://<lan-ip>:8788` (find the IP with `hostname -I`). Plain HTTP is a degraded
  origin: WebGL2 and IndexedDB work, but service workers/PWA install require a secure
  context (see `docs/PWA.md`). If the host firewall is active, the operator allows TCP
  8788 from the home LAN only; do not port-forward to the internet.
- Tailscale (human-only, not required for this slice): the human enrolls the home host and
  runs `tailscale serve --bg http://127.0.0.1:8788`, then `tailscale serve status`; the
  canonical HTTPS PWA origin is `https://<host>.<tailnet>.ts.net`. Enrollment was still
  pending at the 2026-12-22 org check, so do not claim reachability until verified.
- LAN HTTP and the Tailscale HTTPS origin are different browser origins (separate guest
  profiles/localStorage); auth uses only the bearer token, never forwarded/Tailscale
  headers (`docs/API-CONTRACT.md` section 1). No Funnel or public hostname.

## Storage decision (Phase 3 slice 1)

Keep the durable JSON store (`src/server/store.ts`): one household, single process,
synchronous atomic writes with fsync+rename, strict load validation and corrupt-file
quarantine already tested; the home host runs Node 18.19.1 and `node:sqlite` requires
Node 22.5+/a dependency. SQLite is not adopted. Any future store must preserve SHA-256
token hashes only, server-issued timestamps, monotonic `serverSequence`, idempotency
uniqueness/replay and telemetry bounds. Full rationale: `docs/API-CONTRACT.md` section 6
and `notes/SAVE-PERSISTENCE.md`.

## Health and verification

- `GET /healthz` (public, no secrets) returns `{status, version, release, db,
  disk_free_mb}`: 200 when `db == "ok"` and `disk_free_mb >= 100`, otherwise 503 with
  `status:"degraded"` (`docs/API-CONTRACT.md` section 5.1). Manual:
  `curl -fsS http://127.0.0.1:8788/healthz`.
- Repo verification (from the checkout, after `npm run build`):

```bash
npm test
npm run typecheck
npm run build
npm run verify:deploy    # /healthz 200 + built dist/ + SHA-256-only state + SIGTERM
npm run soak:lan         # bounded concurrent clients + restart persistence
node scripts/soak-lan.mjs --clients 8 --duration-ms 3000   # optional larger evidence
systemd-analyze verify deploy/systemd/towerrpg.service \
  deploy/systemd/towerrpg-health.service deploy/systemd/towerrpg-health.timer
```

- Day-2 operations, logs, quarantine recovery and incident steps: `docs/RUNBOOK.md`.

## Limits and follow-ups

- Phase 3 slice 2 (gated on this slice): backup/restore drill + automated alerting path to
  the org inbox/journal; until then backup is a manual copy of `state.json` while stopped.
- Tailscale enrollment, `tailscale serve`, firewall and `loginctl enable-linger` are
  human/operator steps not executed in this slice; the home host was not enrolled at the
  last org check.
- Rate limits reset on service restart (contract behavior); behind `tailscale serve` all
  tailnet clients share the loopback `guestCreate` bucket (10/min), while per-profile
  save/claim/boost buckets are keyed by profile id.
