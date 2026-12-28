#!/usr/bin/env node
// Minimal static server for the isolated PlayCanvas spike. No dependencies.
import { createServer } from "node:http";
import { createReadStream, existsSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const spikeRoot = path.resolve(here, "..");
const publicDir = path.join(spikeRoot, "public");
const assetsDir = path.join(spikeRoot, "assets");
const playcanvasBuild = path.join(spikeRoot, "node_modules/playcanvas/build/playcanvas.min.mjs");
const meshoptDecoder = path.join(spikeRoot, "node_modules/meshoptimizer/meshopt_decoder.mjs");

const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".png": "image/png",
  ".css": "text/css; charset=utf-8",
};

function resolveFile(urlPath) {
  const clean = decodeURIComponent(urlPath.split("?")[0]);
  const safe = path.posix.normalize(clean);
  if (safe.includes("..")) return null;
  if (safe === "/" || safe === "/index.html") return path.join(publicDir, "index.html");
  if (safe === "/vendor/playcanvas.min.mjs") return playcanvasBuild;
  if (safe === "/vendor/meshopt_decoder.mjs") return meshoptDecoder;
  if (safe.startsWith("/assets/")) {
    const file = path.join(assetsDir, safe.slice("/assets/".length));
    return file.startsWith(assetsDir + path.sep) ? file : null;
  }
  const pub = path.join(publicDir, safe.slice(1));
  return pub.startsWith(publicDir + path.sep) ? pub : null;
}

export function startServer({ port = 0, host = "127.0.0.1" } = {}) {
  const requests = [];
  const server = createServer(async (req, res) => {
    const file = resolveFile(req.url || "/");
    if (!file || !existsSync(file) || !statSync(file).isFile()) {
      requests.push({ path: req.url, status: 404, bytes: 0 });
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("not found\n");
      return;
    }
    try {
      const body = await readFile(file);
      const type = mime[path.extname(file).toLowerCase()] || "application/octet-stream";
      res.writeHead(200, {
        "content-type": type,
        "content-length": body.length,
        "cache-control": "no-store",
        "access-control-allow-origin": "*",
      });
      if (req.method === "HEAD") {
        res.end();
      } else {
        res.end(body);
      }
      requests.push({ path: req.url, status: 200, bytes: body.length });
    } catch (err) {
      requests.push({ path: req.url, status: 500, bytes: 0 });
      res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      res.end(String(err));
    }
  });
  server.spikeRequests = requests;
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      const addr = server.address();
      resolve({ server, port: addr.port, url: `http://${host}:${addr.port}` });
    });
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.PORT || 4173);
  const { url } = await startServer({ port });
  console.log(`PlayCanvas spike server: ${url}`);
  console.log("Open the URL in a WebGL2 browser, or run: npm run spike -- --profile desktop --asset meshopt");
  const stop = () => process.exit(0);
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}
