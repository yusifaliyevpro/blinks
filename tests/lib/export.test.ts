import { describe, expect, it } from "vitest";
import { buildExport, exportFilename, ExportError, parseExport, unlockExport } from "@/lib/export";
import { SCHEMA_VERSION } from "@/lib/migrations";
import { emptyVault, type LinkItem, type VaultData } from "@/lib/types";

const link: LinkItem = {
  id: "1",
  url: "https://a.com",
  title: "A",
  description: "d",
  image: "",
  createdAt: 1,
};

const vault: VaultData = {
  ...emptyVault(),
  title: "Reading",
  links: [link],
  settings: { ...emptyVault().settings, previews: false, metadataKey: "secret-key" },
};

function lockedOf(json: string) {
  const file = parseExport(json);
  if (!file.encrypted) throw new Error("expected an encrypted file");
  return file;
}

describe("buildExport (plain)", () => {
  it("writes links only, without title or settings", async () => {
    const { json, password } = await buildExport("links", vault, false);
    expect(password).toBeNull();
    const file = JSON.parse(json);
    expect(file).toEqual({
      format: "blinks-export",
      version: 1,
      encrypted: false,
      payload: { kind: "links", links: [link] },
    });
  });

  it("writes the whole account stamped with the schema version", async () => {
    const { json } = await buildExport("account", vault, false);
    expect(JSON.parse(json).payload).toEqual({ kind: "account", vault: { schema: SCHEMA_VERSION, ...vault } });
  });

  it("round-trips through parseExport", async () => {
    const { json } = await buildExport("account", vault, false);
    expect(parseExport(json)).toEqual({ encrypted: false, payload: { kind: "account", vault } });
  });
});

describe("buildExport (encrypted)", () => {
  it("generates a 40-char alphanumeric password, fresh each time", async () => {
    const a = await buildExport("links", vault, true);
    const b = await buildExport("links", vault, true);
    expect(a.password).toMatch(/^[A-Za-z0-9]{40}$/);
    expect(a.password).not.toBe(b.password);
  });

  it("hides the payload, even its kind", async () => {
    const { json } = await buildExport("account", vault, true);
    expect(Object.keys(JSON.parse(json)).toSorted()).toEqual(["data", "encrypted", "format", "salt", "version"]);
    for (const secret of ["https://a.com", "Reading", "secret-key", "account"]) {
      expect(json).not.toContain(secret);
    }
  });

  it("unlocks with the shown password", async () => {
    const { json, password } = await buildExport("account", vault, true);
    expect(await unlockExport(lockedOf(json), password!)).toEqual({ kind: "account", vault });
  });

  it("ignores spaces around a pasted password", async () => {
    const { json, password } = await buildExport("links", vault, true);
    expect(await unlockExport(lockedOf(json), `  ${password}\n`)).toEqual({ kind: "links", links: [link] });
  });

  it("rejects a wrong password", async () => {
    const { json, password } = await buildExport("links", vault, true);
    const wrong = `${password!.slice(0, -1)}${password!.endsWith("a") ? "b" : "a"}`;
    await expect(unlockExport(lockedOf(json), wrong)).rejects.toThrow(new ExportError("Wrong password."));
  });

  it("rejects a file whose salt was swapped", async () => {
    const one = await buildExport("links", vault, true);
    const other = lockedOf((await buildExport("links", vault, true)).json);
    await expect(unlockExport({ ...lockedOf(one.json), salt: other.salt }, one.password!)).rejects.toThrow(
      "Wrong password.",
    );
  });
});

describe("parseExport", () => {
  const header = { format: "blinks-export", version: 1 };

  it("rejects text that isn't JSON", () => {
    expect(() => parseExport("not json {")).toThrow("This file isn't valid JSON.");
  });

  it("rejects JSON that isn't a Blinks export, including old plain arrays", () => {
    expect(() => parseExport(JSON.stringify([{ url: "https://a.com" }]))).toThrow("This file isn't a Blinks export.");
    expect(() => parseExport(JSON.stringify({ ...header, version: 2 }))).toThrow("This file isn't a Blinks export.");
  });

  it("rejects a Blinks export with a broken payload", () => {
    const file = { ...header, encrypted: false, payload: { kind: "links", links: [{ url: "https://a.com" }] } };
    expect(() => parseExport(JSON.stringify(file))).toThrow("This export is damaged or incomplete.");
  });

  it("migrates an account from an older schema", () => {
    const old = {
      schema: 3,
      title: "Old",
      links: [link],
      settings: { previews: true, autoloadImages: true, metadataEndpoint: "", metadataKey: "" },
    };
    const file = parseExport(JSON.stringify({ ...header, encrypted: false, payload: { kind: "account", vault: old } }));
    expect(file).toEqual({
      encrypted: false,
      payload: {
        kind: "account",
        vault: { ...old, schema: undefined, settings: emptyVault().settings },
      },
    });
  });

  it("asks for a reload when the account is from a newer schema", () => {
    const vaultNext = { schema: SCHEMA_VERSION + 1, ...vault };
    const json = JSON.stringify({ ...header, encrypted: false, payload: { kind: "account", vault: vaultNext } });
    expect(() => parseExport(json)).toThrow(/newer Blinks/);
  });
});

describe("exportFilename", () => {
  it("uses the slugified title, an account suffix and the date", () => {
    expect(exportFilename("My Reading List!", "links")).toMatch(/^my-reading-list-\d{4}-\d{2}-\d{2}\.json$/);
    expect(exportFilename("My Reading List!", "account")).toMatch(/^my-reading-list-account-\d{4}-\d{2}-\d{2}\.json$/);
  });

  it("falls back to blinks when the title has nothing to slug", () => {
    expect(exportFilename("***", "links")).toMatch(/^blinks-\d{4}-\d{2}-\d{2}\.json$/);
  });
});
