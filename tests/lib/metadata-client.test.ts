import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleHealthRequest, handleMetadataRequest } from "@/lib/metadata/handler";
import { decodeMetadataKey, generateMetadataKey, importMetadataKey } from "@/lib/metadata/protocol";

const getLinkPreview = vi.hoisted(() => vi.fn<(url: string, opts?: unknown) => Promise<unknown>>());
const fetchViaDefault = vi.hoisted(() => vi.fn<(envelope: unknown) => Promise<unknown>>());
vi.mock("link-preview-js", () => ({ getLinkPreview }));
vi.mock("@/lib/actions", () => ({ fetchMetadata: fetchViaDefault }));

const { checkHealth, isValidPort, localBackend, normalizeEndpoint, requestMetadata } =
  await import("@/lib/metadata/client");

const KEY_TEXT = generateMetadataKey();
const serverKey = await importMetadataKey(decodeMetadataKey(KEY_TEXT)!);
const custom = { metadataEndpoint: "https://meta.example", metadataKey: KEY_TEXT };
const fallback = {
  metadataEndpoint: "",
  metadataKey: "",
  localServerEnabled: false,
  localServerPort: 8787,
  localServerKey: "",
};

// A fake self-hosted server: the real handler behind a mocked fetch.
const fetchMock = vi.fn<(input: string, init: RequestInit) => Promise<Response>>();

beforeEach(() => {
  getLinkPreview.mockReset().mockResolvedValue({ title: "T", description: "D", images: ["https://cdn/i.png"] });
  fetchViaDefault.mockReset();
  fetchMock.mockReset().mockImplementation(async (input, init) => {
    const envelope: unknown = JSON.parse(typeof init.body === "string" ? init.body : "null");
    try {
      const sealed = input.endsWith("/v1/health")
        ? await handleHealthRequest(serverKey, envelope, "9.9.9")
        : await handleMetadataRequest(serverKey, envelope);
      return Response.json(sealed);
    } catch {
      return Response.json({ error: "unauthorized" }, { status: 401 });
    }
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("normalizeEndpoint", () => {
  it("accepts https anywhere and http only on this machine", () => {
    expect(normalizeEndpoint("https://meta.example/")).toBe("https://meta.example");
    expect(normalizeEndpoint(" https://meta.example/base/ ")).toBe("https://meta.example/base");
    expect(normalizeEndpoint("http://localhost:8787")).toBe("http://localhost:8787");
    expect(normalizeEndpoint("http://127.0.0.1:8787")).toBe("http://127.0.0.1:8787");
    expect(normalizeEndpoint("http://meta.example")).toBeNull();
    expect(normalizeEndpoint("ftp://meta.example")).toBeNull();
    expect(normalizeEndpoint("https://user:pw@meta.example")).toBeNull();
    expect(normalizeEndpoint("https://meta.example/?x=1")).toBeNull();
    expect(normalizeEndpoint("nope")).toBeNull();
  });
});

describe("requestMetadata", () => {
  it("sends the link to the custom server encrypted, never in plain text", async () => {
    expect(await requestMetadata(custom, "https://secret.example/page")).toEqual({
      title: "T",
      description: "D",
      image: "https://cdn/i.png",
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://meta.example/v1/metadata");
    expect(init.body).not.toContain("secret.example");
    expect(init.credentials).toBe("omit");
    expect(fetchViaDefault).not.toHaveBeenCalled();
  });

  it("never falls back to the default backend when the custom server fails", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(requestMetadata(custom, "https://a.com")).rejects.toThrow("unreachable");
    expect(fetchViaDefault).not.toHaveBeenCalled();
  });

  it("keeps the preview when a server sends an oversized or embedded image (drops just the image)", async () => {
    const { openRequest, sealResponse } = await import("@/lib/metadata/protocol");
    fetchMock.mockImplementation(async (_input, init) => {
      const { iv } = await openRequest(
        serverKey,
        "metadata",
        JSON.parse(typeof init.body === "string" ? init.body : "null"),
      );
      return Response.json(
        await sealResponse(serverKey, "metadata", iv, {
          title: "t".repeat(5000),
          description: "Desc",
          image: `data:image/png;base64,${"A".repeat(15_000)}`,
        }),
      );
    });
    const meta = await requestMetadata(custom, "https://www.instagram.com/someone");
    expect(meta.image).toBe("");
    expect(meta.description).toBe("Desc");
    expect(meta.title.length).toBeLessThanOrEqual(300);
  });

  it("drops a non-http(s) image URL from an untrusted server", async () => {
    getLinkPreview.mockResolvedValue({ title: "T", description: "", images: ["javascript:alert(1)"] });
    expect((await requestMetadata(custom, "https://a.com")).image).toBe("");
  });

  it("uses the default backend through the same encrypted protocol when no server is set", async () => {
    const { defaultMetadataKey } = await import("@/lib/metadata/protocol");
    const defaultKey = await defaultMetadataKey(process.env.NEXT_PUBLIC_KDF_SALT ?? "");
    fetchViaDefault.mockImplementation((envelope) => handleMetadataRequest(defaultKey, envelope));

    expect((await requestMetadata(fallback, "https://a.com")).title).toBe("T");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(JSON.stringify(fetchViaDefault.mock.calls[0][0])).not.toContain("a.com");
  });
});

describe("checkHealth", () => {
  it("reports a healthy server with its version", async () => {
    expect(await checkHealth(custom)).toEqual({ state: "healthy", version: "9.9.9" });
  });

  it("reports a wrong key", async () => {
    expect(await checkHealth({ ...custom, metadataKey: generateMetadataKey() })).toEqual({ state: "bad-key" });
  });

  it("reports an unreachable server", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    expect(await checkHealth(custom)).toEqual({ state: "unreachable" });
  });

  it("reports a server that isn't a Blinks metadata server", async () => {
    fetchMock.mockResolvedValue(new Response("<html>", { status: 404 }));
    expect(await checkHealth(custom)).toEqual({ state: "incompatible" });
  });

  it("validates the URL and key before any request", async () => {
    expect(await checkHealth({ ...custom, metadataEndpoint: "http://meta.example" })).toEqual({ state: "invalid-url" });
    expect(await checkHealth({ ...custom, metadataKey: "nope" })).toEqual({ state: "invalid-key" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("localBackend", () => {
  const local = { localServerEnabled: true, localServerPort: 8787, localServerKey: KEY_TEXT };

  it("points at http://localhost:<port> with the local server's own key", () => {
    expect(localBackend(local)).toEqual({ metadataEndpoint: "http://localhost:8787", metadataKey: KEY_TEXT });
    expect(localBackend({ ...local, localServerPort: 9000 })?.metadataEndpoint).toBe("http://localhost:9000");
  });

  it("is null when switched off or the port is invalid", () => {
    expect(localBackend({ ...local, localServerEnabled: false })).toBeNull();
    expect(localBackend({ ...local, localServerPort: 0 })).toBeNull();
    expect(localBackend({ ...local, localServerPort: 70_000 })).toBeNull();
  });

  it("validates ports", () => {
    expect(isValidPort(1)).toBe(true);
    expect(isValidPort(65_535)).toBe(true);
    expect(isValidPort(0)).toBe(false);
    expect(isValidPort(65_536)).toBe(false);
    expect(isValidPort(80.5)).toBe(false);
  });
});
