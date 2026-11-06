# Runbook — development on the server

Everything runs on `20.1.179.127` as user `vilmai` (ADR-0008). Repo: `/data/vijor-erp` (`~/vijor-erp`).

## 1. Connect
VS Code → Remote-SSH → `vilmai@20.1.179.127` → open folder `/data/vijor-erp`. Forward the ports you need from the VS Code *Ports* panel (they are bound to 127.0.0.1 on the server, never public):

| Port | What |
|---|---|
| 5432 | Postgres (databases `vijor_<module>`, roles `<module>` / `<module>_dev_password` in dev) |
| 4222 / 8222 | NATS client / monitoring (`http://localhost:8222/jsz`) |
| 6379 | Redis |
| 3900 / 3903 | Garage S3 API / admin API (buckets `contratos facturas reportes fotos firmas respaldos`; key `S3_ACCESS_KEY` in `.env`) |
| 8080 | Keycloak (`/admin`, realm `vijor`) |
| 3005 | Gotenberg |
| 3010–3019 | services (catalogo 3010, ventas 3011, clientes 3012, mesa 3013, monitoreo 3014, notificaciones 3015, facturacion 3016, contabilidad 3017, mercadeo 3018, reportes 3019) |
| 3100–3103 | apps web / erp / portal / tecnico |
| 3200 / 3201 | Grafana / Uptime Kuma (`obs` profile) |

Over a plain non-interactive SSH, prefix: `export PATH="$HOME/.nvm/versions/node/v22.23.1/bin:$PATH"`. Use `corepack pnpm` (alias `pnpm`).

## 2. Stack
```
cd /data/vijor-erp
pnpm stack:up          # core + auth + pdf  (≈2.6 GB at the dev limits)
pnpm stack:ps          # all healthchecks must read "healthy"; nats-init / garage-init exit 0
pnpm stack:obs         # Grafana/Loki/Prometheus/Tempo/Kuma — on demand only (RAM)
pnpm stack:down
```
Secrets for the stack live in `/data/vijor-erp/.env` (600, ignored); regenerate from `.env.example` if lost — but then re-create the Postgres volume, because the per-module passwords are set at first start (`docker compose down -v postgres` wipes dev data).

Never start the `edge` profile here: the host Caddy owns 80/443 (holding page + 301s).

## 3. A module
```
cd services/catalogo && cp .env.example .env          # once
pnpm --filter @vijor/catalogo db:generate              # after schema changes → drizzle/*.sql (commit them)
pnpm --filter @vijor/catalogo db:seed                  # real catalogue
pnpm --filter @vijor/catalogo dev                      # http://localhost:3010/api/v1/docs
pnpm --filter @vijor/catalogo test                     # unit + integration (stack must be up)
```
Admin endpoints need a Keycloak token (`KEYCLOAK_*` in `.env`) or `AUTH_DISABLED=true` (dev/test only).

## 4. Keycloak (dev)
`http://localhost:8080/admin` with `KEYCLOAK_ADMIN` / `KEYCLOAK_ADMIN_PASSWORD` from `.env`. Realm `vijor` is imported on first start from `infra/keycloak/realm-vijor.json` (clients `erp`, `portal`, `tecnico`; roles `admin ventas tecnico coordinador contador cliente`). Create a user, assign `admin`, and get a token for the API:
```
curl -s -X POST http://localhost:8080/realms/vijor/protocol/openid-connect/token \
  -d client_id=erp -d grant_type=password -d username=<user> -d password=<pass> | jq -r .access_token
```
(`erp` is a public PKCE client; the password grant is disabled by default — enable *Direct access grants* on the client only in dev if you need curl tokens.)

## 5. Events
```
docker compose --profile core exec nats-init nats --server nats://nats:4222 stream ls   # the 10 streams + DLQ
pnpm demo:phase0                                                                       # publish → consume round trip
```
Consumers are `<service>-on-<module>`; dead letters land on `dlq.<service>` (stream `VIJOR_DLQ`).

## 5b. Phase 1: site + services together
```
for s in catalogo ventas mesa; do (cd services/$s && nohup node --env-file=.env dist/main.js > /tmp/$s.log 2>&1 &); done   # or pnpm --filter @vijor/<svc> dev
(cd services/catalogo && node --env-file=.env dist/seed.js); (cd services/mesa && node --env-file=.env dist/seed.js)
pnpm --filter @vijor/web dev            # http://localhost:3100  (or build + start for the production bundle)
pnpm demo:phase1                        # site → booking → saga → lead → flag toggle
pnpm e2e                                # Playwright (official container, --network host): forms + booking
pnpm lighthouse                         # Lighthouse mobile → docs/reports/ (target ≥ 90)
```
Ports: catalogo 3010 · ventas 3011 · mesa 3013 · web 3100. Each service's `.env` comes from its `.env.example` (`AUTH_DISABLED=true` in dev only).

## 6. Tests and quality gates
`pnpm lint` · `pnpm typecheck` · `pnpm test` (Turborepo runs every package). Domain code must keep ≥ 90 % line coverage (`packages/config/vitest.base.mjs`).

## 7. New module
`pnpm gen:service <name>` → `corepack pnpm install` → edit schema → `db:generate` → declare events in `packages/events` → compose/Caddy entries when reachable.

## 8. Back-ups (dev)
Dev data is disposable. `/data/backups` holds the VilmIA respaldo and must not be touched. Production backups (pg_dump + MinIO → Azure Blob) arrive in Phase 7.
