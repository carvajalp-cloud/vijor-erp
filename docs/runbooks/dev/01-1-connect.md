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
| 3010–3019 | services (catalogo 3010, ventas 3011, clientes 3012, mesa 3013, integraciones 3014 — Phase 8, the retired monitoring service used it before —, notificaciones 3015, facturacion 3016, contabilidad 3017, mercadeo 3018, reportes 3019) |
| 3100–3103 | apps web / erp / portal / tecnico |
| 3200 / 3201 | Grafana / Uptime Kuma (`obs` profile) |

Over a plain non-interactive SSH, prefix: `export PATH="$HOME/.nvm/versions/node/v22.23.1/bin:$PATH"`. Use `corepack pnpm` (alias `pnpm`).

