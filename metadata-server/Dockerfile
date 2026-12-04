# syntax=docker/dockerfile:1
# Build from the repo root:  docker build -f metadata-server/Dockerfile .
# It shares src/lib/metadata and src/lib/net.ts with the web app.

FROM ghcr.io/pnpm/pnpm:12 AS deps
RUN pnpm runtime set node 26 -g
WORKDIR /app
COPY metadata-server/package.json metadata-server/pnpm-lock.yaml metadata-server/pnpm-workspace.yaml ./
# Store lives outside /pnpm/store so the mount doesn't hide the Node runtime
RUN --mount=type=cache,id=pnpm,target=/var/cache/pnpm \
    pnpm install --store-dir /var/cache/pnpm --frozen-lockfile --prod --ignore-scripts

FROM node:26-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8787
COPY --from=deps /app/node_modules ./node_modules
COPY metadata-server/package.json ./package.json
COPY metadata-server/package.json metadata-server/server.ts ./metadata-server/
COPY src/lib/net.ts ./src/lib/net.ts
COPY src/lib/metadata/core.ts src/lib/metadata/handler.ts src/lib/metadata/protocol.ts src/lib/metadata/sanitize.ts ./src/lib/metadata/
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8787/healthz || exit 1
CMD ["node", "metadata-server/server.ts"]
