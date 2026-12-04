import { describe, expect, it } from "vitest";
import { migrateVault, SCHEMA_VERSION, VaultError } from "@/lib/migrations";

const link = { id: "1", url: "https://a.com", title: "A", description: "", image: "", createdAt: 1 };

describe("migrateVault", () => {
  it("3 → 4 adds the local server, off on port 8787, and keeps other settings", () => {
    const v3 = {
      schema: 3,
      title: "",
      links: [],
      settings: { previews: false, autoloadImages: true, metadataEndpoint: "https://m.example", metadataKey: "k" },
    };
    expect(migrateVault(v3).data.settings).toEqual({
      previews: false,
      autoloadImages: true,
      metadataEndpoint: "https://m.example",
      metadataKey: "k",
      localServerEnabled: false,
      localServerPort: 8787,
      localServerKey: "",
    });
  });

  it("2 → 3 adds an empty metadata server (the default backend) and keeps other settings", () => {
    const v2 = { schema: 2, title: "", links: [], settings: { previews: false, autoloadImages: false } };
    expect(migrateVault(v2).data.settings).toMatchObject({
      previews: false,
      autoloadImages: false,
      metadataEndpoint: "",
      metadataKey: "",
    });
  });

  it("treats a payload with no schema as v0 and upgrades it to the current shape", () => {
    const { data, from } = migrateVault({ title: "Old", links: [link] });
    expect(from).toBe(0);
    expect(data).toEqual({
      title: "Old",
      links: [link],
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
  });

  it("1 → 2 adds autoloadImages on and keeps the existing previews choice", () => {
    const { data, from } = migrateVault({ schema: 1, title: "", links: [], settings: { previews: false } });
    expect(from).toBe(1);
    expect(data.settings).toMatchObject({ previews: false, autoloadImages: true });
  });

  it("leaves a current payload untouched and drops the schema stamp", () => {
    const current = {
      schema: SCHEMA_VERSION,
      title: "T",
      links: [link],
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
    const { data, from } = migrateVault(current);
    expect(from).toBe(SCHEMA_VERSION);
    expect(data).toEqual({
      title: "T",
      links: [link],
      settings: {
        previews: false,
        autoloadImages: false,
        metadataEndpoint: "",
        metadataKey: "",
        localServerEnabled: false,
        localServerPort: 8787,
        localServerKey: "",
      },
    });
  });

  it("rejects a payload from a newer schema than this code knows", () => {
    expect(() => migrateVault({ schema: SCHEMA_VERSION + 1, title: "", links: [] })).toThrow(
      expect.objectContaining({ reason: "too-new" }),
    );
  });

  it("rejects a payload that doesn't match the current shape after migrating", () => {
    expect(() => migrateVault({ title: 5, links: [] })).toThrow(VaultError);
    expect(() => migrateVault(null)).toThrow(VaultError);
  });
});
