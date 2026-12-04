import { describe, expect, it } from "vitest";
import { normalizeEndpoint } from "@/lib/metadata/client";
import { parseMetadataOrigins } from "@/lib/metadata/origins";

describe("parseMetadataOrigins", () => {
  it("returns null when unset or blank (any https origin allowed)", () => {
    expect(parseMetadataOrigins(undefined)).toBeNull();
    expect(parseMetadataOrigins("")).toBeNull();
    expect(parseMetadataOrigins("   ")).toBeNull();
  });

  it("parses one or several comma-separated origins", () => {
    expect(parseMetadataOrigins("https://metadata.example.com")).toEqual(["https://metadata.example.com"]);
    expect(parseMetadataOrigins(" https://a.example , http://localhost:8787,, http://127.0.0.1:9000 ")).toEqual([
      "https://a.example",
      "http://localhost:8787",
      "http://127.0.0.1:9000",
    ]);
  });

  it("accepts a trailing slash on an origin", () => {
    expect(parseMetadataOrigins("https://a.example/")).toEqual(["https://a.example"]);
  });

  it("fails loudly on anything that isn't a bare allowed origin", () => {
    expect(() => parseMetadataOrigins("https://a.example/path")).toThrow("bare origin");
    expect(() => parseMetadataOrigins("http://metadata.example.com")).toThrow("bare origin");
    expect(() => parseMetadataOrigins("ftp://a.example")).toThrow("bare origin");
    expect(() => parseMetadataOrigins("not a url")).toThrow("Invalid URL");
  });
});

describe("normalizeEndpoint with a restricted origin list", () => {
  const allowed = ["https://metadata.example.com", "http://localhost:8787"];

  it("accepts URLs on an allowed origin, including a base path", () => {
    expect(normalizeEndpoint("https://metadata.example.com/", allowed)).toBe("https://metadata.example.com");
    expect(normalizeEndpoint("https://metadata.example.com/blinks", allowed)).toBe(
      "https://metadata.example.com/blinks",
    );
    expect(normalizeEndpoint("http://localhost:8787", allowed)).toBe("http://localhost:8787");
  });

  it("rejects any other origin, including another port on an allowed host", () => {
    expect(normalizeEndpoint("https://other.example", allowed)).toBeNull();
    expect(normalizeEndpoint("http://localhost:9000", allowed)).toBeNull();
    expect(normalizeEndpoint("https://sub.metadata.example.com", allowed)).toBeNull();
  });

  it("allows any https origin when no list is configured", () => {
    expect(normalizeEndpoint("https://other.example", null)).toBe("https://other.example");
  });
});
