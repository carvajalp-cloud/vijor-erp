# infra/caddy — edges

| File | What | Used where |
|---|---|---|
| `Caddyfile.dev` | dev edge (ADR-0006), profile `edge` of the dev stack | **never started on the dev server** (the host Caddy is the only edge there) |
| `Dockerfile`, `entrypoint.sh`, `.dockerignore` | image `vijor/edge` = Caddy 2.10.2 + `caddy-ratelimit` (pinned commit), optional DNS-01 module | staging / production compose (`infra/compose`) |
| `prod/Caddyfile`, `prod/snippets/*.caddy` | production edge config (CONTRACT §8, ADR-0015), copied to `/etc/caddy` in the image | inside `vijor/edge` only |
| `legacy-redirects.csv` → `prod/snippets/legacy-redirects.caddy` | redirects of old vijornetworks.com URLs (D14) | apex site |
| `host/Caddyfile.current` | read-only copy of the host's `/etc/caddy/Caddyfile` taken 2026-11-08 (`ops secret-scan` 0 incl. rule `bcrypt_hash`, proven rc 1 on a throwaway `basic_auth` control; apex not combined) | reference for the T2 cutover |
| `host/Caddyfile.cutover` | T2 only: `Caddyfile.current` with only the `vijornetworks.com` block replaced + the new subdomains | executed by the owner per `docs/runbooks/cutover.md` |

Nothing in this directory is installed in Phase 7. The host Caddy (`/etc/caddy`, holding page of vijornetworks.com and the
301s of www/vilmia/lajavrac) is **never** edited from here; `host/Caddyfile.current` is only a copy.

## Image

```bash
# build context = infra/caddy (the root .dockerignore excludes infra) — legacy builder, one image at a time, under the lock
docker build -f infra/caddy/Dockerfile -t vijor/edge:<tag> --build-arg GIT_SHA=$(git describe --always --dirty) infra/caddy
# DNS-01 for the apex certificate before T0 (owner decision O2/O14; default: none):
#   --build-arg CADDY_DNS_MODULE=github.com/caddy-dns/<provider>@<pinned version>
#   then add `acme_dns <provider> {$CADDY_DNS_API_TOKEN}` to prod/snippets/mode-tls.caddy and CADDY_DNS_API_TOKEN (S24) to .env.prod
```

- Bases pinned by tag and index digest (`caddy:2.10.2-builder-alpine`, `caddy:2.10.2-alpine`); `github.com/mholt/caddy-ratelimit@5625512f24f6f59d6f64fb3aafe5eecff0b286db`.
- Runs as uid 10001, `admin off`, writable `/data` and `/config` only (volumes `edgedata`, `edgeconfig`; tmpfs in the rehearsal).
  The binary carries no file capabilities: ports 80/443 come from `sysctls: { net.ipv4.ip_unprivileged_port_start: "0" }`,
  so `cap_drop: [ALL]`, `no-new-privileges` and `read_only` all work.
- Healthcheck: `wget -qO- http://127.0.0.1:8081/healthz` (internal listener, never published).
- `admin off` means no hot reload: a config change is a new image tag and a container restart (seconds).

## Modes and environment

| `CADDY_MODE` | Topology | Listens (container) | Published | TLS |
|---|---|---|---|---|
| `tls` | T1 (new host, edge owns the ports) | 80, 443 | `80:80`, `443:443` | Let's Encrypt, `ACME_EMAIL` |
| `behind_host` | T2 (same host, host Caddy terminates TLS) | 8088 (http) | `127.0.0.1:8088:8088` | none; `trusted_proxies static private_ranges` + `client_ip_headers X-Forwarded-For` |
| `internal` | rehearsal on the dev server | 80, 443 | `127.0.0.1:18080:80`, `127.0.0.1:18443:443` | Caddy local CA, `skip_install_trust` |

| Variable | Required | Notes |
|---|---|---|
| `CADDY_MODE` | yes | anything else → the entrypoint exits 64 |
| `APEX` | yes | `vijornetworks.com` (prod), `staging.vijornetworks.com` (staging), `rehearsal.vijor.test` (rehearsal) |
| `ACME_EMAIL` | `tls` only | S23 (not secret) |
| `ADMIN_ALLOW_CIDRS` | no | space- or comma-separated; **empty = nobody** (Grafana, Kuma admin, Keycloak `/admin` and master realm → 404). Owner decision O10 |
| `SITE_SCHEME` | no | derived from the mode (`http://` for `behind_host`, else `https://`); a mismatching value is refused |
| `TECNICO_MAX_BODY` | no | default `12MB` (`MESA_PHOTO_MAX_BYTES` + 1 MB) |

The edge's client IP (rate-limit key, allow-list, access log) is `{client_ip}`: the TCP peer in `tls`/`internal`,
X-Forwarded-For from the host Caddy in `behind_host`. IPv6 in T1: without Docker IPv6, docker-proxy rewrites IPv6
sources and every IPv6 visitor would share one rate-limit key — enable Docker IPv6 or publish no AAAA for the apex (default).

## Hosts (CONTRACT §8.2)

| Host | Upstream | Limits and rules |
|---|---|---|
| `{APEX}` | `web:3100` | legacy redirects; forms 10/min/IP on `POST /api/leads`, `/api/visitas*`, `/api/cotizaciones/*`, `/api/contratos/*`; 600/min/IP (statics excluded); `csp_web`; `/api/*` body ≤ 64KB |
| `erp.` / `portal.` | `erp:3101` / `portal:3102` | auth 30/min/IP on `POST /api/auth/signin*` and `/api/auth/callback/*` only (never `GET /api/auth/session`); 1200/min/IP (statics excluded); `csp_app`; body ≤ 10MB |
| `tecnico.` | `tecnico:3103` | as erp; `csp_tecnico` (camera/geolocation `self`, worker, manifest); body ≤ `TECNICO_MAX_BODY` |
| `id.` | `keycloak:8080` | `/admin*`, `/realms/master*` allow-listed; login-actions POST 30/min/IP; Keycloak's own CSP kept (`?` set-if-absent); XFO `SAMEORIGIN` |
| `api.` | webhooks only | `/notificaciones/v1/webhooks/whatsapp` (GET, POST), `/integraciones/v1/webhooks/netops` (POST, Vijor NetOps, query dropped), `/facturacion/v1/webhooks/pagos/{tarjeta,ach,yappy}` (GET, POST), `/facturacion/v1/webhooks/pac` (POST, body ≤ 5MB) rewritten to `/api/v1/webhooks/…` (query kept); `/healthz`; everything else 404; 600/min/IP; bodies ≤ 1MB; no CSP |
| `grafana.` | `grafana:3000` | allow-listed |
| `status.` | `uptime-kuma:3001` | public status page (`/status/vijor*`, `/api/status-page/*`, `/assets/*`, `/upload/*`, `/icon.svg`); the rest allow-listed |

Every host: HSTS (no preload), `nosniff`, XFO, Referrer-Policy, COOP, Permissions-Policy, all inside
`header { defer … }` so each appears exactly once; `Server` and `X-Powered-By` removed; `/metrics`, `/health*`,
`/api/v1/dev/*`, `/api/<x>/api/v1/*` → 404; on app hosts also `/api/<module>/…` → 404 (D11: no service route on any
app host — supersedes ADR-0006); JSON access log to stdout with `client_ip`, without `Authorization`/`Cookie`.
Rate limits answer 429 with `Retry-After`; zones are per host. Responses the edge generates itself (502/504 with an
upstream down, 413, 429) go through `handle_errors` (`import error_pages`, `snippets/security.caddy`): same headers,
one line each, no `Server`, plus `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, `Cache-Control:
no-store` and a plain-text body `<code> <reason>`. Every new site block imports `security_headers` **and** `error_pages`
with the same two arguments.

## Certificates in T1 (`tls` mode) — what the cutover relies on

- Without DNS-01 the edge **has no certificate for the apex before T0**: HTTP-01/TLS-ALPN-01 cannot validate while the
  apex record points to the old host. A TLS handshake with SNI `vijornetworks.com` is refused by the edge (TLS alert,
  no fallback or self-signed certificate), so `curl -k --resolve vijornetworks.com:443:<new-ip>` fails too — `-k` only
  skips verification of a certificate that is never sent. Pre-switch parity therefore goes through the web container
  (SSH tunnel) or uses `--resolve` only when DNS-01 issued the apex certificate (`docs/runbooks/cutover.md`).
- The subdomains (`erp.`, `portal.`, …) get theirs by HTTP-01 as soon as their own records point to the new host.
- Caddy tries to obtain every missing certificate **at start** and then retries with a growing in-memory backoff
  (after a failure it retries against Let's Encrypt staging first, so pre-T0 failures do not consume production
  limits). The backoff is not persisted: `docker compose restart edge` right after the apex record has propagated
  starts a new attempt within seconds instead of waiting out the backoff. Restart **once**, after the authoritative
  name servers and a public resolver both return the new IP (each failed production validation counts toward Let's
  Encrypt's per-hostname failed-authorization limit, 5 per hour).
- Both points are proven by the behaviour test (`tls` mode, `APEX=vijornetworks.com`, internal network without egress:
  handshake refused for the apex and a subdomain, and a new apex order logged within seconds of a restart).

## Validate (dev server, read-only, no ports)

```bash
for m in tls behind_host internal; do
  docker run --rm --network none -e CADDY_MODE=$m -e APEX=vijornetworks.com -e ADMIN_ALLOW_CIDRS=203.0.113.0/24 \
    -e ACME_EMAIL=ops@example.com vijor/edge:p7 caddy validate --adapter caddyfile --config /etc/caddy/Caddyfile
done
docker run --rm --network none -e CADDY_MODE=internal -e APEX=x.test vijor/edge:p7 caddy fmt --diff /etc/caddy/Caddyfile
node tools/ops/dist/cli.js render-redirects --check          # snippet = render of the CSV
node tools/ops/dist/cli.js caddy-diff infra/caddy/host/Caddyfile.current infra/caddy/host/Caddyfile.cutover   # 0 findings
```

Behaviour (proved in Phase 7 with a stub upstream, `internal` and `behind_host` modes): headers one line each, 429 on
the 11th form POST, 60 session GETs not limited, internal paths and service routes 404, webhook rewrites, body limits,
allow-list by client IP (also through X-Forwarded-For in `behind_host`), hairpin to `https://id.<apex>` on 443 through
a network alias (T1), access log without credentials. The rehearsal (`infra/compose/rehearsal.sh`) repeats the
essentials with the real web image.

## Legacy redirects

Edit `legacy-redirects.csv` (`from,to,code,source,note`; `to` must be an apps/web route, no chains, `*` only as the
last segment, exact paths also match with a trailing slash), then `node tools/ops/dist/cli.js render-redirects`
regenerates `prod/snippets/legacy-redirects.caddy` (never edit the snippet). Before the cutover the owner adds the
Search Console URLs (O13) and runs `ops redirects-check --base <url>`.

## Never on the dev server

No `edge` profile of the dev stack, no `vijor-staging`/`vijor-prod` project, nothing in `/etc/caddy`, no `systemctl`
on the host Caddy. The only containers of this image on the dev server are one-shot `validate`/`fmt` runs and the
behaviour test (`vijor-p7-*`, loopback ports, removed afterwards).
