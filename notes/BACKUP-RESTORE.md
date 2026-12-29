# Phase 3 slice 2: encrypted backup, second-location copy, timed restore drill and alerting

Status: implemented 2026-12-29 (Phase 3 slice 2). Owner: implementer.
Operations: `docs/RUNBOOK.md` ("Backup, encryption and restore", "Measured restore drill
log") and `docs/DEPLOY.md`. Evidence: `docs/acceptance/restore-drill.json`.

## Summary

The durable JSON store is backed up nightly by `scripts/backup-state.mjs` to a dated
AES-256-GCM (scrypt) archive in a primary directory and an identical verified copy in a
second location, retaining 14 archives per location. A reproducible timed restore drill
(`scripts/restore-drill.mjs`, `npm run backup:drill`) restores an archive into a scratch
state dir, boots the real service and verifies profiles/sessions/idempotency
replays/telemetry through the HTTP API. Health, backup and restore-drill failures write
alerts to `alerts/` and `alerts.jsonl` (org inbox/journal path via env/hook).

## Implementation

- `scripts/backup-state.mjs`: `backup`, `restore`, `verify`, `rekey`, `init-key`.
  - Snapshot: reads the atomically-renamed `state.json` once into a private temp snapshot
    (0600), validates with `parseDurableState` from `src/server/store.ts`, gzips and
    encrypts before any write.
  - Archive format `TOWER_RPG_BACKUP_V1`: magic line + base64 JSON header (AES-256-GCM,
    scrypt N=16384/r=8/p=1 with random 16-byte salt, random 12-byte IV, payload SHA-256
    and byte length, counts, timestamps) + base64 GCM tag + ciphertext. The header is
    authenticated as AAD; plaintext state never appears in the archive.
  - Second copy: primary archive is written atomically (temp+fsync+rename, mode 0600),
    then copied and re-read from the secondary location; SHA-256 mismatch fails the
    command. Output records `secondarySameDevice` and warns when both dirs share a
    filesystem.
  - Key handling: 32-byte random key at `~/.config/towerrpg/backup.key` (0600) or
    `TOWER_RPG_BACKUP_KEY_FILE`; `init-key` refuses to overwrite without `--force`, and
    the script refuses a key path inside the repo so the key cannot be committed.
  - Retention: newest 14 matching `towerrpg-state-*.trpgbak` per location
    (`TOWER_RPG_BACKUP_KEEP`), pruned only after both writes verify; unrelated files are
    never touched.
  - Restore: refuses an existing `state.json` without `--force`; `--force` preserves the
    previous file as `state.json.pre-restore-<timestamp>` and writes the restored state
    atomically at mode 0600.
  - Rekey: idempotent/resumable re-encryption across primary+secondary dirs; encrypts each
    archive once and writes identical bytes to all locations holding it, preserving
    `createdAtMs`.
- `scripts/restore-drill.mjs`: seeded mode builds a scratch fixture through the real
  service/API, runs the real backup, restores into a fresh scratch state dir, boots the
  service and verifies `/healthz`, `/api/auth/session`, `/api/save`, boost/claim
  idempotency replay headers/bodies and telemetry counts, recording `restoreMs`, `bootMs`,
  `verifyMs` and `totalMs`. `--archive`/`--latest` runs the same timed restore and boot
  against an existing archive (no bearer token is stored, so API checks are seeded-mode
  only).
- `scripts/lib/alerts.mjs` + `scripts/health-probe.mjs`: on the 2-consecutive-failure
  alert, the probe writes `health-alert-<timestamp>.json`, appends a JSONL record to
  `TOWER_RPG_ALERT_JOURNAL` and runs `TOWER_RPG_ALERT_COMMAND` with the alert JSON on
  stdin; backup/rekey/restore/drill failures use the same helper (`backup`/`restore`/
  `restore-drill` kinds). No secrets are placed in alert records.
- Units: `deploy/systemd/towerrpg-backup.service` + `.timer` (nightly 03:30 local,
  `RandomizedDelaySec=15m`, `Persistent=true`), `towerrpg-restore-drill.service` + `.timer`
  (monthly `--latest`), and `towerrpg-health.service` updated with alert spool env.
  `deploy/towerrpg-backup.env.example` documents operator overrides (no key value).
- Docs/tests: `docs/RUNBOOK.md`, `docs/DEPLOY.md`, `test/backup-restore.test.mjs`,
  `test/deploy.test.mjs`.

## Measured drill (this host)

- 2026-12-29T15:00:06Z, Node v18.19.1 linux x64, seeded scratch fixture: restore
  595.31 ms, boot 11.78 ms, verify 19.58 ms, total 1059.66 ms; 1 profile, 1 session,
  2 idempotency records, 1 telemetry batch / 2 events restored and replays verified.
- Full result: `docs/acceptance/restore-drill.json`.

## Limits and follow-ups

- Committed drill evidence is a seeded scratch fixture on the build host, not household
  data; operator runs the real-archive drill (`--latest`) on the home host after installing
  the timers and key, and after key rotation.
- Second location defaults to `~/towerrpg-backups-mirror`; a different physical disk/NAS
  is an operator mount + `TOWER_RPG_BACKUP_SECONDARY_DIR` override (no network backup
  service assumed).
- Live host timer install, `loginctl enable-linger`, key backup and org inbox/journal hook
  wiring remain operator/human steps; no secrets are committed.
