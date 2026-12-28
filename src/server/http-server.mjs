import fs from "node:fs";
import http from "node:http";
import path from "node:path";

import { createApiHandler } from "./handler.ts";

const READ_CHUNK_LIMIT = 1024 * 1024;
const STATIC_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".bin": "application/octet-stream",
  ".wasm": "application/wasm",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

function resolveStaticFile(staticDir, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  const relative = decoded === "/" ? "/index.html" : decoded;
  const root = path.resolve(staticDir);
  const target = path.resolve(root, `.${relative}`);
  if (target !== root && !target.startsWith(`${root}${path.sep}`)) return null;
  return target;
}

function sendStaticFile(res, filePath, method, bodyAllowed = true) {
  const data = fs.readFileSync(filePath);
  const headers = {
    "content-type": STATIC_TYPES[path.extname(filePath).toLowerCase()] ?? "application/octet-stream",
    "content-length": String(data.length),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  };
  res.writeHead(200, headers);
  res.end(method === "HEAD" || !bodyAllowed ? undefined : data);
}

function serveStatic(req, res, staticDir, pathname) {
  const method = req.method ?? "GET";
  if (method !== "GET" && method !== "HEAD") return false;
  const target = resolveStaticFile(staticDir, pathname);
  if (!target) {
    res.writeHead(403, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
    res.end("forbidden");
    return true;
  }
  try {
    if (fs.statSync(target).isFile()) {
      sendStaticFile(res, target, method);
      return true;
    }
  } catch {
    // fall through to SPA fallback / 404
  }
  if (!path.extname(pathname)) {
    const fallback = path.join(path.resolve(staticDir), "index.html");
    try {
      if (fs.statSync(fallback).isFile()) {
        sendStaticFile(res, fallback, method);
        return true;
      }
    } catch {
      // no index.html in staticDir
    }
  }
  res.writeHead(404, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
  res.end(method === "HEAD" ? undefined : "not found");
  return true;
}

function writeJson(res, response) {
  const payload = JSON.stringify(response.body ?? null);
  const headers = {
    "content-length": String(Buffer.byteLength(payload)),
    ...response.headers,
  };
  res.writeHead(response.status, headers);
  res.end(payload);
}

/**
 * Creates a node:http server around the pure API handler. The default bind is
 * 127.0.0.1:0 (ephemeral loopback port) for tests and local use; the Phase 3
 * service can pass { host: "0.0.0.0", port: <unprivileged port> } for LAN and
 * front it with `tailscale serve --bg http://127.0.0.1:<port>`.
 */
export function createHttpServer(options = {}) {
  const handler = options.handler ?? createApiHandler(options);
  const staticDir = options.staticDir ? path.resolve(options.staticDir) : null;
  const server = http.createServer(async (req, res) => {
    try {
      const pathname = new URL(req.url ?? "/", "http://localhost").pathname;
      if (staticDir && !pathname.startsWith("/api/") && pathname !== "/healthz") {
        if (serveStatic(req, res, staticDir, pathname)) return;
      }
      const chunks = [];
      let total = 0;
      let oversized = false;
      for await (const chunk of req) {
        total += chunk.length;
        if (total > READ_CHUNK_LIMIT) {
          oversized = true;
          continue;
        }
        chunks.push(chunk);
      }
      let body;
      if (oversized) {
        body = " ".repeat(handler.maxBodyBytes + 1);
      } else if (chunks.length > 0) {
        body = Buffer.concat(chunks).toString("utf8");
      }
      const response = handler.handle({
        method: req.method ?? "GET",
        path: req.url ?? "/",
        headers: req.headers,
        body,
        remoteAddress: req.socket.remoteAddress ?? "unknown",
      });
      writeJson(res, response);
    } catch {
      const payload = JSON.stringify({
        error: { code: "internal_error", message: "internal server error" },
        serverTimeMs: Date.now(),
      });
      res.writeHead(500, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "content-length": String(Buffer.byteLength(payload)),
      });
      res.end(payload);
    }
  });
  return { handler, server };
}

export function startHttpServer(options = {}) {
  const { handler, server } = createHttpServer(options);
  const host = options.host ?? "127.0.0.1";
  const port = options.port ?? 0;
  return new Promise((resolve, reject) => {
    const onError = (error) => reject(error);
    server.once("error", onError);
    server.listen(port, host, () => {
      server.removeListener("error", onError);
      const address = server.address();
      const actualPort = address && typeof address === "object" ? address.port : port;
      const urlHost = host === "0.0.0.0" || host === "::" ? "127.0.0.1" : host;
      resolve({
        handler,
        server,
        host,
        port: actualPort,
        url: `http://${urlHost}:${actualPort}`,
        close: () =>
          new Promise((closeResolve, closeReject) => {
            if (typeof server.closeIdleConnections === "function") server.closeIdleConnections();
            if (typeof server.closeAllConnections === "function") server.closeAllConnections();
            server.close((error) => (error ? closeReject(error) : closeResolve()));
          }),
      });
    });
  });
}
