import { beforeEach, describe, expect, it, vi } from "vitest";
import { SCHEMA_VERSION } from "@/lib/migrations";
import { loadVault } from "@/lib/vault";

type Blob = { ciphertext: string; version: number };
type PutInput = { blobId: string; ciphertext: string; expectedVersion: number; writeToken: string };
type PutResult = { version: number } | { conflict: true; current: Blob | null };

// In-memory store with the real version-CAS contract; ciphertext is plain JSON.
let stored: Blob | null = null;
const getBlob = vi.hoisted(() => vi.fn<(backend: string, id: string) => Promise<Blob | null>>());
const putBlob = vi.hoisted(() => vi.fn<(backend: string, input: PutInput) => Promise<PutResult>>());
vi.mock("@/lib/store", () => ({ getBlob, putBlob }));
vi.mock("@/lib/crypto", () => ({
  encryptJSON: async (_key: CryptoKey, value: unknown) => JSON.stringify(value),
  decryptJSON: async (_key: CryptoKey, ct: string) => JSON.parse(ct),
}));

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- inert placeholder key, only ever handed to mocked crypto
const session = { blobId: "b", key: {} as CryptoKey, writeToken: "w", backend: "local" as const };

beforeEach(() => {
  stored = null;
  getBlob.mockReset().mockImplementation(async () => stored);
  putBlob.mockReset().mockImplementation(async (_backend, input) => {
    const version = stored?.version ?? 0;
    if (input.expectedVersion !== version) return { conflict: true, current: stored };
    stored = { ciphertext: input.ciphertext, version: version + 1 };
    return { version: version + 1 };
  });
});

describe("loadVault", () => {
  it("returns an empty, new vault when nothing is stored", async () => {
    const loaded = await loadVault(session);
    expect(loaded).toMatchObject({ version: 0, isNew: true, upgrade: null });
    expect(putBlob).not.toHaveBeenCalled();
  });

  it("returns a current vault as is, without writing", async () => {
    const data = {
      title: "T",
      links: [],
      settings: {
        previews: false,
        autoloadImages: false,
        metadataEndpoint: "",
        metadataKey: "",
        localServerEnabled: false,
        localServerPort: 8787,
        localServerKey: "",
      },
    };
    stored = { ciphertext: JSON.stringify({ schema: SCHEMA_VERSION, ...data }), version: 7 };
    expect(await loadVault(session)).toEqual({ data, version: 7, isNew: false, upgrade: null });
    expect(putBlob).not.toHaveBeenCalled();
  });

  it("saves an old vault at the current schema, refetches, and reports the upgrade", async () => {
    stored = { ciphertext: JSON.stringify({ title: "Old", links: [] }), version: 3 };
    const onUpgradeStart = vi.fn<(u: { from: number; to: number }) => void>();

    const loaded = await loadVault(session, onUpgradeStart);

    expect(onUpgradeStart).toHaveBeenCalledWith({ from: 0, to: SCHEMA_VERSION });
    expect(JSON.parse(stored.ciphertext)).toMatchObject({
      schema: SCHEMA_VERSION,
      settings: {
        previews: true,
        autoloadImages: true,
        metadataEndpoint: "",
        metadataKey: "",
        localServerEnabled: false,
        localServerPort: 8787,
        localServerKey: "",
      },
    });
    expect(getBlob).toHaveBeenCalledTimes(2);
    expect(loaded).toEqual({
      data: {
        title: "Old",
        links: [],
        settings: {
          previews: true,
          autoloadImages: true,
          metadataEndpoint: "",
          metadataKey: "",
          localServerEnabled: false,
          localServerPort: 8787,
          localServerKey: "",
        },
      },
      version: 4,
      isNew: false,
      upgrade: { from: 0, to: SCHEMA_VERSION },
    });
  });

  it("refetches and retries when another writer wins the race mid-upgrade", async () => {
    stored = { ciphertext: JSON.stringify({ title: "Old", links: [] }), version: 1 };
    putBlob.mockImplementationOnce(async () => {
      stored = { ciphertext: JSON.stringify({ title: "Other tab", links: [] }), version: 2 };
      return { conflict: true, current: stored };
    });

    const loaded = await loadVault(session);
    expect(loaded.data.title).toBe("Other tab");
    expect(loaded.version).toBe(3);
  });
});
