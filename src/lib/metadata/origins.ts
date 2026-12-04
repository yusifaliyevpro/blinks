// Which metadata server origins the page may talk to. Shared by next.config.ts
// (CSP connect-src) and the settings validation, so the two never disagree.

// https anywhere; http only on this machine (browsers treat it as secure).
export function isAllowedServerUrl(u: URL): boolean {
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  return u.protocol === "https:" || (u.protocol === "http:" && local);
}

// NEXT_PUBLIC_METADATA_SERVER_ORIGINS: comma-separated origins, or null when unset
// (any https origin allowed). Throws on a bad entry so a typo fails the build.
export function parseMetadataOrigins(value: string | undefined): string[] | null {
  if (!value?.trim()) return null;
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const u = new URL(entry);
      if (!isAllowedServerUrl(u) || u.origin !== entry.replace(/\/$/, "")) {
        throw new Error(
          `NEXT_PUBLIC_METADATA_SERVER_ORIGINS: "${entry}" must be a bare origin like https://metadata.example.com (http only for localhost).`,
        );
      }
      return u.origin;
    });
}
