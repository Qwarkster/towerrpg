# TowerRPG home-host runbook: day-2 operations, quarantine and incidents

Status: current (Phase 3 slice 1 + slice 2 backup/alerting). Owner: implementer. Date: 2026-12-29.
Install, release, rollback and LAN/Tailscale access steps live in `docs/DEPLOY.md`.
This page covers routine operation, health checks, backups, restore, quarantine and incidents.

## Summary

- Day-2 control is `systemctl --user` for `towerrpg.service`,
  `towerrpg-health.timer`, `towerrpg-backup.timer` and `towerrpg-restore-drill.timer`;
  logs are in the user journal; state is `~/.local/share/towerrpg/state.json` (0600, never
  edit while running).
- `/healthz` is the health source of truth; `scripts/health-probe.mjs` alerts after 2
  consecutive failures, records state in `~/.local/share/towerrpg/health-probe.json` and
  writes alert records to `~/.local/share/towerrpg/alerts/` and `alerts.jsonl` (org
  inbox/journal path via `TOWER_RPG_ALERT_JOURNAL` or `TOWER_RPG_ALERT_COMMAND`).
- Phase 3 slice 2 adds the nightly encrypted backup (AES-256-GCM + scrypt) to a primary
  directory plus a second location, 14-archive retention, key rotation, the timed
  backup/restore drill (`docs/acceptance/restore-drill.json`) and failure alerting.
- Corrupt state is quarantined (never overwritten) and the service starts fresh; restore
  from an encrypted backup only with the service stopped (steps below).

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
`consecutiveFailures` to 0.

On an alert the probe also records/raises the incident outside journald (Phase 3 slice 2):

- writes `~/.local/share/towerrpg/alerts/health-alert-<timestamp>.json` (mode 0600);
- appends one JSON line to `~/.local/share/towerrpg/alerts.jsonl` (`TOWER_RPG_ALERT_JOURNAL`;
  set it to the org inbox/journal spool path, e.g.
  `TOWER_RPG_ALERT_JOURNAL=/home/<user>/agents/inbox/towerrpg-health-alerts.jsonl`);
- runs `TOWER_RPG_ALERT_COMMAND` (or `--alert-command`) if set, with the alert JSON on
  stdin and in `TOWER_RPG_ALERT_JSON`, for an org hook that queues mail/journal entries.
  Example org hook:
  `TOWER_RPG_ALERT_COMMAND='cat >> /home/<user>/agents/inbox/towerrpg-alerts.jsonl'`
  (or a script calling `agentsctl send`); `TOWER_RPG_ALERT_JOURNAL` may itself point at
  the org inbox/journal spool path, so the alert lands in both places when both are set.

`towerrpg-health.service` sets `TOWER_RPG_ALERT_DIR=%h/.local/share/towerrpg/alerts` and
`TOWER_RPG_ALERT_JOURNAL=%h/.local/share/towerrpg/alerts.jsonl`; override them (absolute
paths) or the hook command in `~/.config/towerrpg/towerrpg.env` (loaded via
`EnvironmentFile=-%h/.config/towerrpg/towerrpg.env`). Backup and restore-drill failures
write into the same `alerts/` + `alerts.jsonl` spool with kinds `backup` and
`restore-drill`.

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

- **Unhealthy `/healthz` (503)**: check `journalctl --user -u towerrpg -n 100 --no-pager`,
  the alert record in `alerts.jsonl`/`alerts/` and the `disk_free_mb` value. If disk is
  below 100 MiB, free space on the state filesystem, restart the service and confirm 200.
  A failed persist returns 500 and may leave memory ahead of disk; restart reloads the
  last persisted state and clients reconcile with `GET /api/save` (claim/boost retries with
  the same idempotency key are safe).
- **Backup failed or second location missing**: read
  `journalctl --user -u towerrpg-backup -n 50 --no-pager` and
  `~/.local/share/towerrpg/alerts.jsonl`; check the secondary mount is mounted and
  writable, free space on both filesystems, and that `~/.config/towerrpg/backup.key` exists
  (0600). Re-run `systemctl --user start towerrpg-backup.service` (or
  `npm run backup:state`) and confirm the JSON output has `"secondaryVerified": true`.
  Never disable the timer to silence an alert.
- **Restore drill failed**: read `journalctl --user -u towerrpg-restore-drill -n 50
  --no-pager` and the alert record; run `npm run backup:verify -- --archive <file>
  --key-file ~/.config/towerrpg/backup.key` and `npm run backup:drill -- --archive <file>
  --key-file ~/.config/towerrpg/backup.key --keep-scratch` to inspect the scratch state.
  If the key was rotated recently, check whether the archive still uses the old key.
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

## Backup, encryption and restore (Phase 3 slice 2)

Nightly backup is `deploy/systemd/towerrpg-backup.timer` ->
`towerrpg-backup.service` (`scripts/backup-state.mjs backup`). Manual commands (run from
`~/towerrpg`):

| Command | Purpose |
| --- | --- |
| `npm run backup:init-key` | generate the 32-byte key at `~/.config/towerrpg/backup.key` (0600) |
| `npm run backup:state` | snapshot, encrypt, copy to second location, prune |
| `npm run backup:verify -- --archive <file>` | decrypt and validate one archive |
| `npm run backup:restore -- --archive <file> --out <stateDir> [--force]` | restore into a stopped state dir |
| `npm run backup:rekey -- --old-key-file <old> --new-key-file <new>` | re-encrypt all archives to a new key |
| `npm run backup:drill [-- --latest]` | timed restore drill into a scratch dir |

- **Schedule**: nightly at 03:30 local time with `RandomizedDelaySec=15m` and
  `Persistent=true` (`towerrpg-backup.timer`). The repo ships the unit/timer files; the
  live host install is an operator step (nothing is installed on the host by this slice).
  Install/enable:

```bash
install -m 0644 ~/towerrpg/deploy/systemd/towerrpg-backup.service \
  ~/towerrpg/deploy/systemd/towerrpg-backup.timer \
  ~/towerrpg/deploy/systemd/towerrpg-restore-drill.service \
  ~/towerrpg/deploy/systemd/towerrpg-restore-drill.timer ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now towerrpg-backup.timer towerrpg-restore-drill.timer
systemctl --user list-timers 'towerrpg-*'
```

- **Paths**: state `~/.local/share/towerrpg/state.json`; primary archives
  `~/.local/share/towerrpg-backups/towerrpg-state-<UTC>.trpgbak` (mode 0600); second
  location `~/towerrpg-backups-mirror` by default (`TOWER_RPG_BACKUP_SECONDARY_DIR`). For a
  second disk/NAS mount set the env var in `~/.config/towerrpg/towerrpg-backup.env`
  (template `deploy/towerrpg-backup.env.example`), for example
  `TOWER_RPG_BACKUP_SECONDARY_DIR=/mnt/backup/towerrpg`; the output records
  `secondarySameDevice` and warns if both locations are on the same filesystem. Each copy
  is verified by SHA-256 and the command exits non-zero (and writes an alert) if either
  write/verify fails. No network backup service is assumed.
- **Format and key handling**: gzip payload, AES-256-GCM with scrypt KDF (random salt/IV,
  authenticated header, payload SHA-256); the archive exposes no plaintext state/profile
  data. Key file: `~/.config/towerrpg/backup.key` (mode 0600, outside git;
  `backup-state.mjs` refuses a key path inside the repo) or `TOWER_RPG_BACKUP_KEY_FILE`.
  Keep an offline copy of the key (password manager/paper) separate from the archives:
  losing it makes archives unrecoverable. Never commit the key or put it in the env
  template.
- **Retention**: newest 14 matching archives per location (`TOWER_RPG_BACKUP_KEEP=14`);
  older `towerrpg-state-*.trpgbak` files are pruned only after the new archive is written
  and verified in both locations. Unmatched files are never deleted. Copy an archive out
  manually if longer retention is required.
- **Key rotation**:
  1. `npm run backup:init-key -- --key-file ~/.config/towerrpg/backup.key.new`
  2. `npm run backup:rekey -- --old-key-file ~/.config/towerrpg/backup.key
     --new-key-file ~/.config/towerrpg/backup.key.new --dir <primary> --dir <secondary>`
     (idempotent and resumable; keeps primary and secondary copies byte-identical)
  3. `npm run backup:verify -- --archive <file> --key-file ~/.config/towerrpg/backup.key.new`
  4. `mv ~/.config/towerrpg/backup.key.new ~/.config/towerrpg/backup.key`
  5. `npm run backup:drill -- --latest --key-file ~/.config/towerrpg/backup.key`
  6. Keep the old key until old archives have rotated out of retention.
- **Timed restore drill**: `npm run backup:drill` seeds a scratch fixture through the real
  service/API (profile, session, boost+claim idempotency records, telemetry), runs the real
  backup, restores the encrypted archive into a new scratch state dir, boots the service on
  it and verifies profiles/sessions/idempotency records/telemetry (`GET /api/save`,
  `GET /api/auth/session`, both idempotency replays). Evidence is recorded in
  `docs/acceptance/restore-drill.json`. Real-archive drill:
  `npm run backup:drill -- --latest --key-file ~/.config/towerrpg/backup.key --out
  ~/.local/share/towerrpg/restore-drill.json` (the monthly `towerrpg-restore-drill.timer`
  runs the same command and records the measured time).
- **Restore steps** (service stopped; never edit state while running):
  1. `systemctl --user stop towerrpg`; copy the current `state.json` aside and check the
     archive with `npm run backup:drill -- --archive <file> --key-file
     ~/.config/towerrpg/backup.key` (scratch decrypt, boot and `/healthz`).
  2. `npm run backup:restore -- --archive <file> --key-file ~/.config/towerrpg/backup.key
     --out ~/.local/share/towerrpg --force`. Without `--force` the command refuses to
     overwrite an existing `state.json`; `--force` preserves the old file as
     `state.json.pre-restore-<timestamp>` (mode 0600).
  3. `systemctl --user start towerrpg`; confirm `curl -fsS http://127.0.0.1:8788/healthz`
     returns 200 `ok`, the journal logs no quarantine line, and a known guest token works
     with `GET /api/save`. Sessions created after the backup timestamp are absent, so those
     clients re-create guests.
- **Failure alerts**: `towerrpg-backup.service` and `towerrpg-restore-drill.service`
  exit non-zero and write `backup-alert-*.json` / `restore-drill-alert-*.json` plus a JSON
  line in `~/.local/share/towerrpg/alerts.jsonl` (the same spool as health alerts). Logs:
  `journalctl --user -u towerrpg-backup` / `-u towerrpg-restore-drill`.

## Measured restore drill log

- 2026-12-29T15:00:06Z, Node v18.19.1 linux x64, seeded scratch fixture (1 profile,
  1 session, 2 idempotency records, 1 telemetry batch / 2 events): restore 595.31 ms
  (decrypt + validate + write `state.json`), boot 11.78 ms (service start to `/healthz`
  200), verification 19.58 ms, total 1059.66 ms. Evidence:
  `docs/acceptance/restore-drill.json`. The committed timing is a scratch-fixture run on
  the build host; rerun on the home host after timer install, key rotation and against
  real archives (`--latest`).

## Limits

- Single-process durable JSON store; count-based 14-archive retention (no monthly/yearly
  tier) and no off-host network backup service assumed (the second location is an
  operator-mounted disk/NAS/share).
- The committed restore-drill evidence is a scratch-fixture run on the build host; the
  home-host real-archive drill and timer install are operator steps.
- Rate limits reset on restart; behind `tailscale serve` tailnet clients share the
  loopback `guestCreate` bucket (10/min).
- The live host install/linger/Tailscale steps are human/operator actions; repo evidence
  is `npm test`, `npm run typecheck`, `npm run build`, `npm run backup:drill`,
  `npm run verify:deploy`, `npm run soak:lan` and `systemd-analyze verify`.
