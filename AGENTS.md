<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Blinks

A private, single-user, **zero-knowledge encrypted link manager**. The user saves
links (with OG metadata) behind a username + password; everything is encrypted in the
browser, and whatever store holds the vault only ever sees an opaque ciphertext
blob. No accounts, no server-side password check, no plaintext ever leaves the
client. Dark-mode only, deployed on Vercel.

The encrypted vault can live in either of **two storage backends**, chosen at
unlock — **Redis** (remote, Upstash server) or **Local** (this browser's
IndexedDB, offline, single-device). The crypto and the blob format are identical
either way; only the write destination changes. When no Redis credentials are
configured, Local is the only option and the app runs with no backend service at
all.

## Before you start

- **Read `node_modules/next/AGENTS.md`** before doing anything Next.js-specific
  (App Router, server actions, caching, config). This project runs **Next.js 16**
  with React 19 + React Compiler — patterns differ from older Next.
- After changing code, keep it green: `pnpm tsc --noEmit --incremental false`,
  `pnpm lint` (oxlint, type-aware), `pnpm fmt` (oxfmt), `pnpm test` (vitest).
  `pnpm check` runs greenly (tsc + fmt + lint + vitest). `react-doctor --verbose`
  catches React Compiler bailouts.
- Package manager is **pnpm**. Don't add dependencies casually — the workspace
  enforces a supply-chain policy (`minimumReleaseAge`, `trustPolicy`).
- **Keep comments to a minimum.** Don't restate what the code plainly says. Only
  write a comment when the reasoning is genuinely non-obvious (a security
  trade-off, a subtle race, a workaround) — and keep it short, ideally one line.

### Testing workflow (follow this exactly)

Tests live in `tests/` (mirrors `src/`: `tests/lib/*.test.ts` run in Node,
`tests/components/*.test.tsx` in happy-dom). **Vitest only** — never reach for
Playwright or a real browser. Two distinct flows, depending on the request:

- **Regression / bug fix → test-driven.** First write a test that reproduces the
  reported bug. Run it and **confirm it fails** (red) for the right reason — this
  proves the test actually captures the regression. Only then fix the code, and
  re-run until it passes (green). Don't fix first and backfill a test.
- **New feature → feature first, tests after confirmation.** Implement the
  feature and let the user try it. **Wait for the user to confirm** the behaviour
  is what they want, then add tests that lock in that confirmed behaviour. Don't
  write tests for a feature whose shape the user hasn't signed off on yet.

## Stack

- **Next.js 16** (App Router, `reactCompiler`, `cacheComponents`, `typedRoutes`),
  **React 19**, **TypeScript** (tsgo), **Tailwind CSS v4** (`@theme` tokens in
  `globals.css` — no `tailwind.config`).
- **React Compiler:** Next uses the Rust one (`turbopackRustReactCompiler`); Vitest
  uses the Babel one, so `babel-plugin-react-compiler` is a direct devDependency.
- **Upstash Redis** (`@upstash/redis`) + **`@upstash/ratelimit`**, server-side only.
- **hash-wasm** (Argon2id KDF, runs in the browser), **Web Crypto** (AES-GCM, HKDF).
- **zod** for server-action validation; **`zod/mini`** on the client (smaller bundle).
- **motion** (list animations only), **react-icons** (Feather `Fi*`), **link-preview-js**
  (server-side OG metadata), **sonner** (toast notices, themed to our tokens).
- Fonts self-hosted via `next/font/google`: **Inter** (UI) + **Instrument Serif**
  (`--font-display`, the wordmark/title).

## Architecture

- **Crypto — `src/lib/crypto.ts` (client only).** The Argon2id salt is
  `SHA-256("blinks:v2|" + NEXT_PUBLIC_KDF_SALT + "|" + normalizeUsername(username))`,
  the secret is `password`. Argon2id (`src/lib/kdf.ts`, in a Web Worker, params in
  `kdf-params.ts`) → one master → HKDF (three distinct `info` labels) →
  non-extractable AES-GCM key (`encKey`) + hex `blobId` (storage key) + hex
  `writeToken` (write auth). The username is a **per-vault salt, not a second factor**:
  never secret, never leaves the browser, never stored in the blob. It only stops one
  Argon2 pass from testing a password against every vault in a stolen dump at once.
  `normalizeUsername` (trim, NFKC, lowercase) is permanent; changing it makes every
  existing vault unreachable. Credential policy lives in `src/lib/credentials.ts`
  (username ≥ 8 chars, password ≥ 20 chars with ≥ 8 distinct); both the unlock
  form and `deriveVault` enforce it, so no path derives a key from weaker input.
  Payload is **gzip-compressed (`CompressionStream`) before AES-GCM encryption**.
  The raw key bytes + `writeToken` + chosen backend persist in `sessionStorage`
  (survive refresh, clear on tab close). Also holds the CSPRNG password generator.
- **Vault schema + migrations — `src/lib/migrations.ts`, `src/lib/vault.ts`.** The
  payload carries a `schema` number inside the ciphertext (missing = v0).
  `migrations[i]` upgrades schema i to i + 1; append only, never edit a shipped one.
  To change the vault shape: append a migration, update `VaultData` and the zod
  `vaultSchema`. Never make fields optional or add "old data" fallbacks in app code.
  All reads go through `openVault`/`loadVault` (decrypt, migrate, validate) and all
  writes through `sealVault` (stamps `schema`). `loadVault` migrates **eagerly**:
  it saves the upgraded vault and refetches before the UI gets any data, with a
  loading toast then a "v_from to v_to" success toast. A vault newer than the code
  throws `VaultError("too-new")` and shows a Reload toast instead of saving.
- **Storage model.** The entire vault is a single blob: `AES-GCM(gzip(JSON({ schema, title, links, settings })))`,
  stored under fields `c` (ciphertext) + `v` (version) + `t` (`writeToken`) — a
  Redis hash in the remote backend, an IndexedDB record keyed by `blobId` in the
  local one. Every mutation re-encrypts and writes the whole thing under
  **optimistic concurrency** (version-guarded compare-and-set). The `blobId` is a
  bearer id sent on every read, so writes are additionally gated by `writeToken`
  (an independent HKDF output that can't decrypt anything): the CAS rejects an
  overwrite whose token doesn't match the one stored on first write, so a leaked
  `blobId` alone can't corrupt/wipe the vault. `t` is never returned to clients. We
  deliberately keep one opaque blob (hides even link count / per-item timing) — see
  the compression note below.
- **Storage backends — `src/lib/store.ts` (router).** `getBlob(backend, …)` /
  `putBlob(backend, …)` / `deleteBlob(backend, …)` dispatch to either the server actions (`"redis"`) or
  IndexedDB (`"local"`, `src/lib/local-store.ts`). Both honour the same version
  CAS + write-token contract, so the commit loop is backend-agnostic. `local-store`
  runs the CAS inside one `readwrite` transaction and requests
  `navigator.storage.persist()` (it holds the only copy). **Metadata still needs a
  server even in local mode** (the default one or a self-hosted one): OG fetching
  can't run in the browser (CORS + the SSRF guard), so offline it degrades to the
  hostname fallback.
- **Server actions — `src/lib/actions.ts` (`"use server"`).** `getBlob`, `putBlob`, `deleteBlob`,
  `fetchMetadata`. All inputs zod-validated; per-IP rate-limited (IP from
  `x-vercel-forwarded-for` → `x-forwarded-for` → `x-real-ip`). `putBlob` uses an
  atomic Lua CAS (`scripts.ts`) — REST Redis has no `WATCH`, so the script is the
  atomic unit; `deleteBlob` is a token-gated Lua `DEL` (Settings → Danger zone,
  typed confirm, then locks). When Redis isn't configured, `redis`/limiters are `null`:
  `getBlob`/`putBlob` throw (never called in local mode) and rate-limiting no-ops.
  `fetchMetadata` takes and returns encrypted envelopes (see below).
- **Link metadata — `src/lib/metadata/`.** `core.ts` (link-preview-js with
  `net.ts`'s `resolvePublicHost` as an **SSRF guard**), `protocol.ts` (AES-GCM
  envelopes from a shared 32-byte key, AAD binds op + direction + request IV,
  timestamp bounds replays), `handler.ts` (server side), `client.ts` (browser:
  one code path, transport is either the `fetchMetadata` action or `fetch` to the
  user's own server; validates untrusted responses; never falls back to the
  default backend). The default backend's key derives from the public KDF salt
  (keeps links out of logs, not secret from the deployment). A self-hosted server
  uses `settings.metadataKey`; possession of the key is the auth, nothing is sent.
  `router.ts` adds the optional local server (`localServer*` settings,
  `http://localhost:<port>`, own key): probed on open and when its settings
  change, tried first while healthy, and skipped for the rest of the visit after
  one failure (then the configured backend, which may be the default).
  `sanitize.ts` trims fields and keeps only http(s) image URLs (pages can offer
  embedded `data:` images), on the server and again in the browser.
  **`core.ts`, `protocol.ts`, `handler.ts`, `sanitize.ts` (and `net.ts`) run
  unbuilt under Node in the Docker image** (add any new one to the Dockerfile):
  relative imports with `.ts` extensions, erasable TS only (no enums, no
  parameter properties), no `@/` alias, no Next imports.
- **Metadata server — `metadata-server/`.** Plain `node:http`, no framework,
  `node server.ts`. Own `package.json` + `pnpm-lock.yaml` + `pnpm-workspace.yaml`
  (standalone install for Docker). Image `ghcr.io/yusifaliyevpro/blinks-metadata-server`
  built by `.github/workflows/metadata-server.yml`; its patch version
  goes up by itself (one above the last published image), so only bump major or
  minor in its `package.json`. CORS via `ALLOWED_ORIGINS` (default `*`, the key gates
  use), answers Chrome's private-network preflight for `http://localhost`.
- **Export files (`src/lib/export.ts`).** `{ format: "blinks-export", version: 1,
  encrypted, ... }` holding either `links` or the whole `vault` (with `schema`;
  imports run it through `migrateVault`). Encrypted files use a generated
  40-char alphanumeric password (~238 bits) through HKDF-SHA256 with a random salt,
  not Argon2, since a random password needs no stretching; payload is the same
  gzip + AES-GCM as the vault. The user never picks this password.
- **Client UI.** `vault-app` (phase machine: checking → locked → unlocked; takes
  `redisAvailable` from the server) → `password-screen` or `links-view`.
  `password-screen` takes a username + password, shows a **Redis/Local segmented toggle** (only when Redis is
  available; else Local is forced), preselected from the cross-tab preference in
  `src/lib/preferences.ts` (localStorage). `links-view` owns the vault commit
  (`useOptimistic` + `startTransition`, conflict-retry). `link-card`, `vault-title`
  (debounced autosave), `logo` (animated eye).
- **Security.** Static CSP in `next.config.ts` (needs `'wasm-unsafe-eval'` for the
  Argon2id WASM; `'unsafe-eval'` dev-only). `connect-src` allows any `https:` plus
  `http://localhost:*` / `http://127.0.0.1:*` for self-hosted metadata servers, or
  only the origins in `NEXT_PUBLIC_METADATA_SERVER_ORIGINS` when set. Both the CSP
  and the settings validation go through `metadata/origins.ts` so they never
  disagree (CSP rejects IPv6 literals, so `[::1]` is unsupported). `noindex` headers + metadata. Env
  validated in `env.client.ts` / `env.server.ts`. **Never log URLs, ciphertext,
  passwords, or request bodies.**

### Env vars

`KV_REST_API_URL`, `KV_REST_API_TOKEN` (Upstash) — **optional**; omit both to run
local-only (IndexedDB, no remote backend). Their presence is exposed to the client
as `redisAvailable` (from `env.server.ts`, passed through `page.tsx`) and gates the
backend toggle. `NEXT_PUBLIC_KDF_SALT` (fixed, non-secret, must be identical
everywhere or existing data becomes unreachable). `NEXT_PUBLIC_ALLOW_PASSWORD_MANAGERS`
(`"true"` re-enables password managers on the password field; off by default).
`NEXT_PUBLIC_METADATA_SERVER_ORIGINS` (optional, comma-separated origins; locks
`connect-src` and the metadata server setting to them; build time).

## Design principles — keep this style in every session

The look is **dark-mode-only, minimalist, refined, and intentional. It must NOT
look like generic AI slop.** Concretely:

- **Palette:** neutral dark surfaces via Tailwind `@theme` tokens (`bg`, `panel`,
  `elevated`, `hover`, `border`, `text`, `muted`, `accent`). **Use the tokens —
  never hardcode colors** (the only exception is self-contained static assets like
  `public/logo.svg` that can't inherit `currentColor`). **One restrained accent**
  (indigo `#6366f1`); everything else is monochrome. No second accent.
- **Forbidden:** gradients, mesh/noise backgrounds, glow/neon, decorative drop
  shadows, emoji, and any "gradient-and-emoji" flourish. Flat, clean surfaces.
- **Typography:** Inter for UI; Instrument Serif (`font-display`) for the wordmark
  and the vault title only. Sentence case. Generous spacing, hairline `border`
  borders, tight tracking on the display face.
- **Motion:** the `motion` library is used **only** for list add/delete
  (`AnimatePresence` + `layout`). Everything else is pure Tailwind/CSS transitions.
  Keep enter/exit smooth and quick.
- **Icons:** react-icons Feather (`Fi*`) or minimal inline SVG with a consistent
  stroke weight. Never hand-draw complex icon paths.
- **Feedback: inline for field-level state, toasts for transient notices.**
  Inline patterns (prefer for anything tied to a control): input shake + red border
  on error/invalid, a brief fading accent check for "saved", an accent ring
  `pulse-highlight` for a duplicate, a per-card spinner while metadata loads.
  **Sonner** (`<Toaster theme="dark" position="bottom-right" />` in `layout.tsx`)
  handles transient notices — save/import/delete failures and neutral notices
  ("nothing to export") — replacing the old inline error banner. Toasts are themed
  to match the inputs (the `panel` surface + `border`) by overriding Sonner's dark
  CSS variables in `globals.css` (`--normal-bg` etc., at `body …` specificity to
  beat Sonner's own dark rule); every toast type shares one look. The settings
  dialog (native `<dialog>`, `settings-dialog.tsx`) is the only large modal. The
  small ones all use `modal.tsx`: the delete-vault confirm (`delete-vault-dialog.tsx`,
  requires typing "delete this vault"), export (`export-dialog.tsx`) and import
  (`vault-io.tsx`). Don't add others.
- **Micro-interactions:** icon buttons sit _inside_ inputs (trailing); they use
  `onMouseDown` `preventDefault` so clicking them never steals focus from the input.
  Custom scrollbar is thin, themed, `scrollbar-gutter: stable`, no arrow buttons.
- **Centering:** keep the primary control optically centered by making secondary
  bits (wordmark, char counter, title) `absolute` satellites rather than pushing
  the control around.
- **Accessibility is considered but pragmatic** — occasionally traded for safety on
  purpose (e.g. the delete button is intentionally not keyboard-focusable and uses
  a two-step confirm to prevent accidental deletes). Document such trade-offs.

When adding UI, match the existing components' density, spacing, and idioms rather
than introducing a new visual language. Always read some other components to get
a view of existing design tokens.

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
