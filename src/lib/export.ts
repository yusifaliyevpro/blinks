// Export files: links only or the whole account, optionally encrypted with a
// generated password. Client only.

import * as z from "zod/mini";
import { decryptJSON, encryptJSON, fromBase64, generatePassword, hkdf, importAesKey, toBase64 } from "./crypto";
import { linkSchema, migrateVault, SCHEMA_VERSION, VaultError } from "./migrations";
import type { LinkItem, VaultData } from "./types";

const FORMAT = "blinks-export";
const VERSION = 1;
const PASSWORD_LENGTH = 40;
const PASSWORD_CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const SALT_BYTES = 16;
const KEY_INFO = new TextEncoder().encode("blinks:export-key:v1");

export type ExportKind = "links" | "account";

export type ExportPayload = { kind: "links"; links: LinkItem[] } | { kind: "account"; vault: VaultData };

// Parsed but not yet unlocked: an encrypted file still needs its password.
export type ExportFile = { encrypted: false; payload: ExportPayload } | { encrypted: true; salt: string; data: string };

export class ExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExportError";
  }
}

const headerSchema = z.object({ format: z.literal(FORMAT), version: z.literal(VERSION) });

const encryptedSchema = z.object({
  encrypted: z.literal(true),
  salt: z.base64(),
  data: z.base64(),
});

const plainSchema = z.object({
  encrypted: z.literal(false),
  payload: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("links"), links: z.array(linkSchema) }),
    // Migrated and validated separately, so it can come from an older schema.
    z.object({ kind: z.literal("account"), vault: z.unknown() }),
  ]),
});

// A 40-char alphanumeric password is ~238 bits of entropy, so no slow KDF is
// needed: guessing it is out of reach no matter how cheap each guess is.
async function exportKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const ikm = await crypto.subtle.importKey("raw", new TextEncoder().encode(password.trim()), "HKDF", false, [
    "deriveBits",
  ]);
  return importAesKey(await hkdf(ikm, salt, KEY_INFO, 256));
}

function payloadFor(kind: ExportKind, vault: VaultData): unknown {
  return kind === "links" ? { kind, links: vault.links } : { kind, vault: { schema: SCHEMA_VERSION, ...vault } };
}

export async function buildExport(
  kind: ExportKind,
  vault: VaultData,
  encrypt: boolean,
): Promise<{ json: string; password: string | null }> {
  const payload = payloadFor(kind, vault);
  if (!encrypt) {
    return {
      json: JSON.stringify({ format: FORMAT, version: VERSION, encrypted: false, payload }, null, 2),
      password: null,
    };
  }
  const password = generatePassword(PASSWORD_LENGTH, PASSWORD_CHARS);
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const data = await encryptJSON(await exportKey(password, salt), payload);
  const json = JSON.stringify(
    { format: FORMAT, version: VERSION, encrypted: true, salt: toBase64(salt), data },
    null,
    2,
  );
  return { json, password };
}

export function parseExport(text: string): ExportFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ExportError("This file isn't valid JSON.");
  }
  if (!headerSchema.safeParse(raw).success) throw new ExportError("This file isn't a Blinks export.");

  const encrypted = encryptedSchema.safeParse(raw);
  if (encrypted.success) return encrypted.data;
  const plain = plainSchema.safeParse(raw);
  if (plain.success) return { encrypted: false, payload: toPayload(plain.data.payload) };
  throw new ExportError("This export is damaged or incomplete.");
}

// Throws ExportError("Wrong password.") when AES-GCM authentication fails.
export async function unlockExport(file: { salt: string; data: string }, password: string): Promise<ExportPayload> {
  let raw: unknown;
  try {
    raw = await decryptJSON<unknown>(await exportKey(password, fromBase64(file.salt)), file.data);
  } catch {
    throw new ExportError("Wrong password.");
  }
  const parsed = plainSchema.shape.payload.safeParse(raw);
  if (!parsed.success) throw new ExportError("This export is damaged or incomplete.");
  return toPayload(parsed.data);
}

function toPayload(payload: z.infer<typeof plainSchema>["payload"]): ExportPayload {
  if (payload.kind === "links") return payload;
  try {
    return { kind: "account", vault: migrateVault(payload.vault).data };
  } catch (err) {
    if (err instanceof VaultError && err.reason === "too-new") {
      throw new ExportError("This export is from a newer Blinks. Reload the page and try again.");
    }
    throw new ExportError("This export is damaged or incomplete.");
  }
}

export function exportFilename(title: string, kind: ExportKind): string {
  const slug =
    title
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "blinks";
  const suffix = kind === "account" ? "-account" : "";
  return `${slug}${suffix}-${new Date().toISOString().slice(0, 10)}.json`;
}
