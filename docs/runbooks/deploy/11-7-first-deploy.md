### 7. First deploy

```bash
bash infra/deploy/deploy.sh staging <tag> --yes                      # staging (no obs profile)
bash infra/deploy/deploy.sh prod <tag> --first-install --yes         # prod: type "prod" at the prompt
```

`deploy.sh prod … --first-install` is for a production host **with no Postgres yet**: it skips the mandatory
pre-deploy backup only in that case (with an existing Postgres the backup runs as usual). Order and waits
(`infra/deploy/order.txt`, consumer-first, D38 merged):

| Group | Components | Wait |
|---|---|---|
| infra | postgres, nats, nats-init (one-shot), redis, garage, garage-init (one-shot), keycloak, gotenberg | Docker health (Keycloak 300 s; first start imports the realm) |
| 1 | catalogo | health (no seed here) |
| 2 | clientes, notificaciones | health — consumers first |
| 3 | mesa | health — mesa before ventas |
| 4 | ventas | health |
| 5 | facturacion | health |
| 6 | reportes | health (ships with the first deploy: no late replay) |
| 7 | integraciones | health (Phase 8: runs in every environment, `NETOPS_MODE=simulated` until Vijor NetOps is real — boot warning `netops_simulated`, nothing sent); producer of `integraciones.*`, after its consumers |
| 8 | contabilidad | health + `/api/v1/status` `lag` 0 (600 s) |
| 9 | mercadeo | health + `lag` 0 (600 s); sequences inactive; `MARKETING_ENABLED=false` |
| post | catalogo republish, mesa extra-visit republish (clientes republish only with `--republish-clientes`) | through `ops admin` with the `vijor-ops` token |
| apps | erp, portal, tecnico, web (web last) | health |
| edge | edge | health (`:8081/healthz`); certificates are requested on the first HTTPS request of each host |
| ops | ops (daemon) | health (`:9105/healthz`) |
| obs | obs-config (one-shot), prometheus, alertmanager, loki, tempo, otel-collector, grafana, node-exporter, nats-exporter, uptime-kuma | prod only |

A component that does not become healthy is rolled back to its previous tag automatically and the script stops with
exit 1 (on a first install there is no previous tag: it stops; read `vijor.sh <env> logs <component>`).

