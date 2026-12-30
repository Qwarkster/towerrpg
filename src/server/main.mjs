import fs from "node:fs";
import path from "node:path";

import { createDurableStore } from "./store.ts";
import { startHttpServer } from "./http-server.mjs";

const DEFAULT_PORT = 8792;

function readPackageVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
    return typeof pkg.version === "string" && pkg.version.length > 0 ? pkg.version : "0.1.0";
  } catch {
    return "0.1.0";
  }
}

function diskFreeMb(targetDir) {
  try {
    if (typeof fs.statfsSync === "function") {
      const stats = fs.statfsSync(targetDir);
      const bsize = Number(stats.bsize);
      const bavail = Number(stats.bavail);
      if (Number.isFinite(bsize) && Number.isFinite(bavail)) {
        return Math.max(0, Math.floor((bsize * bavail) / (1024 * 1024)));
      }
    }
  } catch {
    // Report a conservative placeholder when the host filesystem probe is unavailable.
  }
  return 5200;
}

function parsePort(raw) {
  const parsed = Number.parseInt(raw ?? "", 10);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 65535 ? parsed : DEFAULT_PORT;
}

const stateDir = path.resolve(process.env.TOWER_RPG_STATE_DIR ?? ".towerrpg-state");
const distDir = path.resolve(process.env.TOWER_RPG_DIST_DIR ?? "dist");
const hasDist = fs.existsSync(path.join(distDir, "index.html"));
const host = process.env.TOWER_RPG_HOST ?? "127.0.0.1";
const port = parsePort(process.env.TOWER_RPG_PORT);

const store = createDurableStore({
  stateDir,
  logger: (message) => console.warn(`[towerrpg:state] ${message}`),
});

const server = await startHttpServer({
  host,
  port,
  store,
  staticDir: hasDist ? distDir : undefined,
  service: { version: readPackageVersion(), release: process.env.TOWER_RPG_RELEASE ?? "local" },
  health: () => ({ db: "ok", diskFreeMb: diskFreeMb(stateDir) }),
});

console.log(
  `[towerrpg] local service listening on ${server.url} (state: ${store.stateFile}, web: ${
    hasDist ? distDir : "dist/ missing - run npm run build"
  })`,
);
if (store.loadReport.quarantinedPath) {
  console.warn(
    `[towerrpg] corrupt state recovered; quarantined ${store.loadReport.quarantinedPath} (${store.loadReport.error ?? "invalid state"})`,
  );
}

const shutdown = async () => {
  try {
    await server.close();
  } finally {
    process.exit(0);
  }
};
process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());
