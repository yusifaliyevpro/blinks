// Browser side of the metadata protocol. One code path for both backends: only the
// transport differs (server action vs. fetch to the user's own server).

import * as z from "zod/mini";
import { fetchMetadata as fetchViaDefault } from "../actions";
import { clientEnv } from "../env.client";
import type { LinkMetadata, VaultSettings } from "../types";
import { isAllowedServerUrl, parseMetadataOrigins } from "./origins";
import {
  decodeMetadataKey,
  defaultMetadataKey,
  importMetadataKey,
  METADATA_API_VERSION,
  openResponse,
  sealRequest,
  type Envelope,
  type Operation,
} from "./protocol";

type BackendSettings = Pick<VaultSettings, "metadataEndpoint" | "metadataKey">;

export type HealthState = "healthy" | "unreachable" | "bad-key" | "incompatible" | "invalid-url" | "invalid-key";
export type Health = { state: HealthState; version?: string };

class BackendError extends Error {
  state: HealthState;
  constructor(state: HealthState) {
    super(state);
    this.state = state;
  }
}

const REQUEST_TIMEOUT_MS = 8_000;

// Null means any allowed origin; mirrors connect-src in next.config.ts.
export const allowedMetadataOrigins = parseMetadataOrigins(clientEnv.NEXT_PUBLIC_METADATA_SERVER_ORIGINS);

// A base URL for a metadata server the page is allowed to reach.
export function normalizeEndpoint(text: string, allowed = allowedMetadataOrigins): string | null {
  try {
    const u = new URL(text.trim());
    if (!isAllowedServerUrl(u)) return null;
    if (allowed && !allowed.includes(u.origin)) return null;
    if (u.username || u.password || u.search || u.hash) return null;
    return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}

export function isValidPort(port: number): boolean {
  return Number.isInteger(port) && port >= 1 && port <= 65_535;
}

// The local server as a backend, or null when it's off or this deployment forbids it.
export function localBackend(
  settings: Pick<VaultSettings, "localServerEnabled" | "localServerPort" | "localServerKey">,
): BackendSettings | null {
  if (!settings.localServerEnabled || !isValidPort(settings.localServerPort)) return null;
  const endpoint = normalizeEndpoint(`http://localhost:${settings.localServerPort}`);
  return endpoint ? { metadataEndpoint: endpoint, metadataKey: settings.localServerKey } : null;
}

export function usesCustomBackend(settings: BackendSettings): boolean {
  return settings.metadataEndpoint !== "";
}

const responseSchema = z.object({
  title: z.string().check(z.maxLength(2000)),
  description: z.string().check(z.maxLength(10_000)),
  image: z.string().check(z.maxLength(4096)),
});

const healthSchema = z.object({ ok: z.literal(true), api: z.number(), version: z.string().check(z.maxLength(64)) });

// A custom server is untrusted: only an http(s) image URL may reach an <img>.
function safeImage(url: string): string {
  try {
    const { protocol } = new URL(url);
    return protocol === "https:" || protocol === "http:" ? url : "";
  } catch {
    return "";
  }
}

let defaultKey: Promise<CryptoKey> | undefined;

async function call(settings: BackendSettings, op: Operation, body: Record<string, unknown>): Promise<unknown> {
  if (!usesCustomBackend(settings)) {
    defaultKey ??= defaultMetadataKey(clientEnv.NEXT_PUBLIC_KDF_SALT);
    const key = await defaultKey;
    const request = await sealRequest(key, op, body);
    return openResponse(key, op, request.iv, await fetchViaDefault(request));
  }

  const base = normalizeEndpoint(settings.metadataEndpoint);
  if (!base) throw new BackendError("invalid-url");
  const raw = decodeMetadataKey(settings.metadataKey);
  if (!raw) throw new BackendError("invalid-key");
  const key = await importMetadataKey(raw);
  const request = await sealRequest(key, op, body);

  let res: Response;
  try {
    res = await fetch(`${base}/v1/${op}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new BackendError("unreachable");
  }
  if (res.status === 401) throw new BackendError("bad-key");
  if (!res.ok) throw new BackendError(res.status === 404 ? "incompatible" : "unreachable");

  let envelope: Envelope;
  try {
    envelope = await res.json();
  } catch {
    throw new BackendError("incompatible");
  }
  try {
    return await openResponse(key, op, request.iv, envelope);
  } catch {
    throw new BackendError("incompatible");
  }
}

// Throws when the backend fails; callers fall back to a hostname-only link.
// Never retries through the default backend, which would expose the link.
export async function requestMetadata(settings: BackendSettings, url: string): Promise<LinkMetadata> {
  const parsed = responseSchema.safeParse(await call(settings, "metadata", { url }));
  if (!parsed.success) throw new BackendError("incompatible");
  return { ...parsed.data, image: safeImage(parsed.data.image) };
}

export async function checkHealth(settings: BackendSettings): Promise<Health> {
  if (!usesCustomBackend(settings)) return { state: "healthy" };
  try {
    const parsed = healthSchema.safeParse(await call(settings, "health", {}));
    if (!parsed.success || parsed.data.api !== METADATA_API_VERSION) return { state: "incompatible" };
    return { state: "healthy", version: parsed.data.version };
  } catch (err) {
    return { state: err instanceof BackendError ? err.state : "unreachable" };
  }
}

const HEALTH_TEXT: Record<Exclude<HealthState, "healthy">, string> = {
  unreachable: "Can't reach the metadata server",
  "bad-key": "The server rejected this key",
  incompatible: "Not a compatible Blinks metadata server",
  "invalid-url": allowedMetadataOrigins
    ? `This deployment only allows ${allowedMetadataOrigins.join(", ")}`
    : "Use an https:// address (http:// only for localhost)",
  "invalid-key": "The key must be the 43-character key from the generator",
};

export function describeHealth(health: Health): string {
  if (health.state !== "healthy") return HEALTH_TEXT[health.state];
  return health.version ? `Connected, server v${health.version}` : "Connected";
}
