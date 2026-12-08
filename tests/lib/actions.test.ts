import { beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod/mini";

const ZodError = z.core.$ZodError;

// Mock every server-only dependency so the actions run in isolation: no real
// Redis, no rate-limiter, no request headers, no network fetch.
const hget = vi.hoisted(() => vi.fn<(...args: string[]) => Promise<string | null>>());
const hgetall = vi.hoisted(() => vi.fn<(id: string) => Promise<Record<string, unknown> | null>>());
const evalScript = vi.hoisted(() => vi.fn<(script: string, keys: string[], args: unknown[]) => Promise<unknown>>());
const blobLimit = vi.hoisted(() => vi.fn<(key: string) => Promise<{ success: boolean }>>());
const metaLimit = vi.hoisted(() => vi.fn<(key: string) => Promise<{ success: boolean }>>());
const headersGet = vi.hoisted(() => vi.fn<(name: string) => string | null>());
const getLinkPreview = vi.hoisted(() => vi.fn<(url: string, opts?: unknown) => Promise<unknown>>());

vi.mock("@/lib/redis", () => ({
  redis: { hgetall, hget, eval: evalScript },
}));
vi.mock("@/lib/ratelimit", () => ({
  blobLimiter: { limit: blobLimit },
  metadataLimiter: { limit: metaLimit },
}));
vi.mock("next/headers", () => ({
  headers: async () => ({ get: headersGet }),
}));
vi.mock("link-preview-js", () => ({ getLinkPreview }));

const { deleteBlob, getBlob, putBlob, fetchMetadata } = await import("@/lib/actions");
const { defaultMetadataKey, importMetadataKey, openResponse, sealRequest } = await import("@/lib/metadata/protocol");

const VALID_ID = "a".repeat(64);

beforeEach(() => {
  // Default: within limits, no IP header present.
  blobLimit.mockResolvedValue({ success: true });
  metaLimit.mockResolvedValue({ success: true });
  headersGet.mockReturnValue(null);
});

describe("getBlob", () => {
  it("returns null when the hash has no ciphertext", async () => {
    hgetall.mockResolvedValue(null);
    expect(await getBlob(VALID_ID)).toBeNull();

    hgetall.mockResolvedValue({ v: 2 });
    expect(await getBlob(VALID_ID)).toBeNull();
  });

  it("returns ciphertext and a numeric version", async () => {
    hgetall.mockResolvedValue({ c: "cipher", v: "5" });
    expect(await getBlob(VALID_ID)).toEqual({ ciphertext: "cipher", version: 5 });
  });

  it("rejects an invalid blobId before touching Redis", async () => {
    await expect(getBlob("not-hex")).rejects.toBeInstanceOf(ZodError);
    expect(hgetall).not.toHaveBeenCalled();
  });

  it("throws and short-circuits when rate-limited", async () => {
    blobLimit.mockResolvedValue({ success: false });
    await expect(getBlob(VALID_ID)).rejects.toThrow(/rate limit/i);
    expect(hgetall).not.toHaveBeenCalled();
  });

  it("derives the rate-limit key from the first forwarded IP", async () => {
    headersGet.mockImplementation((name: string) =>
      name === "x-vercel-forwarded-for" ? "203.0.113.5, 70.0.0.1" : null,
    );
    hgetall.mockResolvedValue({ c: "x", v: 1 });
    await getBlob(VALID_ID);
    expect(blobLimit).toHaveBeenCalledWith("203.0.113.5");
  });
});

describe("putBlob", () => {
  const CIPHERTEXT = "A".repeat(40);
  const TOKEN = "b".repeat(64);
  const input = { blobId: VALID_ID, ciphertext: CIPHERTEXT, expectedVersion: 3, writeToken: TOKEN };

  it("maps an ok CAS result to the new version and forwards the write token", async () => {
    evalScript.mockResolvedValue(["ok", 4]);
    expect(await putBlob(input)).toEqual({ version: 4 });
    // The write token is passed to the Lua script as the third arg (proof of possession).
    expect(evalScript).toHaveBeenCalledWith(expect.any(String), [`blinks:blob:${VALID_ID}`], [CIPHERTEXT, 3, TOKEN]);
  });

  it("maps a conflict with current data to a conflict result", async () => {
    evalScript.mockResolvedValue(["conflict", 7, "other-cipher"]);
    expect(await putBlob(input)).toEqual({
      conflict: true,
      current: { ciphertext: "other-cipher", version: 7 },
    });
  });

  it("maps a conflict with no stored blob to current: null", async () => {
    evalScript.mockResolvedValue(["conflict", 0, null]);
    expect(await putBlob(input)).toEqual({ conflict: true, current: null });
  });

  it("throws (never silently succeeds) when the write token is rejected", async () => {
    evalScript.mockResolvedValue(["unauthorized"]);
    await expect(putBlob(input)).rejects.toThrow(/not authorized/i);
  });

  it("rejects invalid input before touching Redis", async () => {
    await expect(putBlob({ ...input, blobId: "bad" })).rejects.toBeInstanceOf(ZodError);
    await expect(putBlob({ ...input, expectedVersion: -1 })).rejects.toBeInstanceOf(ZodError);
    await expect(putBlob({ ...input, ciphertext: "short" })).rejects.toBeInstanceOf(ZodError);
    await expect(putBlob({ ...input, writeToken: "bad" })).rejects.toBeInstanceOf(ZodError);
    expect(evalScript).not.toHaveBeenCalled();
  });

  it("throws when rate-limited", async () => {
    blobLimit.mockResolvedValue({ success: false });
    await expect(putBlob(input)).rejects.toThrow(/rate limit/i);
    expect(evalScript).not.toHaveBeenCalled();
  });
});

describe("deleteBlob", () => {
  const TOKEN = "c".repeat(64);

  it("runs the token-gated delete script against the namespaced key", async () => {
    evalScript.mockResolvedValue(["ok"]);
    await expect(deleteBlob({ blobId: VALID_ID, writeToken: TOKEN })).resolves.toBeUndefined();
    expect(evalScript).toHaveBeenCalledWith(expect.stringContaining("DEL"), [`blinks:blob:${VALID_ID}`], [TOKEN]);
  });

  it("throws when the write token is rejected", async () => {
    evalScript.mockResolvedValue(["unauthorized"]);
    await expect(deleteBlob({ blobId: VALID_ID, writeToken: TOKEN })).rejects.toThrow(/not authorized/i);
  });

  it("rejects invalid input before touching Redis", async () => {
    evalScript.mockClear();
    await expect(deleteBlob({ blobId: "bad", writeToken: TOKEN })).rejects.toBeInstanceOf(ZodError);
    await expect(deleteBlob({ blobId: VALID_ID, writeToken: "bad" })).rejects.toBeInstanceOf(ZodError);
    expect(evalScript).not.toHaveBeenCalled();
  });

  it("throws when rate-limited", async () => {
    evalScript.mockClear();
    blobLimit.mockResolvedValue({ success: false });
    await expect(deleteBlob({ blobId: VALID_ID, writeToken: TOKEN })).rejects.toThrow(/rate limit/i);
    expect(evalScript).not.toHaveBeenCalled();
  });
});

async function roundTrip(url: string) {
  const key = await defaultMetadataKey(process.env.NEXT_PUBLIC_KDF_SALT ?? "");
  const request = await sealRequest(key, "metadata", { url });
  return openResponse(key, "metadata", request.iv, await fetchMetadata(request));
}

describe("fetchMetadata (default backend, encrypted)", () => {
  it("decrypts the request, fetches, and returns encrypted metadata", async () => {
    getLinkPreview.mockResolvedValue({
      title: "Real Title",
      description: "A description",
      images: ["https://cdn/a.png"],
    });
    expect(await roundTrip("https://example.com/post")).toEqual({
      title: "Real Title",
      description: "A description",
      image: "https://cdn/a.png",
    });
    expect(getLinkPreview).toHaveBeenCalledWith("https://example.com/post", expect.any(Object));
  });

  it("rejects a plain (unencrypted) or foreign-key request before fetching", async () => {
    // @ts-expect-error plain URLs are no longer accepted
    await expect(fetchMetadata("https://example.com")).rejects.toThrow("rejected");
    const otherKey = await importMetadataKey(new Uint8Array(32));
    await expect(fetchMetadata(await sealRequest(otherKey, "metadata", { url: "https://a.com" }))).rejects.toThrow(
      "rejected",
    );
    expect(getLinkPreview).not.toHaveBeenCalled();
  });

  it("throws when the metadata limiter is exhausted", async () => {
    metaLimit.mockResolvedValue({ success: false });
    await expect(roundTrip("https://example.com")).rejects.toThrow(/rate limit/i);
    expect(getLinkPreview).not.toHaveBeenCalled();
  });
});
