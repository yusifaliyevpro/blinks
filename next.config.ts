import type { NextConfig } from "next";
import { parseMetadataOrigins } from "./src/lib/metadata/origins";

// Static CSP (a per-request nonce would mismatch the prerendered HTML and block
// every script in production). External script origins are fully blocked.
// `'unsafe-inline'` is needed for Next's inline bootstrap and is low risk here (no
// user-supplied HTML: React escapes everything, no dangerouslySetInnerHTML/eval).
// `'wasm-unsafe-eval'` lets the Argon2id WASM compile; `'unsafe-eval'` is dev-only.
const isDev = process.env.NODE_ENV !== "production";
const metadataOrigins = parseMetadataOrigins(process.env.NEXT_PUBLIC_METADATA_SERVER_ORIGINS);

const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' https: data: blob:",
  "font-src 'self'",
  // Self-hosted metadata servers: only the configured origins, else any https host
  // (http only for this machine).
  `connect-src 'self' ${metadataOrigins ? metadataOrigins.join(" ") : "https: http://localhost:* http://127.0.0.1:*"}`,
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-src 'none'",
  "frame-ancestors 'none'",
  "worker-src 'self'",
  "upgrade-insecure-requests",
].join("; ");

const nextConfig: NextConfig = {
  reactCompiler: true,
  typedRoutes: true,
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
      },
    },
  },
  experimental: {
    agentUpgrade: "latest",
    useOffline: true,
    useTypeScriptCli: true,
    turbopackRustReactCompiler: true,
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(), browsing-topics=()",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
