// Encrypted metadata protocol, shared by the browser, the Vercel action and the
// self-hosted metadata server. Web Crypto only and erasable TS, so Node runs it as is.
//
// Both sides hold the same 32-byte metadata key. Every request and response is
// AES-GCM sealed with a key derived from it, so a valid request proves the sender
// has the key (no token is ever sent) and anything logged in between is ciphertext.

export const METADATA_API_VERSION = 1;

const KEY_BYTES = 32;
const IV_BYTES = 12;
// Requests older or newer than this are rejected, which bounds replays.
const MAX_CLOCK_SKEW_MS = 2 * 60_000;
const MAX_CIPHERTEXT_CHARS = 64_000;

const te = new TextEncoder();
const td = new TextDecoder();

export type Envelope = { iv: string; ct: string };
export type Operation = "metadata" | "health";

// Wrong key, tampered envelope or stale timestamp: all look the same to the caller.
export class UnauthorizedError extends Error {
  name = "UnauthorizedError";
}

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// Keys travel as 43-char unpadded base64url so they paste cleanly into env files.
export function encodeMetadataKey(bytes: Uint8Array): string {
  return toBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeMetadataKey(text: string): Uint8Array<ArrayBuffer> | null {
  const t = text.trim();
  if (!/^[A-Za-z0-9_-]{43}$/.test(t)) return null;
  try {
    const bytes = fromBase64(`${t.replace(/-/g, "+").replace(/_/g, "/")}=`);
    // 43 chars carry 2 spare bits; only the canonical spelling counts, so one key has one text form.
    return bytes.length === KEY_BYTES && encodeMetadataKey(bytes) === t ? bytes : null;
  } catch {
    return null;
  }
}

export function generateMetadataKey(): string {
  return encodeMetadataKey(crypto.getRandomValues(new Uint8Array(KEY_BYTES)));
}

export async function importMetadataKey(raw: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const ikm = await crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: te.encode("blinks-metadata"), info: te.encode("aes-gcm:v1") },
    ikm,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

// The default (Vercel) backend's key comes from the public KDF salt. It can't hide
// links from the deployment itself, only keep them out of logs as plain text.
export async function defaultMetadataKey(kdfSalt: string): Promise<CryptoKey> {
  const raw = await crypto.subtle.digest("SHA-256", te.encode(`blinks:default-metadata-key|${kdfSalt}`));
  return importMetadataKey(new Uint8Array(raw));
}

// Binds each ciphertext to its operation and direction, and a response to its request.
function aad(op: Operation, direction: "req" | "res", requestIv: string): Uint8Array<ArrayBuffer> {
  return te.encode(`blinks-metadata:v${METADATA_API_VERSION}:${op}:${direction}:${requestIv}`);
}

async function seal(key: CryptoKey, additionalData: Uint8Array<ArrayBuffer>, value: unknown): Promise<Envelope> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData },
    key,
    te.encode(JSON.stringify(value)),
  );
  return { iv: toBase64(iv), ct: toBase64(new Uint8Array(ct)) };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isEnvelope(value: unknown): value is Envelope {
  if (!isRecord(value)) return false;
  const { iv, ct } = value;
  return typeof iv === "string" && iv.length === 16 && typeof ct === "string" && ct.length <= MAX_CIPHERTEXT_CHARS;
}

async function open(key: CryptoKey, additionalData: Uint8Array<ArrayBuffer>, envelope: Envelope): Promise<unknown> {
  try {
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromBase64(envelope.iv), additionalData },
      key,
      fromBase64(envelope.ct),
    );
    return JSON.parse(td.decode(plain));
  } catch {
    throw new UnauthorizedError("Metadata request rejected.");
  }
}

export function sealRequest(key: CryptoKey, op: Operation, body: Record<string, unknown>): Promise<Envelope> {
  return seal(key, aad(op, "req", ""), { ...body, ts: Date.now() });
}

export async function openRequest(
  key: CryptoKey,
  op: Operation,
  envelope: unknown,
  now = Date.now(),
): Promise<{ body: Record<string, unknown>; iv: string }> {
  if (!isEnvelope(envelope)) throw new UnauthorizedError("Metadata request rejected.");
  const body = await open(key, aad(op, "req", ""), envelope);
  if (!isRecord(body)) throw new UnauthorizedError("Metadata request rejected.");
  const { ts } = body;
  if (typeof ts !== "number" || Math.abs(now - ts) > MAX_CLOCK_SKEW_MS) {
    throw new UnauthorizedError("Metadata request rejected.");
  }
  return { body, iv: envelope.iv };
}

export function sealResponse(key: CryptoKey, op: Operation, requestIv: string, body: unknown): Promise<Envelope> {
  return seal(key, aad(op, "res", requestIv), body);
}

export async function openResponse(
  key: CryptoKey,
  op: Operation,
  requestIv: string,
  envelope: unknown,
): Promise<unknown> {
  if (!isEnvelope(envelope)) throw new UnauthorizedError("Metadata response rejected.");
  return open(key, aad(op, "res", requestIv), envelope);
}
