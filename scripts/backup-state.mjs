#!/usr/bin/env node
// Nightly encrypted state backup, restore, verify and key rotation for the home-host service.
// Run through tsx so the durable state validator from src/server/store.ts is the single
// source of truth: npm run backup:state (or node --import tsx scripts/backup-state.mjs ...).
//
// State is snapshotted from the atomically-renamed state.json, validated, gzip-compressed
// and encrypted with AES-256-GCM (scrypt KDF, random salt/IV, authenticated header), written
// as a dated .trpgbak archive, copied to a second location and verified by SHA-256.
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from "node:crypto";
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync, gunzipSync } from "node:zlib";

import { parseDurableState, DURABLE_STATE_FILENAME } from "../src/server/store.ts";
import { alertOptionsFromEnv, recordAlert } from "./lib/alerts.mjs";

const MAGIC = "TOWER_RPG_BACKUP_V1";
const ARCHIVE_PREFIX = "towerrpg-state-";
const ARCHIVE_SUFFIX = ".trpgbak";
const BACKUP_FORMAT = "towerrpg.backup";
const BACKUP_VERSION = 1;
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const DEFAULT_KEEP = 14;
const MIN_SECRET_LENGTH = 16;
const COMMANDS = new Set(["backup", "restore", "verify", "rekey", "init-key"]);
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function printHelp() {
  console.log(
    [
      "Usage: node --import tsx scripts/backup-state.mjs <command> [options]",
      "",
      "Commands:",
      "  backup     Snapshot state.json, encrypt a dated archive, copy to the second location, prune",
      "  restore    Decrypt an archive into a state dir (service must be stopped; --force overwrites)",
      "  verify     Decrypt and validate an archive without writing state",
      "  rekey      Re-encrypt every archive in the backup dirs from an old key to a new key",
      "  init-key   Generate a random 32-byte key file (never commit it)",
      "",
      "Options:",
      "  --key-file <path>          key file (default env TOWER_RPG_BACKUP_KEY_FILE or ~/.config/towerrpg/backup.key)",
      "  --state-dir <dir>          state dir (default env TOWER_RPG_STATE_DIR or ~/.local/share/towerrpg)",
      "  --backup-dir <dir>         primary archive dir (default env TOWER_RPG_BACKUP_DIR or ~/.local/share/towerrpg-backups)",
      "  --secondary-dir <dir>      second location/disk (default env TOWER_RPG_BACKUP_SECONDARY_DIR or ~/towerrpg-backups-mirror)",
      "  --keep <n>                 archives retained per location (default env TOWER_RPG_BACKUP_KEEP or 14)",
      "  --archive <file>           archive for restore/verify (default: newest in primary backup dir)",
      "  --out <dir|file>           restore: target state dir (default --state-dir)",
      "  --force                    restore: preserve and replace an existing state.json",
      "  --old-key-file <path>      rekey: current key file",
      "  --new-key-file <path>      rekey: new key file (must already exist; init-key creates it)",
      "  --dir <path>               rekey: archive dir (repeatable; default primary + secondary)",
      "  --alert-dir <dir>          alert JSON output dir (default env TOWER_RPG_ALERT_DIR)",
      "  --alert-journal <file>     alert JSONL spool (default env TOWER_RPG_ALERT_JOURNAL)",
      "  --alert-command <cmd>      alert hook command (default env TOWER_RPG_ALERT_COMMAND)",
      "  --help                     show this help",
    ].join("\n"),
  );
}

function sha256Hex(data) {
  return createHash("sha256").update(data).digest("hex");
}

function isWithinRepo(filePath) {
  const rel = relative(REPO_ROOT, resolve(filePath));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function assertKeyFileOutsideRepo(keyFile) {
  const resolved = resolve(keyFile);
  if (isWithinRepo(resolved)) {
    throw new Error(
      `backup key file must live outside the repo (got ${resolved}); keep it out of git, e.g. ~/.config/towerrpg/backup.key`,
    );
  }
}

function readSecret(keyFile) {
  const resolved = resolve(keyFile);
  assertKeyFileOutsideRepo(resolved);
  let raw;
  try {
    raw = readFileSync(resolved, "utf8");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `cannot read backup key file ${resolved} (${message}); run "npm run backup:init-key" to create it`,
    );
  }
  const secret = raw.trim();
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`backup key in ${resolved} is too short (need at least ${MIN_SECRET_LENGTH} characters)`);
  }
  return secret;
}

function parsePositiveInt(value, label) {
  const parsed = Number.parseInt(String(value), 10);
  if (!Number.isInteger(parsed) || parsed < 1 || String(parsed) !== String(value).trim()) {
    throw new Error(`${label} must be a positive integer`);
  }
  return parsed;
}

function defaultPaths(env = process.env) {
  const home = homedir();
  const keepRaw = env.TOWER_RPG_BACKUP_KEEP;
  const keep = keepRaw === undefined || keepRaw === "" ? DEFAULT_KEEP : parsePositiveInt(keepRaw, "TOWER_RPG_BACKUP_KEEP");
  return {
    stateDir: resolve(env.TOWER_RPG_STATE_DIR ?? join(home, ".local", "share", "towerrpg")),
    keyFile: resolve(env.TOWER_RPG_BACKUP_KEY_FILE ?? join(home, ".config", "towerrpg", "backup.key")),
    backupDir: resolve(env.TOWER_RPG_BACKUP_DIR ?? join(home, ".local", "share", "towerrpg-backups")),
    secondaryDir: resolve(env.TOWER_RPG_BACKUP_SECONDARY_DIR ?? join(home, "towerrpg-backups-mirror")),
    keep,
  };
}

function parseArgs(argv) {
  const defaults = defaultPaths();
  const options = {
    command: "backup",
    help: false,
    force: false,
    ...defaults,
    alert: alertOptionsFromEnv(),
    archive: null,
    out: null,
    oldKeyFile: null,
    newKeyFile: null,
    dirs: [],
  };
  let index = 0;
  if (argv.length > 0 && COMMANDS.has(argv[0])) {
    options.command = argv[0];
    index = 1;
  }
  for (; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = () => {
      if (index + 1 >= argv.length) throw new Error(`missing value for ${arg}`);
      index += 1;
      return argv[index];
    };
    if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--force") options.force = true;
    else if (arg === "--key-file") options.keyFile = resolve(next());
    else if (arg === "--old-key-file") options.oldKeyFile = resolve(next());
    else if (arg === "--new-key-file") options.newKeyFile = resolve(next());
    else if (arg === "--state-dir") options.stateDir = resolve(next());
    else if (arg === "--backup-dir") options.backupDir = resolve(next());
    else if (arg === "--secondary-dir") options.secondaryDir = resolve(next());
    else if (arg === "--keep") options.keep = parsePositiveInt(next(), "--keep");
    else if (arg === "--archive") options.archive = resolve(next());
    else if (arg === "--out") options.out = next();
    else if (arg === "--dir") options.dirs.push(resolve(next()));
    else if (arg === "--alert-dir") options.alert.alertDir = next();
    else if (arg === "--alert-journal") options.alert.alertJournal = next();
    else if (arg === "--alert-command") options.alert.alertCommand = next();
    else throw new Error(`unknown argument: ${arg}`);
  }
  return options;
}

function writeFileAtomic(target, data, mode = 0o600) {
  const temp = `${target}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  let fd = null;
  try {
    fd = openSync(temp, "wx", mode);
    writeSync(fd, data);
    fsyncSync(fd);
    closeSync(fd);
    fd = null;
    renameSync(temp, target);
  } catch (error) {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // ignore cleanup failure
      }
    }
    try {
      unlinkSync(temp);
    } catch {
      // temp file may not exist
    }
    throw error;
  }
}

function countsFromState(state) {
  let telemetryBatches = 0;
  let telemetryEvents = 0;
  for (const entry of state.telemetry) {
    telemetryBatches += entry.batches.length;
    for (const batch of entry.batches) telemetryEvents += batch.events.length;
  }
  return {
    profiles: state.profiles.length,
    sessions: state.sessions.length,
    idempotencyEntries: state.idempotency.length,
    telemetryBatches,
    telemetryEvents,
  };
}

function snapshotState(stateDir) {
  const stateFile = join(resolve(stateDir), DURABLE_STATE_FILENAME);
  if (!existsSync(stateFile)) {
    throw new Error(`state file not found: ${stateFile} (the service may not have saved yet)`);
  }
  const stagingDir = mkdtempSync(join(tmpdir(), "towerrpg-backup-snapshot-"));
  try {
    // state.json is replaced atomically (temp + fsync + rename), so one read is a complete
    // snapshot; stage it privately before validating and encrypting.
    const source = readFileSync(stateFile);
    if (source.length === 0) throw new Error(`state file is empty: ${stateFile}`);
    const stagedFile = join(stagingDir, DURABLE_STATE_FILENAME);
    writeFileAtomic(stagedFile, source, 0o600);
    const snapshot = readFileSync(stagedFile);
    const parsed = parseDurableState(snapshot.toString("utf8"));
    if (!parsed.ok) {
      throw new Error(`state validation failed for ${stateFile}: ${parsed.issues.slice(0, 4).join("; ")}`);
    }
    return {
      raw: snapshot,
      snapshotSha256: sha256Hex(snapshot),
      savedAtMs: parsed.state.savedAtMs,
      counts: countsFromState(parsed.state),
    };
  } finally {
    rmSync(stagingDir, { recursive: true, force: true });
  }
}

function deriveKey(secret, salt, params) {
  const N = params.N;
  const r = params.r;
  const p = params.p;
  if (!Number.isInteger(N) || N < 1024 || N > 262144 || (N & (N - 1)) !== 0) {
    throw new Error("unsupported scrypt N");
  }
  if (!Number.isInteger(r) || r < 1 || r > 32) throw new Error("unsupported scrypt r");
  if (!Number.isInteger(p) || p < 1 || p > 16) throw new Error("unsupported scrypt p");
  return scryptSync(secret, salt, 32, { N, r, p, maxmem: Math.max(32 * 1024 * 1024, 256 * N * r) });
}

export function encryptState(raw, secret, options = {}) {
  const createdAtMs = Number.isFinite(options.createdAtMs) ? Math.floor(options.createdAtMs) : Date.now();
  const parsed = parseDurableState(raw.toString("utf8"));
  if (!parsed.ok) throw new Error(`refusing to encrypt invalid state: ${parsed.issues.slice(0, 4).join("; ")}`);
  const compressed = gzipSync(raw, { level: 6 });
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = deriveKey(secret, salt, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P });
  const header = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    cipher: "aes-256-gcm",
    kdf: "scrypt",
    kdfParams: { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, salt: salt.toString("base64") },
    compression: "gzip",
    iv: iv.toString("base64"),
    createdAtMs,
    createdAt: new Date(createdAtMs).toISOString(),
    savedAtMs: parsed.state.savedAtMs,
    plaintextBytes: raw.length,
    plaintextSha256: sha256Hex(raw),
    compressedBytes: compressed.length,
    counts: countsFromState(parsed.state),
  };
  if (Number.isFinite(options.rekeyedAtMs)) {
    header.rekeyedAtMs = Math.floor(options.rekeyedAtMs);
    header.rekeyedAt = new Date(header.rekeyedAtMs).toISOString();
  }
  const headerB64 = Buffer.from(JSON.stringify(header), "utf8").toString("base64");
  const aad = Buffer.from(`${MAGIC}\n${headerB64}\n`, "utf8");
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const tag = cipher.getAuthTag();
  const prefix = Buffer.from(`${MAGIC}\n${headerB64}\n${tag.toString("base64")}\n`, "utf8");
  return Buffer.concat([prefix, ciphertext]);
}

export function decryptArchive(buffer, secret) {
  const first = buffer.indexOf(0x0a);
  const second = first < 0 ? -1 : buffer.indexOf(0x0a, first + 1);
  const third = second < 0 ? -1 : buffer.indexOf(0x0a, second + 1);
  if (first < 0 || second < 0 || third < 0) throw new Error("not a TowerRPG backup archive (truncated header)");
  const magic = buffer.subarray(0, first).toString("utf8");
  if (magic !== MAGIC) throw new Error(`not a TowerRPG backup archive (magic ${JSON.stringify(magic)})`);
  const headerB64 = buffer.subarray(first + 1, second).toString("utf8");
  let header;
  try {
    header = JSON.parse(Buffer.from(headerB64, "base64").toString("utf8"));
  } catch {
    throw new Error("backup archive header is not valid JSON");
  }
  if (header.format !== BACKUP_FORMAT || header.version !== BACKUP_VERSION) {
    throw new Error(`unsupported backup format/version (${String(header.format)}/${String(header.version)})`);
  }
  if (header.cipher !== "aes-256-gcm" || header.kdf !== "scrypt" || header.compression !== "gzip") {
    throw new Error("unsupported backup cipher/kdf/compression");
  }
  const kdf = header.kdfParams ?? {};
  const salt = Buffer.from(String(kdf.salt ?? ""), "base64");
  const iv = Buffer.from(String(header.iv ?? ""), "base64");
  const tag = Buffer.from(buffer.subarray(second + 1, third).toString("utf8"), "base64");
  if (salt.length < 16 || iv.length !== 12 || tag.length !== 16) {
    throw new Error("backup archive header is malformed");
  }
  const key = deriveKey(secret, salt, { N: kdf.N, r: kdf.r, p: kdf.p });
  const aad = Buffer.from(`${MAGIC}\n${headerB64}\n`, "utf8");
  const ciphertext = buffer.subarray(third + 1);
  let compressed;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    compressed = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new Error("decryption failed: wrong key or corrupt archive");
  }
  let raw;
  try {
    raw = gunzipSync(compressed);
  } catch {
    throw new Error("backup archive payload is not valid gzip");
  }
  if (raw.length !== header.plaintextBytes || sha256Hex(raw) !== header.plaintextSha256) {
    throw new Error("backup archive payload failed its SHA-256/size check");
  }
  const parsed = parseDurableState(raw.toString("utf8"));
  if (!parsed.ok) {
    throw new Error(`backup archive state is invalid: ${parsed.issues.slice(0, 4).join("; ")}`);
  }
  const counts = countsFromState(parsed.state);
  if (header.counts && JSON.stringify(header.counts) !== JSON.stringify(counts)) {
    throw new Error("backup archive metadata counts do not match the restored state");
  }
  return { header, raw, state: parsed.state, counts, plaintextSha256: header.plaintextSha256 };
}

function listArchives(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.startsWith(ARCHIVE_PREFIX) && name.endsWith(ARCHIVE_SUFFIX))
    .sort()
    .reverse();
}

function latestArchivePath(backupDir) {
  const archives = listArchives(resolve(backupDir));
  if (archives.length === 0) {
    throw new Error(`no ${ARCHIVE_PREFIX}*${ARCHIVE_SUFFIX} archive found in ${resolve(backupDir)}`);
  }
  return join(resolve(backupDir), archives[0]);
}

function ensureDir(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
}

function pruneArchives(dir, keep) {
  const names = listArchives(dir);
  const removed = names.slice(keep);
  for (const name of removed) unlinkSync(join(dir, name));
  return removed;
}

function runBackup(options) {
  const started = Date.now();
  const secret = readSecret(options.keyFile);
  const snapshot = snapshotState(options.stateDir);
  ensureDir(options.backupDir);
  ensureDir(options.secondaryDir);
  const primaryDev = statSync(options.backupDir).dev;
  const secondaryDev = statSync(options.secondaryDir).dev;
  const secondarySameDevice = primaryDev === secondaryDev;

  const nowMs = Date.now();
  const stamp = new Date(nowMs).toISOString().replace(/[-:.]/g, "");
  let archiveName = `${ARCHIVE_PREFIX}${stamp}${ARCHIVE_SUFFIX}`;
  let counter = 1;
  while (existsSync(join(options.backupDir, archiveName))) {
    archiveName = `${ARCHIVE_PREFIX}${stamp}-${counter}${ARCHIVE_SUFFIX}`;
    counter += 1;
  }
  const archive = encryptState(snapshot.raw, secret, { createdAtMs: nowMs });
  const archiveSha256 = sha256Hex(archive);
  const primaryPath = join(options.backupDir, archiveName);
  writeFileAtomic(primaryPath, archive, 0o600);

  const secondaryPath = join(options.secondaryDir, archiveName);
  writeFileAtomic(secondaryPath, readFileSync(primaryPath), 0o600);
  const secondarySha256 = sha256Hex(readFileSync(secondaryPath));
  if (secondarySha256 !== archiveSha256) {
    throw new Error(`second-location copy verification failed (${secondaryPath})`);
  }
  if (secondarySameDevice) {
    console.error(
      `[towerrpg:backup] WARNING primary and secondary backup dirs are on the same filesystem (${options.backupDir}, ${options.secondaryDir}); set TOWER_RPG_BACKUP_SECONDARY_DIR to another disk/NAS mount`,
    );
  }
  const prunedPrimary = pruneArchives(options.backupDir, options.keep);
  const prunedSecondary = pruneArchives(options.secondaryDir, options.keep);
  const durationMs = Date.now() - started;
  return {
    ok: true,
    command: "backup",
    backupAt: new Date(nowMs).toISOString(),
    archiveName,
    archivePath: primaryPath,
    archiveBytes: archive.length,
    archiveSha256,
    secondaryPath,
    secondaryVerified: true,
    secondarySameDevice,
    snapshotSha256: snapshot.snapshotSha256,
    savedAtMs: snapshot.savedAtMs,
    counts: snapshot.counts,
    keep: options.keep,
    pruned: { primary: prunedPrimary, secondary: prunedSecondary },
    durationMs,
  };
}

function runRestore(options) {
  const started = Date.now();
  const archivePath = options.archive ?? latestArchivePath(options.backupDir);
  const secret = readSecret(options.keyFile);
  const buffer = readFileSync(archivePath);
  const archiveSha256 = sha256Hex(buffer);
  const decrypted = decryptArchive(buffer, secret);
  const outDir = resolve(options.out ?? options.stateDir);
  const stateFile = join(outDir, DURABLE_STATE_FILENAME);
  let preservedPrevious = null;
  if (existsSync(stateFile)) {
    if (!options.force) {
      throw new Error(
        `refusing to overwrite existing state file ${stateFile}; stop the service and pass --force (the old file is preserved)`,
      );
    }
    const stamp = new Date().toISOString().replace(/[-:.]/g, "");
    preservedPrevious = `${stateFile}.pre-restore-${stamp}`;
    writeFileAtomic(preservedPrevious, readFileSync(stateFile), 0o600);
  }
  ensureDir(outDir);
  writeFileAtomic(stateFile, decrypted.raw, 0o600);
  const restored = parseDurableState(readFileSync(stateFile, "utf8"));
  if (!restored.ok) throw new Error(`restored state failed validation: ${restored.issues.slice(0, 4).join("; ")}`);
  return {
    ok: true,
    command: "restore",
    archivePath: resolve(archivePath),
    archiveSha256,
    outStateDir: outDir,
    stateFile,
    preservedPrevious,
    restoredBytes: decrypted.raw.length,
    restoredSha256: sha256Hex(decrypted.raw),
    counts: decrypted.counts,
    createdAt: decrypted.header.createdAt ?? null,
    savedAtMs: decrypted.header.savedAtMs ?? null,
    durationMs: Date.now() - started,
  };
}

function runVerify(options) {
  const archivePath = options.archive ?? latestArchivePath(options.backupDir);
  const secret = readSecret(options.keyFile);
  const buffer = readFileSync(archivePath);
  const decrypted = decryptArchive(buffer, secret);
  return {
    ok: true,
    command: "verify",
    archivePath: resolve(archivePath),
    archiveSha256: sha256Hex(buffer),
    createdAt: decrypted.header.createdAt ?? null,
    savedAtMs: decrypted.header.savedAtMs ?? null,
    counts: decrypted.counts,
    plaintextSha256: decrypted.plaintextSha256,
  };
}

function runInitKey(options) {
  const keyFile = resolve(options.keyFile);
  assertKeyFileOutsideRepo(keyFile);
  if (existsSync(keyFile) && !options.force) {
    throw new Error(`key file already exists: ${keyFile}; pass --force to replace it (keep the old key while old archives exist)`);
  }
  mkdirSync(dirname(keyFile), { recursive: true, mode: 0o700 });
  const secret = randomBytes(32).toString("hex");
  writeFileAtomic(keyFile, `${secret}\n`, 0o600);
  return {
    ok: true,
    command: "init-key",
    keyFile,
    keyBytes: 32,
    keyFingerprint: sha256Hex(secret).slice(0, 16),
    mode: "600",
    created: true,
  };
}

function runRekey(options) {
  const oldKeyFile = options.oldKeyFile ?? options.keyFile;
  if (!options.newKeyFile) throw new Error("rekey requires --new-key-file <path>");
  const oldSecret = readSecret(oldKeyFile);
  const newSecret = readSecret(options.newKeyFile);
  const dirs = [];
  for (const dir of options.dirs.length > 0 ? options.dirs : [options.backupDir, options.secondaryDir]) {
    const resolved = resolve(dir);
    if (!dirs.includes(resolved)) dirs.push(resolved);
  }
  const nowMs = Date.now();
  const rekeyed = [];
  const skipped = [];
  const dirsByName = new Map();
  for (const dir of dirs) {
    if (!existsSync(dir)) throw new Error(`rekey dir does not exist: ${dir}`);
    for (const name of listArchives(dir)) {
      const list = dirsByName.get(name) ?? [];
      list.push(dir);
      dirsByName.set(name, list);
    }
  }
  for (const name of Array.from(dirsByName.keys()).sort().reverse()) {
    const targetDirs = dirsByName.get(name);
    const files = targetDirs.map((dir) => join(dir, name));
    const allNew = files.every((file) => {
      try {
        decryptArchive(readFileSync(file), newSecret);
        return true;
      } catch {
        return false;
      }
    });
    if (allNew) {
      skipped.push(name);
      continue;
    }
    let decrypted = null;
    for (const file of files) {
      try {
        decrypted = decryptArchive(readFileSync(file), oldSecret);
        break;
      } catch {
        // Try the next location; every file must decrypt with old or new key.
      }
    }
    if (!decrypted) {
      throw new Error(`archive ${name} does not decrypt with either the old or new key in ${targetDirs.join(", ")}`);
    }
    // Encrypt once and write identical bytes to every location that holds this archive.
    const reencrypted = encryptState(decrypted.raw, newSecret, {
      createdAtMs: decrypted.header.createdAtMs,
      rekeyedAtMs: nowMs,
    });
    decryptArchive(reencrypted, newSecret);
    for (const dir of targetDirs) writeFileAtomic(join(dir, name), reencrypted, 0o600);
    rekeyed.push(name);
  }
  return {
    ok: true,
    command: "rekey",
    dirs,
    rekeyed,
    skipped,
    keyFingerprint: sha256Hex(newSecret).slice(0, 16),
    durationMs: Date.now() - nowMs,
  };
}

async function main() {
  let options = null;
  try {
    options = parseArgs(process.argv.slice(2));
    if (options.help) {
      printHelp();
      return;
    }
    const runners = {
      backup: runBackup,
      restore: runRestore,
      verify: runVerify,
      rekey: runRekey,
      "init-key": runInitKey,
    };
    const result = runners[options.command](options);
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const command = options?.command ?? "backup";
    if (options?.alert && command !== "init-key" && command !== "verify") {
      const delivery = recordAlert(options.alert, {
        kind: command === "backup" ? "backup" : command,
        severity: "alert",
        title: `TowerRPG ${command} failed`,
        message,
        details: {
          command,
          error: message,
          archive: options.archive ?? null,
          stateDir: options.stateDir ?? null,
        },
      });
      if (delivery.errors.length > 0) {
        console.error(`[towerrpg:backup] alert delivery error: ${delivery.errors.join("; ")}`);
      }
    }
    console.error(`[towerrpg:backup] ${message}`);
    console.log(JSON.stringify({ ok: false, command, error: message }, null, 2));
    process.exitCode = 1;
  }
}

main();
