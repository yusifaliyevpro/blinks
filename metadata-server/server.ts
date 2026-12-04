// Self-hosted Blinks metadata server. Speaks the encrypted protocol in
// src/lib/metadata/protocol.ts, so links never reach the main Blinks deployment.
// It never logs URLs, request bodies or results.

import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { handleHealthRequest, handleMetadataRequest } from "../src/lib/metadata/handler.ts";
import {
  decodeMetadataKey,
  generateMetadataKey,
  importMetadataKey,
  UnauthorizedError,
} from "../src/lib/metadata/protocol.ts";

const VERSION: string = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")).version;
const MAX_BODY_BYTES = 64 * 1024;

export type ServerConfig = {
  key: CryptoKey;
  // "*" or exact origins such as https://blinks.example.com.
  allowedOrigins: string[];
  ratePerMinute: number;
  trustProxy: boolean;
};

class HttpError extends Error {
  status: number;
  constructor(status: number) {
    super(String(status));
    this.status = status;
  }
}

function createRateLimiter(perMinute: number) {
  const hits = new Map<string, { count: number; reset: number }>();
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [ip, h] of hits) if (h.reset <= now) hits.delete(ip);
  }, 60_000);
  sweep.unref();
  return (ip: string): boolean => {
    const now = Date.now();
    const h = hits.get(ip);
    if (!h || h.reset <= now) {
      hits.set(ip, { count: 1, reset: now + 60_000 });
      return true;
    }
    h.count++;
    return h.count <= perMinute;
  };
}

function clientIp(req: IncomingMessage, trustProxy: boolean): string {
  const forwarded = req.headers["x-forwarded-for"];
  if (trustProxy && typeof forwarded === "string") return forwarded.split(",")[0].trim();
  return req.socket.remoteAddress ?? "unknown";
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += buf.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413);
    chunks.push(buf);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400);
  }
}

function setCors(req: IncomingMessage, res: ServerResponse, allowed: string[]): void {
  const origin = req.headers.origin;
  if (allowed.includes("*")) {
    res.setHeader("Access-Control-Allow-Origin", "*");
  } else if (origin && allowed.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

export function createMetadataServer(config: ServerConfig): Server {
  const allow = createRateLimiter(config.ratePerMinute);

  return createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    setCors(req, res, config.allowedOrigins);

    const path = (req.url ?? "/").split("?")[0];

    if (req.method === "OPTIONS") {
      res.setHeader("Access-Control-Allow-Methods", "POST");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type");
      res.setHeader("Access-Control-Max-Age", "600");
      // Chrome asks before a public site may call a server on localhost or the LAN.
      if (req.headers["access-control-request-private-network"] === "true") {
        res.setHeader("Access-Control-Allow-Private-Network", "true");
      }
      res.writeHead(204).end();
      return;
    }

    // Liveness only (Docker HEALTHCHECK); says nothing about the key.
    if (req.method === "GET" && path === "/healthz") {
      res.writeHead(200, { "Content-Type": "text/plain" }).end("ok");
      return;
    }

    if (req.method !== "POST" || (path !== "/v1/metadata" && path !== "/v1/health")) {
      send(res, 404, { error: "not_found" });
      return;
    }

    if (!allow(clientIp(req, config.trustProxy))) {
      send(res, 429, { error: "rate_limited" });
      return;
    }

    try {
      const envelope = await readJson(req);
      const sealed =
        path === "/v1/metadata"
          ? await handleMetadataRequest(config.key, envelope)
          : await handleHealthRequest(config.key, envelope, VERSION);
      send(res, 200, sealed);
    } catch (err) {
      if (err instanceof UnauthorizedError) send(res, 401, { error: "unauthorized" });
      else if (err instanceof HttpError) send(res, err.status, { error: "bad_request" });
      else send(res, 500, { error: "internal" });
    }
  });
}

async function main(): Promise<void> {
  if (process.argv.includes("--generate-key")) {
    console.log(generateMetadataKey());
    return;
  }

  const raw = decodeMetadataKey(process.env.METADATA_KEY ?? "");
  if (!raw) {
    console.error(
      "METADATA_KEY is missing or invalid. It must be the 43-character key from Blinks settings.\n" +
        `Here is a freshly generated one you can use on both sides:\n\n  METADATA_KEY=${generateMetadataKey()}\n`,
    );
    process.exit(1);
  }

  const port = Number(process.env.PORT ?? 8787);
  const host = process.env.HOST ?? "0.0.0.0";
  const server = createMetadataServer({
    key: await importMetadataKey(raw),
    allowedOrigins: (process.env.ALLOWED_ORIGINS ?? "*")
      .split(",")
      .map((o) => o.trim())
      .filter(Boolean),
    ratePerMinute: Number(process.env.RATE_LIMIT_PER_MINUTE ?? 60),
    trustProxy: process.env.TRUST_PROXY === "true",
  });

  server.listen(port, host, () => console.log(`blinks-metadata-server ${VERSION} listening on ${host}:${port}`));
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => server.close(() => process.exit(0)));
  }
}

if (import.meta.main) await main();
