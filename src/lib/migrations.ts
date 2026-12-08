// Vault payload schema migrations. Entry i upgrades a decrypted payload from
// schema i to i + 1. Append only: never edit or reorder a migration once shipped.

import * as z from "zod/mini";
import type { VaultData } from "./types";

type RawVault = Record<string, unknown>;

const migrations: ReadonlyArray<(vault: RawVault) => RawVault> = [
  // 0 → 1: per-vault settings.
  (v) => ({ ...v, settings: { previews: true } }),
  // 1 → 2: load preview images automatically on open.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- v1 always has a settings object
  (v) => ({ ...v, settings: { ...(v.settings as object), autoloadImages: true } }),
  // 2 → 3: self-hosted metadata server (empty endpoint = the default backend).
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- v2 always has a settings object
  (v) => ({ ...v, settings: { ...(v.settings as object), metadataEndpoint: "", metadataKey: "" } }),
  // 3 → 4: optional metadata server on this computer, tried before the configured one.
  (v) => withSettings(v, { localServerEnabled: false, localServerPort: 8787, localServerKey: "" }),
];

// For new migrations: adds settings fields without a cast.
function withSettings(v: RawVault, added: RawVault): RawVault {
  const current = typeof v.settings === "object" && v.settings !== null ? v.settings : {};
  return { ...v, settings: { ...current, ...added } };
}

export const SCHEMA_VERSION = migrations.length;

export const linkSchema = z.object({
  id: z.string(),
  url: z.string(),
  title: z.string(),
  description: z.string(),
  image: z.string(),
  createdAt: z.number(),
});

// The exact shape of the current schema; every migration must end here.
const vaultSchema = z.object({
  title: z.string(),
  links: z.array(linkSchema),
  settings: z.object({
    previews: z.boolean(),
    autoloadImages: z.boolean(),
    metadataEndpoint: z.string(),
    metadataKey: z.string(),
    localServerEnabled: z.boolean(),
    localServerPort: z.int().check(z.minimum(1), z.maximum(65_535)),
    localServerKey: z.string(),
  }),
});

export class VaultError extends Error {
  constructor(
    message: string,
    readonly reason: "too-new" | "invalid",
  ) {
    super(message);
    this.name = "VaultError";
  }
}

function schemaOf(raw: RawVault): number {
  // Payloads written before versioning existed carry no `schema` field.
  return typeof raw.schema === "number" ? raw.schema : 0;
}

// Upgrades a decrypted payload to the current schema and validates it.
// `from` below SCHEMA_VERSION tells the caller it must persist the result before using it.
export function migrateVault(raw: unknown): { data: VaultData; from: number } {
  if (typeof raw !== "object" || raw === null) {
    throw new VaultError("This vault's data is unreadable.", "invalid");
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- narrowed to a non-null object above
  let vault = raw as RawVault;
  const from = schemaOf(vault);
  if (from > SCHEMA_VERSION) {
    throw new VaultError("Blinks was updated. Reload the page to continue.", "too-new");
  }

  for (let i = from; i < SCHEMA_VERSION; i++) vault = migrations[i](vault);

  const parsed = vaultSchema.safeParse(vault);
  if (!parsed.success) {
    throw new VaultError("This vault's data doesn't match the expected format.", "invalid");
  }
  return { data: parsed.data, from };
}
