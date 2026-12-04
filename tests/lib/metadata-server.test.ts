import type { Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  decodeMetadataKey,
  generateMetadataKey,
  importMetadataKey,
  openResponse,
  sealRequest,
} from "@/lib/metadata/protocol";

const getLinkPreview = vi.hoisted(() => vi.fn<(url: string, opts?: unknown) => Promise<unknown>>());
vi.mock("link-preview-js", () => ({ getLinkPreview }));

const { createMetadataServer } = await import("../../metadata-server/server.ts");

function portOf(s: Server): number {
  const address = s.address();
  if (address === null || typeof address === "string") throw new Error("server is not listening on a port");
  return address.port;
}

const key = await importMetadataKey(decodeMetadataKey(generateMetadataKey())!);
const server = createMetadataServer({ key, allowedOrigins: ["*"], ratePerMinute: 1000, trustProxy: false });
let base = "";

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${portOf(server)}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  getLinkPreview.mockReset();
});

function post(path: string, body: unknown) {
  return fetch(`${base}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://blinks.example" },
    body: JSON.stringify(body),
  });
}

describe("metadata server", () => {
  it("answers an encrypted metadata request with an encrypted result", async () => {
    getLinkPreview.mockResolvedValue({ title: "Hello", description: "World", images: ["https://cdn/x.png"] });
    const request = await sealRequest(key, "metadata", { url: "https://example.com/a" });

    const res = await post("/v1/metadata", request);
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    const sealed = await res.json();
    expect(JSON.stringify(sealed)).not.toContain("Hello");
    expect(await openResponse(key, "metadata", request.iv, sealed)).toEqual({
      title: "Hello",
      description: "World",
      image: "https://cdn/x.png",
    });
  });

  it("reports health (API version and server version) only to key holders", async () => {
    const request = await sealRequest(key, "health", {});
    const res = await post("/v1/health", request);
    expect(await openResponse(key, "health", request.iv, await res.json())).toMatchObject({ ok: true, api: 1 });
  });

  it("returns 401 for a wrong key or a plain request, without fetching", async () => {
    const otherKey = await importMetadataKey(decodeMetadataKey(generateMetadataKey())!);
    expect((await post("/v1/metadata", await sealRequest(otherKey, "metadata", { url: "https://a.com" }))).status).toBe(
      401,
    );
    expect((await post("/v1/metadata", { url: "https://a.com" })).status).toBe(401);
    expect(getLinkPreview).not.toHaveBeenCalled();
  });

  it("allows Chrome's private-network preflight so http://localhost works from the live site", async () => {
    const res = await fetch(`${base}/v1/metadata`, {
      method: "OPTIONS",
      headers: {
        Origin: "https://blinks.example",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Private-Network": "true",
      },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-private-network")).toBe("true");
    expect(res.headers.get("access-control-allow-headers")).toMatch(/content-type/i);
  });

  it("exposes a plain liveness check and 404s everything else", async () => {
    expect(await (await fetch(`${base}/healthz`)).text()).toBe("ok");
    expect((await fetch(`${base}/v1/metadata`)).status).toBe(404);
    expect((await post("/elsewhere", {})).status).toBe(404);
  });

  it("only echoes allowed origins when restricted", async () => {
    const restricted = createMetadataServer({
      key,
      allowedOrigins: ["https://mine.example"],
      ratePerMinute: 1000,
      trustProxy: false,
    });
    await new Promise<void>((resolve) => restricted.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${portOf(restricted)}/healthz`;
    const mine = await fetch(url, { headers: { Origin: "https://mine.example" } });
    const other = await fetch(url, { headers: { Origin: "https://other.example" } });
    await new Promise<void>((resolve) => restricted.close(() => resolve()));
    expect(mine.headers.get("access-control-allow-origin")).toBe("https://mine.example");
    expect(other.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("rate-limits per IP", async () => {
    const limited = createMetadataServer({ key, allowedOrigins: ["*"], ratePerMinute: 1, trustProxy: false });
    await new Promise<void>((resolve) => limited.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${portOf(limited)}/v1/health`;
    const send = async () =>
      (
        await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(await sealRequest(key, "health", {})),
        })
      ).status;
    const first = await send();
    const second = await send();
    await new Promise<void>((resolve) => limited.close(() => resolve()));
    expect(first).toBe(200);
    expect(second).toBe(429);
  });
});
