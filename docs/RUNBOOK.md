# TowerRPG home-host runbook: day-2 operations, quarantine and incidents

Status: current (Phase 3 slice 1). Owner: implementer. Date: 2026-12-29.
Install, release, rollback and LAN/Tailscale access steps live in `docs/DEPLOY.md`.
This page covers routine operation, health checks, corrupt-store recovery and incidents.

## Summary

- Day-2 control is `systemctl --user` for `towerrpg.service` and
  `towerrpg-health.timer`; logs are in the user journal; state is
  `~/.local/share/towerrpg/state.json` (0600, never edit while running).
- `/healthz` is the health source of truth; `scripts/health-probe.mjs` alerts after 2
  consecutive failures and records state in `~/.local/share/towerrpg/health-probe.json`.
- Corrupt state is quarantined (never overwritten) and the service starts fresh; restore
  from backup only with the service stopped. Backup/restore automation and org alert
  delivery are gated Phase 3 slice 2.

## Day-2 commands

```bash
systemctl --user status towerrpg
systemctl --user start towerrpg
systemctl --user stop towerrpg
systemctl --user restart towerrpg
journalctl --user -u towerrpg -f                  # follow service logs
journalctl --user -u towerrpg -n 100 --no-pager   # recent service logs
journalctl --user -u towerrpg-health -n 50 --no-pager
curl -fsS http://127.0.0.1:8788/healthz
```

The service closes on SIGTERM/SIGINT (unit `Restart=on-failure`, `RestartSec=5`).
`loginctl enable-linger "$USER"` is what keeps the user manager and service running after
logout and across reboots; verify `loginctl show-user "$USER" -p Linger` shows `yes`.

## Health probe and alert state

```bash
# One-shot strict probe (exit 1 on the first failure):
node ~/towerrpg/scripts/health-probe.mjs --url http://127.0.0.1:8788/healthz \
  --state-file ~/.local/share/towerrpg/health-probe.json --fail-threshold 1
# Timer-driven probe defaults (exit 1 after 2 consecutive failures):
node ~/towerrpg/scripts/health-probe.mjs --url http://127.0.0.1:8788/healthz \
  --state-file ~/.local/share/towerrpg/health-probe.json --fail-threshold 2
```

`towerrpg-health.timer` runs `towerrpg-health.service` every 60s using the same URL and
state file. Each run prints one JSON line to stdout and writes the state file; an alert
logs `[towerrpg:health] ALERT ...` to stderr (visible via `journalctl --user -u
towerrpg-health`) and exits 1, marking the one-shot unit failed. A healthy run resets
`consecutiveFailures` to 0. Alert routing to the org inbox/journal is Phase 3 slice 2.

## Corrupt-store quarantine recovery

Symptom: journal shows `[towerrpg:state] corrupt state quarantined to ...` or
`[towerrpg] corrupt state recovered; quarantined ...`. The bad `state.json` is preserved
as `state.json.corrupt-<timestamp>[-n]`; the service starts with an empty store and the
next mutation writes a fresh `state.json`. Clients with old tokens get 401 and the shell
creates a new guest.

1. `systemctl --user status towerrpg` and `journalctl --user -u towerrpg -n 100 --no-pager`
   to read the validation error.
2. Stop the service (`systemctl --user stop towerrpg`) and copy the `state.json.corrupt-*`
   file and the current `state.json` somewhere outside the state dir before changing
   anything.
3. Fresh start: `systemctl --user start towerrpg`; confirm `/healthz` is 200 and the
   journal logs no new quarantine line.
4. Restore from known-good state (manual until slice-2 backup/restore lands): with the
   service stopped, place the valid backup at `~/.local/share/towerrpg/state.json`
   (owner user, mode 0600, `schemaVersion` 1), remove/rename the invalid file, start the
   service, then verify `/healthz` and `GET /api/save` with a known token. Sessions
   created after the backup's timestamp are absent, so those clients re-create guests.
5. Keep quarantine files until the cause is understood; never edit `state.json` in place
   while the service is running.

## Incident steps

- **Unhealthy `/healthz` (503)**: check `journalctl --user -u towerrpg -n 100 --no-pager`
  and the `disk_free_mb` value. If disk is below 100 MiB, free space on the state
  filesystem, restart the service and confirm 200. A failed persist returns 500 and may
  leave memory ahead of disk; restart reloads the last persisted state and clients
  reconcile with `GET /api/save` (claim/boost retries with the same idempotency key are
  safe).
- **Service not running**: `systemctl --user status towerrpg`; if the user manager is
  unavailable (e.g. missing linger after reboot), run `loginctl enable-linger "$USER"`,
  then `systemctl --user daemon-reload && systemctl --user start towerrpg`.
- **Port 8788 in use**: `ss -ltnp | grep :8788`; stop the conflicting process or set
  `TOWER_RPG_PORT` in `~/.config/towerrpg/towerrpg.env`, then restart (update the
  Tailscale serve target if used).
- **Bad release**: rollback via `docs/DEPLOY.md` (`git checkout` prior tag/commit,
  `npm ci && npm run build`, refresh `TOWER_RPG_RELEASE`, `systemctl --user restart
  towerrpg`). State remains in `~/.local/share/towerrpg`; verify `/healthz` and a known
  guest token.
- **Quarantine after restart**: follow quarantine recovery above; keep the
  `state.json.corrupt-*` file as evidence.
- **Tailscale/LAN unreachable**: check `systemctl --user status towerrpg` and
  `ss -ltnp | grep :8788` first. Tailscale enrollment, `tailscale serve` and firewalls are
  human/operator steps; do not claim tailnet reachability without running the read-only
  `tailscale status` / `tailscale ping` checks.

## Backup/restore (pointer)

Automated backup/restore drill and alert delivery are queued as Phase 3 slice 2, gated on
this slice. Until then: stop the service, copy `state.json` (mode 0600) to a safe
location, and restart; restore by stopping the service and copying the file back. Never
copy state into the repo (state dir is gitignored, never commit it).

## Limits

- Single-process durable JSON store; no multi-writer locking, no backup rotation yet.
- Rate limits reset on restart; behind `tailscale serve` tailnet clients share the
  loopback `guestCreate` bucket (10/min).
- The live host install/linger/Tailscale steps are human/operator actions; repo evidence
  is `npm test`, `npm run verify:deploy`, `npm run soak:lan` and `systemd-analyze verify`.
