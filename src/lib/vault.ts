// The only way vault data enters or leaves the app: every read is migrated to
// the current schema and validated, every write is stamped with it.

import { decryptJSON, encryptJSON, type Session } from "./crypto";
import { migrateVault, SCHEMA_VERSION } from "./migrations";
import { getBlob, putBlob } from "./store";
import { emptyVault, type VaultData } from "./types";

export function sealVault(key: CryptoKey, data: VaultData): Promise<string> {
  return encryptJSON(key, { schema: SCHEMA_VERSION, ...data });
}

// Decrypts and migrates in memory. Throws on a wrong key (AES-GCM auth failure).
export async function openVault(key: CryptoKey, ciphertext: string): Promise<{ data: VaultData; from: number }> {
  return migrateVault(await decryptJSON<unknown>(key, ciphertext));
}

type SchemaUpgrade = { from: number; to: number };

export type LoadedVault = {
  data: VaultData;
  version: number;
  isNew: boolean;
  // Set when this load migrated and saved the vault.
  upgrade: SchemaUpgrade | null;
};

// Fetches the vault, and if it is on an older schema, saves the migrated copy and
// fetches again, so callers only ever see data that is current in storage too.
export async function loadVault(
  session: Session,
  onUpgradeStart?: (upgrade: SchemaUpgrade) => void,
): Promise<LoadedVault> {
  let upgrade: SchemaUpgrade | null = null;

  for (let attempt = 0; attempt < 6; attempt++) {
    const blob = await getBlob(session.backend, session.blobId);
    if (!blob) return { data: emptyVault(), version: 0, isNew: true, upgrade };

    const { data, from } = await openVault(session.key, blob.ciphertext);
    if (from === SCHEMA_VERSION) return { data, version: blob.version, isNew: false, upgrade };

    if (!upgrade) {
      upgrade = { from, to: SCHEMA_VERSION };
      onUpgradeStart?.(upgrade);
    }
    // Success or a version conflict both lead to a refetch on the next pass.
    await putBlob(session.backend, {
      blobId: session.blobId,
      ciphertext: await sealVault(session.key, data),
      expectedVersion: blob.version,
      writeToken: session.writeToken,
    });
  }
  throw new Error("Could not upgrade the vault. Please retry.");
}
