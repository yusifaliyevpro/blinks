import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as ClientModule from "@/lib/metadata/client";
import type { LinkMetadata, VaultSettings } from "@/lib/types";

type Backend = { metadataEndpoint: string; metadataKey: string };
type Health = { state: string; version?: string };

const checkHealth = vi.hoisted(() => vi.fn<(b: Backend) => Promise<Health>>());
const requestMetadata = vi.hoisted(() => vi.fn<(b: Backend, url: string) => Promise<LinkMetadata>>());

vi.mock("@/lib/actions", () => ({}));
vi.mock("@/lib/metadata/client", async (importOriginal) => ({
  ...(await importOriginal<typeof ClientModule>()),
  checkHealth,
  requestMetadata,
}));

const { createMetadataRouter } = await import("@/lib/metadata/router");
const { MetadataBackendError } = await import("@/lib/metadata/client");

const LOCAL = "http://localhost:8787";
const meta = (title: string): LinkMetadata => ({ title, description: "", image: "" });

function settings(over: Partial<VaultSettings> = {}): VaultSettings {
  return {
    previews: true,
    autoloadImages: true,
    metadataEndpoint: "",
    metadataKey: "",
    localServerEnabled: true,
    localServerPort: 8787,
    localServerKey: "local-key",
    ...over,
  };
}

const usedLocal = () => requestMetadata.mock.calls.filter(([b]) => b.metadataEndpoint === LOCAL).length;
const usedConfigured = () => requestMetadata.mock.calls.filter(([b]) => b.metadataEndpoint !== LOCAL).length;

beforeEach(() => {
  checkHealth.mockReset().mockResolvedValue({ state: "healthy", version: "1.0.0" });
  requestMetadata
    .mockReset()
    .mockImplementation(async (b) => meta(b.metadataEndpoint === LOCAL ? "local" : "configured"));
});

describe("createMetadataRouter", () => {
  it("uses the configured backend and never probes when the local server is off", async () => {
    const router = createMetadataRouter();
    const s = settings({ localServerEnabled: false });
    router.probe(s);
    expect(await router.fetch(s, "https://a.com")).toEqual(meta("configured"));
    expect(checkHealth).not.toHaveBeenCalled();
  });

  it("sends previews to a running local server first, with its own key", async () => {
    const router = createMetadataRouter();
    expect(await router.fetch(settings(), "https://a.com")).toEqual(meta("local"));
    expect(checkHealth).toHaveBeenCalledWith({ metadataEndpoint: LOCAL, metadataKey: "local-key" });
    expect(requestMetadata).toHaveBeenCalledWith(
      { metadataEndpoint: LOCAL, metadataKey: "local-key" },
      "https://a.com",
    );
    expect(usedConfigured()).toBe(0);
  });

  it("waits for the probe, so the first link doesn't slip past a local server still being checked", async () => {
    let finish!: (h: Health) => void;
    checkHealth.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const router = createMetadataRouter();
    router.probe(settings());

    const pending = router.fetch(settings(), "https://a.com");
    finish({ state: "healthy" });
    expect(await pending).toEqual(meta("local"));
    expect(checkHealth).toHaveBeenCalledOnce();
  });

  it("uses the configured backend when the local server isn't running", async () => {
    checkHealth.mockResolvedValue({ state: "unreachable" });
    const router = createMetadataRouter();
    expect(await router.fetch(settings(), "https://a.com")).toEqual(meta("configured"));
    expect(usedLocal()).toBe(0);
  });

  it("falls back mid-visit when the local server stops, then skips it for the rest of the visit", async () => {
    const router = createMetadataRouter();
    expect(await router.fetch(settings(), "https://one.com")).toEqual(meta("local"));

    requestMetadata.mockImplementation(async (b) => {
      if (b.metadataEndpoint === LOCAL) throw new MetadataBackendError("unreachable");
      return meta("configured");
    });
    expect(await router.fetch(settings(), "https://two.com")).toEqual(meta("configured"));
    expect(await router.fetch(settings(), "https://three.com")).toEqual(meta("configured"));

    expect(usedLocal()).toBe(2); // one success, one failure, then never again
    expect(checkHealth).toHaveBeenCalledOnce();
  });

  it("keeps using the local server after one page's preview fails (only that link falls back)", async () => {
    const router = createMetadataRouter();
    requestMetadata.mockImplementation(async (b, url) => {
      if (b.metadataEndpoint === LOCAL && url === "https://odd.example") throw new MetadataBackendError("incompatible");
      return meta(b.metadataEndpoint === LOCAL ? "local" : "configured");
    });

    expect(await router.fetch(settings(), "https://odd.example")).toEqual(meta("configured"));
    expect(await router.fetch(settings(), "https://next.example")).toEqual(meta("local"));
  });

  it("drops the local server for the visit when it rejects the key", async () => {
    const router = createMetadataRouter();
    requestMetadata.mockImplementation(async (b) => {
      if (b.metadataEndpoint === LOCAL) throw new MetadataBackendError("bad-key");
      return meta("configured");
    });
    await router.fetch(settings(), "https://one.example");
    await router.fetch(settings(), "https://two.example");
    expect(usedLocal()).toBe(1);
  });

  it("falls back to the configured custom server, not only the default", async () => {
    checkHealth.mockResolvedValue({ state: "unreachable" });
    const router = createMetadataRouter();
    await router.fetch(settings({ metadataEndpoint: "https://bmta.example", metadataKey: "vps-key" }), "https://a.com");
    expect(requestMetadata).toHaveBeenCalledWith(
      expect.objectContaining({ metadataEndpoint: "https://bmta.example", metadataKey: "vps-key" }),
      "https://a.com",
    );
  });

  it("probes again only when the local server settings change", async () => {
    const router = createMetadataRouter();
    router.probe(settings());
    router.probe(settings({ autoloadImages: false }));
    expect(checkHealth).toHaveBeenCalledOnce();

    router.probe(settings({ localServerPort: 9000 }));
    expect(checkHealth).toHaveBeenCalledTimes(2);
    expect(checkHealth).toHaveBeenLastCalledWith({
      metadataEndpoint: "http://localhost:9000",
      metadataKey: "local-key",
    });
  });

  it("tries the local server again after its settings change, even if it failed earlier", async () => {
    checkHealth.mockResolvedValue({ state: "unreachable" });
    const router = createMetadataRouter();
    await router.fetch(settings(), "https://a.com");

    checkHealth.mockResolvedValue({ state: "healthy" });
    expect(await router.fetch(settings({ localServerKey: "new-key" }), "https://b.com")).toEqual(meta("local"));
  });
});
