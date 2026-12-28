import { TIER1_BALANCE_CONFIG, validateBalanceConfig } from "../src/game/balance/config.ts";
import { runBalanceSimulation } from "../src/game/balance/simulator.ts";

const USAGE = `Usage: npm run sim:balance -- [--hours <n>] [--seed <n>] [--table]

  --hours <n>  simulated hours per mode (default 24)
  --seed <n>   RNG seed in [0, 4294967295] (default 1)
  --table      also print a human-readable floor table to stderr (stdout stays JSON)
`;

function parseNonNegativeNumber(raw, flag) {
  if (raw === undefined) throw new Error(`${flag} requires a value`);
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) throw new Error(`${flag} must be a finite non-negative number: ${raw}`);
  return value;
}

function parseSeed(raw) {
  if (raw === undefined) throw new Error("--seed requires a value");
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) {
    throw new Error(`--seed must be an integer in [0, 4294967295]: ${raw}`);
  }
  return value;
}

function parseArgs(argv) {
  const options = { hours: 24, seed: 1, table: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--hours") {
      options.hours = parseNonNegativeNumber(argv[index + 1], arg);
      index += 1;
    } else if (arg === "--seed") {
      options.seed = parseSeed(argv[index + 1]);
      index += 1;
    } else if (arg === "--table") {
      options.table = true;
    } else if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return options;
}

function formatTable(report) {
  const header = [
    "floor",
    "kind",
    "gate",
    "hp",
    "dmg",
    "idle_s",
    "active_s",
    "idle/h",
    "active/h",
    "ratio",
    "gold/h(idle)",
    "shards/h(idle)",
    "idle_win",
    "active_win",
  ];
  const rows = report.floors.map((floor) => [
    String(floor.floor),
    floor.kind,
    floor.isGate ? "yes" : "no",
    String(floor.enemyHp),
    String(floor.enemyDamage),
    (floor.idleTimeToClearMs / 1000).toFixed(1),
    (floor.activeTimeToClearMs / 1000).toFixed(1),
    floor.idleClearRatePerHour.toFixed(1),
    floor.activeClearRatePerHour.toFixed(1),
    floor.activeRateRatio.toFixed(2),
    floor.expectedGoldPerHourIdle.toFixed(1),
    floor.expectedEmberShardsPerHourIdle.toFixed(2),
    floor.idleWinnable ? "yes" : "no",
    floor.activeWinnable ? "yes" : "no",
  ]);
  const widths = header.map((cell, column) => Math.max(cell.length, ...rows.map((row) => row[column].length)));
  const render = (cells) => cells.map((cell, column) => cell.padEnd(widths[column])).join("  ");
  const lines = [
    `Tier ${report.tier.id} ${report.tier.name} (${report.configVersion}) seed=${report.seed} hours=${report.hours}`,
    render(header),
    render(widths.map((width) => "-".repeat(width))),
    ...rows.map(render),
    `idle: floor ${report.idle.floorCleared}, gold ${report.idle.gold}, shards ${report.idle.emberShards}, stops at gate ${report.idle.stoppedAtGate ?? "none"}`,
    `offline: ${report.offline.appliedHours}h/${report.offline.requestedHours}h applied (cap ${report.offline.capHours}h), gold ${report.offline.gold}`,
    `active: floor ${report.active.floorCleared}, gold ${report.active.gold}, shards ${report.active.emberShards}, tier gate stopped ${report.active.stoppedAtTierGate}`,
    `economy: ${report.economy.sessionsPerUpgrade === null ? "n/a" : report.economy.sessionsPerUpgrade.toFixed(2)} sessions/upgrade at floor ${report.economy.referenceFloor} (target ${report.economy.targetSessionsMin}-${report.economy.targetSessionsMax}), reachable ${report.economy.upgradeTargetReachable}`,
    `ok: ${report.ok} (sanity ${report.sanity.ok}, unwinnable floors [${report.unwinnableFloors.join(",")}])`,
  ];
  return lines.join("\n");
}

function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`balance-sim: ${error instanceof Error ? error.message : String(error)}`);
    console.error(USAGE);
    process.exitCode = 2;
    return;
  }
  if (options.help) {
    process.stdout.write(USAGE);
    return;
  }
  const validation = validateBalanceConfig(TIER1_BALANCE_CONFIG);
  if (!validation.ok) {
    console.error(`balance-sim: invalid config: ${validation.errors.join("; ")}`);
    process.exitCode = 1;
    return;
  }
  const report = runBalanceSimulation(TIER1_BALANCE_CONFIG, { hours: options.hours, seed: options.seed });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (options.table) console.error(formatTable(report));
  if (!report.ok) process.exitCode = 1;
}

main();
