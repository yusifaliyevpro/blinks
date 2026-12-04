// Picks the backend for each preview: a running local server first, else the
// configured one. Once the local server fails, the rest of the visit skips it.

import type { LinkMetadata, VaultSettings } from "../types";
import { checkHealth, localBackend, MetadataBackendError, requestMetadata } from "./client";

function isServerDown(err: unknown): boolean {
  return !(err instanceof MetadataBackendError) || err.state === "unreachable" || err.state === "bad-key";
}

export type MetadataRouter = {
  // Checks the local server again only if its settings changed since the last probe.
  probe: (settings: VaultSettings) => void;
  fetch: (settings: VaultSettings, url: string) => Promise<LinkMetadata>;
};

export function createMetadataRouter(): MetadataRouter {
  let probedFor = "";
  let localReady: Promise<boolean> = Promise.resolve(false);

  function probe(settings: VaultSettings): void {
    const local = localBackend(settings);
    const id = local ? `${local.metadataEndpoint}\n${local.metadataKey}` : "";
    if (id === probedFor) return;
    probedFor = id;
    localReady = local ? checkHealth(local).then((h) => h.state === "healthy") : Promise.resolve(false);
  }

  async function fetch(settings: VaultSettings, url: string): Promise<LinkMetadata> {
    probe(settings);
    const local = localBackend(settings);
    if (local && (await localReady)) {
      try {
        return await requestMetadata(local, url);
      } catch (err) {
        // Only a server that's gone (or rejects the key) is skipped for the visit; one
        // odd page shouldn't send every later link elsewhere.
        if (isServerDown(err)) localReady = Promise.resolve(false);
      }
    }
    return requestMetadata(settings, url);
  }

  return { probe, fetch };
}
