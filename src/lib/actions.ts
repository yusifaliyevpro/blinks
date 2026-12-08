"use server";

import { headers } from "next/headers";
import { clientEnv } from "./env.client";
import { handleMetadataRequest } from "./metadata/handler";
import { defaultMetadataKey, type Envelope } from "./metadata/protocol";
import { blobLimiter, metadataLimiter } from "./ratelimit";
import { redis } from "./redis";
import { blobIdSchema, deleteBlobSchema, putBlobSchema } from "./schemas";
import { DELETE_BLOB, PUT_BLOB_CAS, type CasResult, type DeleteResult } from "./scripts";
import type { DeleteBlobInput, GetBlobResult, PutBlobInput, PutBlobResult } from "./types";

// SECURITY: rate limiting keys off client IP from forwarded headers (most-trusted
// first). `x-vercel-forwarded-for` is platform-set/unspoofable on Vercel; elsewhere
// `x-forwarded-for`/`x-real-ip` are spoofable unless your proxy overwrites them.
const IP_HEADERS = ["x-vercel-forwarded-for", "x-forwarded-for", "x-real-ip"] as const;

// Namespace the blob under `blinks:*` (like the rate-limit keys)
const blobKey = (id: string): string => `blinks:blob:${id}`;

async function clientIp(): Promise<string> {
  const h = await headers();
  for (const name of IP_HEADERS) {
    const value = h.get(name);
    if (value) return value.split(",")[0].trim();
  }
  return "0.0.0.0";
}

// Null limiter (Redis not configured) means nothing to rate-limit against — skip.
async function rateLimit(limiter: typeof blobLimiter): Promise<void> {
  if (!limiter) return;
  const { success } = await limiter.limit(await clientIp());
  if (!success) throw new Error("Rate limit exceeded. Try again shortly.");
}

export async function getBlob(blobId: string): Promise<GetBlobResult> {
  const id = blobIdSchema.parse(blobId);
  if (!redis) throw new Error("Remote storage is not configured.");
  await rateLimit(blobLimiter);

  const data = await redis.hgetall<{ c: string; v: number | string }>(blobKey(id));
  if (!data?.c) return null;
  return { ciphertext: data.c, version: Number(data.v) };
}

export async function putBlob(input: PutBlobInput): Promise<PutBlobResult> {
  const { blobId, ciphertext, expectedVersion, writeToken } = putBlobSchema.parse(input);
  if (!redis) throw new Error("Remote storage is not configured.");
  await rateLimit(blobLimiter);

  const result = await redis.eval(PUT_BLOB_CAS, [blobKey(blobId)], [ciphertext, expectedVersion, writeToken]);
  // Shape is fixed by PUT_BLOB_CAS (see scripts.ts).
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const cas = result as CasResult;

  // Wrong/absent write token for an existing blob — reject without leaking why.
  if (cas[0] === "unauthorized") throw new Error("Not authorized to write this vault.");
  if (cas[0] === "ok") return { version: cas[1] };

  const [, version, current] = cas;
  return {
    conflict: true,
    current: current ? { ciphertext: current, version } : null,
  };
}

export async function deleteBlob(input: DeleteBlobInput): Promise<void> {
  const { blobId, writeToken } = deleteBlobSchema.parse(input);
  if (!redis) throw new Error("Remote storage is not configured.");
  await rateLimit(blobLimiter);

  const result = await redis.eval(DELETE_BLOB, [blobKey(blobId)], [writeToken]);
  // Shape is fixed by DELETE_BLOB (see scripts.ts).
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const res = result as DeleteResult;
  if (res[0] === "unauthorized") throw new Error("Not authorized to delete this vault.");
}

let defaultKey: Promise<CryptoKey> | undefined;

// The default metadata backend. Takes and returns sealed envelopes (protocol.ts),
// the same protocol a self-hosted metadata server speaks.
export async function fetchMetadata(envelope: Envelope): Promise<Envelope> {
  await rateLimit(metadataLimiter);
  defaultKey ??= defaultMetadataKey(clientEnv.NEXT_PUBLIC_KDF_SALT);
  return handleMetadataRequest(await defaultKey, envelope);
}
