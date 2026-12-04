import { describe, expect, it } from "vitest";
import {
  decodeMetadataKey,
  defaultMetadataKey,
  encodeMetadataKey,
  generateMetadataKey,
  importMetadataKey,
  openRequest,
  openResponse,
  sealRequest,
  sealResponse,
  UnauthorizedError,
} from "@/lib/metadata/protocol";

async function keyFrom(text: string) {
  return importMetadataKey(decodeMetadataKey(text)!);
}

describe("metadata keys", () => {
  it("generates 43-char base64url keys that decode to 32 bytes", () => {
    const text = generateMetadataKey();
    expect(text).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(decodeMetadataKey(text)).toHaveLength(32);
  });

  it("round-trips encode and decode, ignoring surrounding whitespace", () => {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    expect([...decodeMetadataKey(`  ${encodeMetadataKey(bytes)}\n`)!]).toEqual([...bytes]);
  });

  it("accepts only the canonical spelling (the last char's 2 unused bits must be zero)", () => {
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const canonical = generateMetadataKey();
    const last = alphabet.indexOf(canonical.at(-1)!);
    expect(last & 3).toBe(0);
    expect(decodeMetadataKey(canonical)).not.toBeNull();
    // e.g. "...0" vs "...1"/"...2"/"...3": same 32 bytes, so only the first is valid.
    for (const low of [1, 2, 3]) {
      expect(decodeMetadataKey(`${canonical.slice(0, -1)}${alphabet[last | low]}`)).toBeNull();
    }
  });

  it("rejects malformed keys", () => {
    expect(decodeMetadataKey("")).toBeNull();
    expect(decodeMetadataKey("short")).toBeNull();
    expect(decodeMetadataKey(`${generateMetadataKey()}x`)).toBeNull();
    expect(decodeMetadataKey("!".repeat(43))).toBeNull();
  });
});

describe("request / response envelopes", () => {
  it("round-trips a request and its response, and nothing is plain text", async () => {
    const key = await keyFrom(generateMetadataKey());
    const request = await sealRequest(key, "metadata", { url: "https://secret.example/path" });
    expect(JSON.stringify(request)).not.toContain("secret.example");

    const { body, iv } = await openRequest(key, "metadata", request);
    expect(body.url).toBe("https://secret.example/path");

    const response = await sealResponse(key, "metadata", iv, { title: "T" });
    expect(await openResponse(key, "metadata", request.iv, response)).toEqual({ title: "T" });
  });

  it("rejects a request sealed with a different key", async () => {
    const request = await sealRequest(await keyFrom(generateMetadataKey()), "metadata", { url: "https://a.com" });
    await expect(openRequest(await keyFrom(generateMetadataKey()), "metadata", request)).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
  });

  it("rejects a request replayed as a different operation", async () => {
    const key = await keyFrom(generateMetadataKey());
    const request = await sealRequest(key, "health", {});
    await expect(openRequest(key, "metadata", request)).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it("rejects a stale request (outside the clock-skew window)", async () => {
    const key = await keyFrom(generateMetadataKey());
    const request = await sealRequest(key, "metadata", { url: "https://a.com" });
    await expect(openRequest(key, "metadata", request, Date.now() + 10 * 60_000)).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
  });

  it("rejects a tampered ciphertext and malformed envelopes", async () => {
    const key = await keyFrom(generateMetadataKey());
    const request = await sealRequest(key, "metadata", { url: "https://a.com" });
    const flipped = { ...request, ct: `${request.ct.slice(0, -4)}AAAA` };
    await expect(openRequest(key, "metadata", flipped)).rejects.toBeInstanceOf(UnauthorizedError);
    await expect(openRequest(key, "metadata", "https://a.com")).rejects.toBeInstanceOf(UnauthorizedError);
    await expect(openRequest(key, "metadata", { iv: "x", ct: "y" })).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it("binds a response to its request, so responses can't be swapped", async () => {
    const key = await keyFrom(generateMetadataKey());
    const a = await sealRequest(key, "metadata", { url: "https://a.com" });
    const b = await sealRequest(key, "metadata", { url: "https://b.com" });
    const responseToB = await sealResponse(key, "metadata", b.iv, { title: "B" });
    await expect(openResponse(key, "metadata", a.iv, responseToB)).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it("derives the same default key from the same salt, and a different one from another", async () => {
    const k1 = await defaultMetadataKey("salt-one-0123456789");
    const k2 = await defaultMetadataKey("salt-one-0123456789");
    const k3 = await defaultMetadataKey("salt-two-0123456789");
    const request = await sealRequest(k1, "metadata", { url: "https://a.com" });
    await expect(openRequest(k2, "metadata", request)).resolves.toBeDefined();
    await expect(openRequest(k3, "metadata", request)).rejects.toBeInstanceOf(UnauthorizedError);
  });
});
