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

