#!/usr/bin/env node
// Lightweight /healthz probe for the home-host systemd user timer and manual checks.
// Exits 1 only after --fail-threshold consecutive failures (default 2, contract section 5.1),
// so a single transient blip stays a warning in the journal instead of an alert.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { alertOptionsFromEnv, recordAlert } from "./lib/alerts.mjs";

const MIN_DISK_FREE_MB = 100;

function printHelp() {
  console.log(
    [
      "Usage: node scripts/health-probe.mjs [options]",
      "  --url <url>             /healthz URL (default http://127.0.0.1:8788/healthz)",
      "  --timeout-ms <ms>       request timeout (default 3000)",
      "  --state-file <path>     persist consecutive-failure state (optional)",
      "  --fail-threshold <n>    exit 1 after n consecutive failures (default 2)",
      "  --alert-dir <dir>       write JSON alert files here (default env TOWER_RPG_ALERT_DIR)",
      "  --alert-journal <file>  append JSONL alerts to this spool (default env TOWER_RPG_ALERT_JOURNAL)",
      "  --alert-command <cmd>   run this hook with alert JSON on stdin (default env TOWER_RPG_ALERT_COMMAND)",
      "  --help                  show this help",
    ].join("\n"),
  );
}

function parseArgs(argv) {
  const options = {
    url: process.env.TOWER_RPG_HEALTH_URL ?? "http://127.0.0.1:8788/healthz",
    timeoutMs: 3000,
    stateFile: null,
    failThreshold: 2,
    alert: alertOptionsFromEnv(),
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`missing value for ${arg}`);
      i += 1;
      return argv[i];
    };
    if (arg === "--url") options.url = next();
    else if (arg === "--timeout-ms") options.timeoutMs = Number.parseInt(next(), 10);
    else if (arg === "--state-file") options.stateFile = next();
    else if (arg === "--fail-threshold") options.failThreshold = Number.parseInt(next(), 10);
    else if (arg === "--alert-dir") options.alert.alertDir = next();
    else if (arg === "--alert-journal") options.alert.alertJournal = next();
    else if (arg === "--alert-command") options.alert.alertCommand = next();
    else if (arg === "--help" || arg === "-h") options.help = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  if (!Number.isInteger(options.timeoutMs) || options.timeoutMs <= 0) {
    throw new Error("--timeout-ms must be a positive integer");
  }
  if (!Number.isInteger(options.failThreshold) || options.failThreshold < 1) {
    throw new Error("--fail-threshold must be a positive integer");
  }
  return options;
}

function readPreviousFailures(stateFile) {
  if (!stateFile) return 0;
  try {
    const parsed = JSON.parse(readFileSync(stateFile, "utf8"));
    return Number.isInteger(parsed.consecutiveFailures) && parsed.consecutiveFailures >= 0
      ? parsed.consecutiveFailures
      : 0;
  } catch {
    return 0;
  }
}

function writeState(stateFile, state) {
  if (!stateFile) return;
  mkdirSync(dirname(stateFile), { recursive: true });
  const temp = `${stateFile}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  renameSync(temp, stateFile);
}

async function probe(url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { accept: "application/json" } });
    const text = await response.text();
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
    return { httpStatus: response.status, body, error: null };
  } catch (error) {
    const name = error && typeof error === "object" ? error.name : "";
    const message = error instanceof Error ? error.message : String(error);
    return {
      httpStatus: null,
      body: null,
      error: name === "AbortError" ? `timeout after ${timeoutMs}ms` : message,
    };
  } finally {
    clearTimeout(timer);
  }
}

function evaluateProbe(probeResult) {
  if (probeResult.error) return { healthy: false, reason: probeResult.error };
  const body = probeResult.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return {
      healthy: false,
      reason: probeResult.httpStatus !== 200
        ? `http ${probeResult.httpStatus}`
        : "health response is not a JSON object",
    };
  }
  if (body.status !== "ok" || body.db !== "ok") {
    return {
      healthy: false,
      reason: `health degraded (status=${String(body.status)}, db=${String(body.db)}, http ${probeResult.httpStatus})`,
    };
  }
  if (probeResult.httpStatus !== 200) {
    return { healthy: false, reason: `http ${probeResult.httpStatus}` };
  }
  if (typeof body.disk_free_mb !== "number" || !Number.isFinite(body.disk_free_mb)) {
    return { healthy: false, reason: "disk_free_mb is missing" };
  }
  if (body.disk_free_mb < MIN_DISK_FREE_MB) {
    return { healthy: false, reason: `disk_free_mb ${body.disk_free_mb} below ${MIN_DISK_FREE_MB}` };
  }
  return { healthy: true, reason: null };
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`[towerrpg:health] ${error instanceof Error ? error.message : String(error)}`);
    printHelp();
    process.exit(2);
  }
  if (options.help) {
    printHelp();
    return;
  }

  const probeResult = await probe(options.url, options.timeoutMs);
  const verdict = evaluateProbe(probeResult);
  const previousFailures = readPreviousFailures(options.stateFile);
  const consecutiveFailures = verdict.healthy ? 0 : previousFailures + 1;
  const alert = !verdict.healthy && consecutiveFailures >= options.failThreshold;
  const probeAtMs = Date.now();
  let alertDelivery = null;
  if (alert) {
    alertDelivery = recordAlert(options.alert, {
      kind: "health",
      severity: "alert",
      title: "TowerRPG /healthz alert",
      message: `${consecutiveFailures} consecutive probe failures (${verdict.reason})`,
      details: {
        url: options.url,
        httpStatus: probeResult.httpStatus,
        consecutiveFailures,
        failThreshold: options.failThreshold,
        error: verdict.reason,
        health: probeResult.body && typeof probeResult.body === "object" && !Array.isArray(probeResult.body)
          ? probeResult.body
          : null,
        probeAtMs,
      },
    });
  }
  const result = {
    ok: verdict.healthy,
    alert,
    consecutiveFailures,
    failThreshold: options.failThreshold,
    probeAtMs,
    url: options.url,
    httpStatus: probeResult.httpStatus,
    health: probeResult.body && typeof probeResult.body === "object" && !Array.isArray(probeResult.body)
      ? probeResult.body
      : null,
    error: verdict.reason,
    alertDelivery: alertDelivery
      ? {
          dir: alertDelivery.delivered.dir,
          journal: alertDelivery.delivered.journal,
          command: alertDelivery.delivered.command,
          errors: alertDelivery.errors,
        }
      : null,
  };

  writeState(options.stateFile, {
    consecutiveFailures,
    lastProbeAtMs: probeAtMs,
    lastOk: verdict.healthy,
    lastHttpStatus: probeResult.httpStatus,
    lastError: verdict.reason,
    alert,
    lastAlertAtMs: alert ? probeAtMs : null,
  });

  console.log(JSON.stringify(result));
  if (alert) {
    console.error(
      `[towerrpg:health] ALERT ${consecutiveFailures} consecutive probe failures (${verdict.reason})`,
    );
    if (alertDelivery.errors.length > 0) {
      console.error(`[towerrpg:health] alert delivery error: ${alertDelivery.errors.join("; ")}`);
    }
    process.exitCode = 1;
  } else if (!verdict.healthy) {
    console.error(
      `[towerrpg:health] warning ${consecutiveFailures}/${options.failThreshold} probe failure (${verdict.reason})`,
    );
  }
}

main().catch((error) => {
  console.error(`[towerrpg:health] probe failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  process.exitCode = 1;
});
