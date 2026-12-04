import * as z from "zod/mini";

export const clientEnvSchema = z.object({
  // Fixed, non-secret KDF salt. Referenced explicitly (not spread) so Next
  // inlines it into the client bundle.
  NEXT_PUBLIC_KDF_SALT: z.string().check(z.minLength(16)),
  // "true" re-enables password managers on the password field (off by default).
  NEXT_PUBLIC_ALLOW_PASSWORD_MANAGERS: z.optional(z.string()),
  // Comma-separated metadata server origins; unset allows any (see metadata/origins.ts).
  NEXT_PUBLIC_METADATA_SERVER_ORIGINS: z.optional(z.string()),
});

export const clientEnv = clientEnvSchema.parse({
  NEXT_PUBLIC_KDF_SALT: process.env.NEXT_PUBLIC_KDF_SALT,
  NEXT_PUBLIC_ALLOW_PASSWORD_MANAGERS: process.env.NEXT_PUBLIC_ALLOW_PASSWORD_MANAGERS,
  NEXT_PUBLIC_METADATA_SERVER_ORIGINS: process.env.NEXT_PUBLIC_METADATA_SERVER_ORIGINS,
});

export const allowPasswordManagers = clientEnv.NEXT_PUBLIC_ALLOW_PASSWORD_MANAGERS === "true";
