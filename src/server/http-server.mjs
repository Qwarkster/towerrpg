import http from "node:http";

import { createApiHandler } from "./handler.ts";

const READ_CHUNK_LIMIT = 1024 * 1024;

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
  const server = http.createServer(async (req, res) => {
    try {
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
