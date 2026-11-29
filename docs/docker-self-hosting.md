# Docker Self-Hosting Guide

This guide covers deploying Ostiary (`auth` + `admin`) with Docker Compose, automatic database migrations, HTTPS reverse proxies, and client IP detection.

## Stack Overview

`docker-compose.yml` starts five services on an isolated Compose network:

| Service | Purpose | Notes |
| --- | --- | --- |
| `db` | PostgreSQL 17 (`postgres:17-alpine`) | Persistent named volume (`db-data`) + `pg_isready` healthcheck; port is not exposed to the host by default. |
| `migrate` | One-shot database migrator & resource seeder | Runs `node scripts/migrate.mjs` from the `auth` image after `db` is healthy. Acquires a PostgreSQL advisory lock, applies pending Drizzle migrations (`0000`–`0018+`) in a transaction, records versions in `drizzle.__drizzle_migrations`, and idempotently registers `oauth_resource`. Exits non-zero on error, blocking `auth` and `admin` from starting. |
| `auth` | Sign-in, OIDC provider, SMS/WeChat binding, account dashboard | Non-root (`node`), Next.js `standalone`, healthcheck on `GET /api/health`, exposes `AUTH_PORT` (default `3000`). |
| `admin` | Admin console | Non-root (`node`), Next.js `standalone`, healthcheck on `GET /api/health`, exposes `ADMIN_PORT` (default `3001`). |
| `cron` | Daily housekeeping (`04:00 UTC`) | Calls `http://auth:3000/api/cron/webhooks` with `Authorization: Bearer $CRON_SECRET`. |

Both `auth` and `admin` images include the MIT `LICENSE` (`/app/LICENSE`) and SIL Open Font License notices (`/app/licenses/OFL-*.txt`).

## Quick Start

### Option A: Build from source

```bash
cp .env.example .env
# Edit .env and fill in URLs, secrets, and email configuration
docker compose up -d --build
```

### Option B: Deploy prebuilt GHCR images

Prebuilt multi-architecture (`linux/amd64`, `linux/arm64`) images are domain-agnostic: `AUTH_APP_URL` and `ADMIN_APP_URL` are read at runtime (no rebuild required).

Set the image references in `.env`:

```env
OSTIARY_AUTH_IMAGE=ghcr.io/<owner>/ostiary-auth:latest
OSTIARY_ADMIN_IMAGE=ghcr.io/<owner>/ostiary-admin:latest
```

Then pull and start:

```bash
docker compose pull
docker compose up -d --no-build
```

`migrate` automatically runs using `OSTIARY_AUTH_IMAGE` before `auth` and `admin` start.

## Configuration (`.env`)

Generate strong secrets before first start:

```bash
openssl rand -hex 24      # POSTGRES_PASSWORD (URL-safe hex avoids `/` and `+` in DATABASE_URL)
openssl rand -base64 32   # BETTER_AUTH_SECRET (32+ chars; also encrypts provider & webhook secrets)
openssl rand -base64 24   # CRON_SECRET (16+ chars)
```

Key settings in `.env.example`:

- **`AUTH_APP_URL` / `ADMIN_APP_URL`**: Public `https://` origins behind your reverse proxy (e.g. `https://auth.example.com` and `https://admin.example.com`).
- **`COOKIE_DOMAIN`**: Shared parent domain (e.g. `.example.com`) so a single session cookie covers both `auth.example.com` and `admin.example.com`. Leave empty unless every subdomain under that parent domain runs trusted code.
- **`REQUIRE_ADMIN_2FA`**: Defaults to `true` (platform admins must enable TOTP 2FA before using the admin console). Set to `false` only if you intentionally disable mandatory admin 2FA.
- **`RESEND_API_KEY` / `RESEND_FROM`**: Required by production env validation. Use real Resend credentials for email verification/reset/OTP, or keep a non-functional placeholder only if email delivery is disabled in your deployment (e.g. SMS-only sign-in).
- **SMS, WeChat phone binding, login display, and per-app branding**: Configured in the Admin Console and stored encrypted in PostgreSQL using `BETTER_AUTH_SECRET`.

## Reverse Proxy & HTTPS Domains

Terminate TLS at a reverse proxy (Nginx, Caddy, Traefik, Cloudflare Tunnel, etc.) in front of `127.0.0.1:3000` (`auth`) and `127.0.0.1:3001` (`admin`). Compose binds both ports to loopback by default. If the proxy is on another host, set `APP_BIND_ADDRESS` to a private interface and restrict inbound connections to the proxy before trusting its IP headers.

Requirements:

1. Forward `Host`, `X-Forwarded-Proto` (`https`), `X-Forwarded-Host`, and a trusted client IP header (`X-Real-IP` or `X-Forwarded-For`).
2. Keep `AUTH_APP_URL` and `ADMIN_APP_URL` aligned with the exact external `https://` scheme and hostname (no trailing slash).
3. If `auth` and `admin` are on sibling subdomains (`auth.example.com` and `admin.example.com`), set `COOKIE_DOMAIN=.example.com` so the admin console receives the session cookie issued by `auth`.

### Nginx example

```nginx
server {
    listen 443 ssl http2;
    server_name auth.example.com;

    # ssl_certificate / ssl_certificate_key ...

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}

server {
    listen 443 ssl http2;
    server_name admin.example.com;

    # ssl_certificate / ssl_certificate_key ...

    client_max_body_size 5m; # allows app branding image & CSV user uploads

    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}
```

### Caddy example

```caddyfile
auth.example.com {
    reverse_proxy 127.0.0.1:3000 {
        header_up X-Real-IP {remote_host}
    }
}

admin.example.com {
    reverse_proxy 127.0.0.1:3001 {
        header_up X-Real-IP {remote_host}
    }
}
```

## Client IP Detection (`IP_ADDRESS_HEADERS` vs `TRUSTED_PROXIES`)

Outside Vercel, Ostiary refuses to trust client-supplied `x-forwarded-for` headers by default so attackers cannot spoof rate-limit buckets or audit logs. Set **one** of the following in `.env`:

1. **`IP_ADDRESS_HEADERS`** (simplest with a single edge/proxy):
   Name one or more headers that your proxy unconditionally overwrites and clients cannot forge:
   - Nginx (`proxy_set_header X-Real-IP $remote_addr;`): `IP_ADDRESS_HEADERS=x-real-ip`
   - Cloudflare: `IP_ADDRESS_HEADERS=cf-connecting-ip`
   - Multiple proxies in fallback order: `IP_ADDRESS_HEADERS=cf-connecting-ip,x-real-ip`
2. **`TRUSTED_PROXIES`** (multi-hop proxy chains using `x-forwarded-for`):
   Comma-separated IP addresses or CIDR ranges of your trusted proxies (e.g. `TRUSTED_PROXIES=127.0.0.1,10.0.0.0/8,172.16.0.0/12`). Ostiary selects the right-most address in `x-forwarded-for` that is not in `TRUSTED_PROXIES`.

Without either variable set, rate limiting groups all requests together and audit events do not record client IPs.

## Upgrades & Backups

Back up PostgreSQL before upgrading:

```bash
docker compose exec -T db pg_dump -U "${POSTGRES_USER:-ostiary}" "${POSTGRES_DB:-ostiary}" > ostiary-backup.sql
```

Upgrade (migrations run automatically and idempotently on `up`):

```bash
docker compose pull            # or: docker compose build
docker compose up -d
```

Verify migration state and service health:

```bash
docker compose ps
docker compose logs migrate
curl -fsS "http://127.0.0.1:${AUTH_PORT:-3000}/api/health"
curl -fsS "http://127.0.0.1:${ADMIN_PORT:-3001}/api/health"
```
