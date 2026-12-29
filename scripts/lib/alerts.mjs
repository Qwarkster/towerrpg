// Shared alert delivery for health probes, backups and restore drills.
// An alert is an incident record with no secrets. Delivery targets are all optional and
// configured outside git (env vars / systemd EnvironmentFile):
//   - alertDir: atomically written JSON alert file(s)
//   - alertJournal: appended JSONL spool (org inbox/journal path)
//   - alertCommand: operator hook run through the shell with the alert JSON on stdin
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join, resolve } from "node:path";

function isoStamp(atMs) {
  return new Date(atMs).toISOString().replace(/[:.]/g, "-");
}

export function alertOptionsFromEnv(env = process.env) {
  return {
    alertDir: env.TOWER_RPG_ALERT_DIR ?? null,
    alertJournal: env.TOWER_RPG_ALERT_JOURNAL ?? null,
    alertCommand: env.TOWER_RPG_ALERT_COMMAND ?? null,
  };
}

/**
 * Delivers an alert record to every configured target. Delivery failures are collected in
 * `errors` instead of thrown so callers can still log/exit with their primary error.
 */
export function recordAlert(options, alert) {
  const atMs = Number.isFinite(alert.atMs) ? Math.floor(alert.atMs) : Date.now();
  const record = {
    schemaVersion: 1,
    kind: alert.kind,
    severity: alert.severity ?? "alert",
    atMs,
    at: new Date(atMs).toISOString(),
    host: hostname(),
    title: alert.title,
    message: alert.message,
    details: alert.details ?? {},
  };
  const delivered = { dir: null, journal: null, command: null };
  const errors = [];

  if (options.alertDir) {
    try {
      const dir = resolve(options.alertDir);
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const base = `${record.kind}-alert-${isoStamp(atMs)}`;
      let target = join(dir, `${base}.json`);
      let suffix = 1;
      while (existsSync(target)) {
        target = join(dir, `${base}-${suffix}.json`);
        suffix += 1;
      }
      const temp = `${target}.${process.pid}.tmp`;
      writeFileSync(temp, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
      renameSync(temp, target);
      delivered.dir = target;
    } catch (error) {
      errors.push(`alertDir: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (options.alertJournal) {
    try {
      const journal = resolve(options.alertJournal);
      mkdirSync(dirname(journal), { recursive: true, mode: 0o700 });
      appendFileSync(journal, `${JSON.stringify(record)}\n`, { mode: 0o600 });
      delivered.journal = journal;
    } catch (error) {
      errors.push(`alertJournal: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (options.alertCommand) {
    try {
      const payload = JSON.stringify(record);
      const result = spawnSync(options.alertCommand, {
        shell: true,
        input: `${payload}\n`,
        encoding: "utf8",
        timeout: 10_000,
        env: {
          ...process.env,
          TOWER_RPG_ALERT_KIND: record.kind,
          TOWER_RPG_ALERT_SEVERITY: record.severity,
          TOWER_RPG_ALERT_JSON: payload,
        },
        stdio: ["pipe", "pipe", "pipe"],
      });
      delivered.command = {
        command: options.alertCommand,
        exitCode: result.status,
        signal: result.signal ?? null,
        error: result.error ? result.error.message : null,
        stderr: (result.stderr ?? "").slice(0, 500),
      };
      if (result.error) errors.push(`alertCommand: ${result.error.message}`);
      else if (result.status !== 0) errors.push(`alertCommand exited ${String(result.status)}`);
    } catch (error) {
      errors.push(`alertCommand: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return { record, delivered, errors };
}
