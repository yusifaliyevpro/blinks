import { describe, expect, it } from "vitest";
import { migrateVault, SCHEMA_VERSION, VaultError } from "@/lib/migrations";

const link = { id: "1", url: "https://a.com", title: "A", description: "", image: "", createdAt: 1 };

describe("migrateVault", () => {
  it("treats a payload with no schema as v0 and upgrades it to the current shape", () => {
    const { data, from } = migrateVault({ title: "Old", links: [link] });
    expect(from).toBe(0);
    expect(data).toEqual({ title: "Old", links: [link], settings: { previews: true } });
  });

  it("0 → 1 adds settings with previews on", () => {
    expect(migrateVault({ title: "", links: [] }).data.settings).toEqual({ previews: true });
  });

  it("leaves a current payload untouched and drops the schema stamp", () => {
    const current = { schema: SCHEMA_VERSION, title: "T", links: [link], settings: { previews: false } };
    const { data, from } = migrateVault(current);
    expect(from).toBe(SCHEMA_VERSION);
    expect(data).toEqual({ title: "T", links: [link], settings: { previews: false } });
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
