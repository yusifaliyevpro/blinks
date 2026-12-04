# Blinks metadata server

When you save a link, Blinks fetches its title, description and image. By default
the Blinks deployment does that fetch, so it has to see the link. Run this small
server yourself and point Blinks at it in **Settings > Metadata server**: your
links then go from your browser to your server only.

Every request and response is encrypted with a key you set on both sides (on top
of HTTPS). The key is never sent. A request only works if it was encrypted with
the right key, so the key also stops strangers from using your server.

## Quick start (Docker)

1. Open Blinks settings and click **Generate** next to the key field. Copy the key.
2. On your server:

   ```sh
   docker run -d --name blinks-metadata --restart unless-stopped \
     -p 8787:8787 -e METADATA_KEY=<your key> \
     ghcr.io/yusifaliyevpro/blinks-metadata-server:latest
   ```

3. Put the server's HTTPS address in Blinks settings and save. The status line
   turns to **Connected** when the URL and key both work.

Blinks only accepts `https://` addresses, plus `http://localhost` for a server on
your own machine. For a public server you need HTTPS, which the compose setup
below gives you.

### With automatic HTTPS (Docker Compose + Caddy)

1. Point a DNS record (A/AAAA) for a domain at your server. **Use DNS only**: a CDN
   proxy such as Cloudflare's orange cloud decrypts HTTPS and would see your links.
2. Copy `compose.yaml` and `Caddyfile` from this folder to the server and create
   a `.env` next to them:

   ```sh
   DOMAIN=metadata.example.com
   METADATA_KEY=<your key>
   ```

3. `docker compose up -d`, then use `https://metadata.example.com` in Blinks.

### On your own computer

```sh
docker run -d -p 127.0.0.1:8787:8787 -e METADATA_KEY=<your key> \
  ghcr.io/yusifaliyevpro/blinks-metadata-server:latest
```

Then use `http://localhost:8787`. Previews only work while that machine is on.

### Without Docker

Needs Node.js 24 or newer and pnpm 12. From a checkout of the Blinks repo:

```sh
pnpm install
METADATA_KEY=<your key> node metadata-server/server.ts
```

`node metadata-server/server.ts --generate-key` prints a new key.

## Configuration

| Variable                | Default   | Meaning                                                                       |
| ----------------------- | --------- | ----------------------------------------------------------------------------- |
| `METADATA_KEY`          | required  | The 43-character key, identical to the one in Blinks settings.                |
| `PORT`                  | `8787`    | Port to listen on.                                                            |
| `HOST`                  | `0.0.0.0` | Address to bind.                                                              |
| `ALLOWED_ORIGINS`       | `*`       | Comma-separated Blinks origins allowed to call it. The key already gates use. |
| `RATE_LIMIT_PER_MINUTE` | `60`      | Requests per IP per minute.                                                   |
| `TRUST_PROXY`           | `false`   | Read the client IP from `X-Forwarded-For` (set `true` behind a proxy).        |

## What it can and can't hide

- **Hidden from:** the Blinks deployment and its host, and anyone on the network
  between your browser and your server.
- **Your server sees each link** while fetching it. It never logs them, but
  whoever controls the machine (you, or your VPS provider at the hypervisor level)
  could in principle read its memory.
- **The website you save** sees a request from your server's IP, not yours.
- **The hostname still leaks** when your server fetches a page: its DNS lookup
  and the outgoing TLS handshake (SNI) are visible to its network and DNS
  resolver. Paths and queries stay encrypted. Using an encrypted DNS resolver on
  the server hides the lookup.
- **Never put a CDN proxy in front** of it, and keep any reverse proxy from logging
  request bodies. Requests are encrypted anyway, but there's no reason to keep them.

## Endpoints

- `POST /v1/metadata` and `POST /v1/health`: encrypted protocol, see
  [`src/lib/metadata/protocol.ts`](../src/lib/metadata/protocol.ts).
- `GET /healthz`: plain liveness check for container health. Reveals nothing.
