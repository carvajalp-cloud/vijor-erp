### 12. Regular releases

1. Release notes list the components and, for an added enum value or a behaviour-changing optional field, **its
   consumers first** (D38; `docs/events-catalog.md`). Keep the relative order of `order.txt`.
2. Staging first: build, transfer, `bash infra/deploy/deploy.sh staging <tag> --only <a,b> --yes`, smoke, 24 h.
3. Production: `bash infra/deploy/deploy.sh prod <tag> --only <a,b> --yes` (takes a backup first; type `prod`).
4. One service at a time is the default; `--only 2` deploys the group `clientes notificaciones`.

| Situation | Command |
|---|---|
| Only one app (e.g. erp) | `bash infra/deploy/deploy.sh prod <tag> --only erp --yes` |
| Only web (rebuilt for prod as `vijor/web:<tag>-prod`) | `bash infra/deploy/deploy.sh prod <tag> --only web --yes` (deploy.sh sets `TAG_WEB=<tag>-prod`), then Step 10 |
| reportes booted late (streams keep 30 days) | `bash infra/deploy/deploy.sh prod <tag> --only reportes --republish-clientes --yes` |
| Edge config change (new image; `admin off` = no hot reload) | `bash infra/deploy/deploy.sh prod <tag> --only edge --yes` |
| Vijor NetOps becomes real | set `NETOPS_MODE=real` + S12 values (`NETOPS_API_URL`, `NETOPS_API_TOKEN`, `NETOPS_WEBHOOK_SECRET`), then `--only integraciones` and the checklist of `adapters.md` S12 |
| Env-only change (no new image) | `bash infra/compose/vijor.sh prod up -d --no-deps <svc>` (recreates the container with the new env) |

