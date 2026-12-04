// Server side of the metadata protocol, used by both the Vercel action and the
// self-hosted metadata server. Never logs URLs, envelopes or results.

import { getMetadata, isFetchableUrl } from "./core.ts";
import { METADATA_API_VERSION, openRequest, sealResponse, UnauthorizedError, type Envelope } from "./protocol.ts";

export async function handleMetadataRequest(key: CryptoKey, envelope: unknown): Promise<Envelope> {
  const { body, iv } = await openRequest(key, "metadata", envelope);
  const url = typeof body.url === "string" ? body.url : "";
  // Only key holders get this far, so a bad URL is a client bug, not an attack.
  if (!isFetchableUrl(url)) throw new UnauthorizedError("Metadata request rejected.");
  return sealResponse(key, "metadata", iv, await getMetadata(url));
}

export async function handleHealthRequest(key: CryptoKey, envelope: unknown, version: string): Promise<Envelope> {
  const { iv } = await openRequest(key, "health", envelope);
  return sealResponse(key, "health", iv, { ok: true, api: METADATA_API_VERSION, version });
}
