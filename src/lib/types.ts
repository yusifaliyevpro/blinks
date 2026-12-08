// Where the encrypted blob lives. "redis" = the server-side store;
// "local" = this browser's IndexedDB (offline, single-device). The choice never
// touches the crypto — only the write destination changes.
export type StorageBackend = "redis" | "local";

type EncryptedBlob = {
  ciphertext: string;
  version: number;
};

export type GetBlobResult = EncryptedBlob | null;

export type PutBlobInput = {
  blobId: string;
  ciphertext: string;
  expectedVersion: number;
  writeToken: string;
};

export type DeleteBlobInput = {
  blobId: string;
  writeToken: string;
};

export type PutBlobResult = { version: number } | { conflict: true; current: EncryptedBlob | null };

export type LinkMetadata = {
  title: string;
  description: string;
  image: string;
};

export type LinkItem = LinkMetadata & {
  id: string;
  url: string;
  createdAt: number;
};

// Per-vault preferences, encrypted with the vault so the server never sees them.
export type VaultSettings = {
  // Off means a new link's URL is never sent to the server for OG metadata.
  previews: boolean;
  // Off means preview images (third-party hosts, which see the IP) wait for an explicit click.
  autoloadImages: boolean;
  // Self-hosted metadata server base URL; "" means the default backend.
  metadataEndpoint: string;
  // 43-char key shared with that server (see metadata/protocol.ts).
  metadataKey: string;
  // Try a metadata server on http://localhost:<port> first, with its own key.
  localServerEnabled: boolean;
  localServerPort: number;
  localServerKey: string;
};

// The full decrypted vault payload at the current schema (see migrations.ts).
export type VaultData = {
  title: string;
  links: LinkItem[];
  settings: VaultSettings;
};

export function emptyVault(): VaultData {
  return {
    title: "",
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
  };
}
