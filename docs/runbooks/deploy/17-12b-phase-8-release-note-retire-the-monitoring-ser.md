### 12b. Phase 8 release note — retire the monitoring service, deploy integraciones (authoritative release order)

ADR-0016; `docs/phase-8-plan.md`; contract §13. **This section is the single source of the release order** (critique
m9): `infra/deploy/README.md` links here. Run it on staging first (owner's confirmation), then production (owner's
confirmation). Production never ran the monitoring service (it was absent until `RMM_MODE=real`): there the
retirement only removes the empty database, role and stream, but the order is the same. Never run the destructive
half (step 9) before every new consumer is healthy.

`infra/deploy/retire-monitoreo.sh` usage, as implemented: `--dev` (the WSL dev stack) **or** `--env <staging|prod>
--confirm <same env>`; `--plan` prints the steps and touches nothing; `--export-only` runs steps 0–3 and exits 0;
`--ignore-lag` (dev only) prints the pending counts of old durables and goes on; `--copied` confirms the export was
copied to OneDrive and runs the destructive steps 4–5. Exit codes: 0 ok · 1 a step failed · 2 usage/guard · 3 lag on a
`*-on-monitoreo` durable · 4 Docker missing (`WAIT_DOCKER`) · 5 a hand-over column is missing (nothing exported) · 6
stopped at `COPY_TO_ONEDRIVE <dir>` (copy the files, then re-run with `--copied`). The dev gate
(`tools/e2e/gates/run-p8-gate-b.sh`) treats 6 as its own copy stop (exit 6, re-run with `RETIRE_COPIED=1`) and 4 as
`WAIT_DOCKER`.

1. **Release content**: events (74 schemas, `integraciones.*`, `clientes.usuarios.actualizados {netops_count}`, optional
   `reporte_mensual.generado.technicalReport`), clientes, notificaciones, mesa (migration), facturacion (no code change),
   reportes (migration), integraciones (new), apps (erp, portal, tecnico), edge (webhook route
   `/integraciones/v1/webhooks/netops`, the RMM route removed), ops (KNOWN_METRICS, `netops_simulated`).
2. **Export first, nothing deleted**: `bash infra/deploy/retire-monitoreo.sh --env <staging|prod> --confirm <env> --export-only`
   (steps 0–3: leftovers, lag check of the four `*-on-monitoreo` durables = 0 — exit 3 otherwise; the `ops backup` of the
   last hour plus an age-encrypted dump; the hand-over CSVs `monitoreo-handover-<stamp>.csv` and `agents-<stamp>.csv`
   under `/srv/vijor/backups/p8-retire/`). Copy the CSVs to OneDrive `Proyectos\vijor-erp\retiro-monitoreo-<stamp>\`
   and hand them to Vijor NetOps (the only copy of the carrier data).
3. **Stop the old service**: `bash infra/compose/vijor.sh <env> stop monitoreo` (staging; prod has none running).
4. **Consumers first**: `bash infra/deploy/deploy.sh <env> <tag> --only clientes,notificaciones --yes` → `--only mesa`
   (migration: RMM rows `retirado`, serial index) → `--only facturacion` → `--only reportes` (migration). Each healthy
   before the next.
5. **Database and stream of integraciones**: created idempotently by the postgres init / `ops admin` (role and DB
   `vijor_integraciones`, `PG_PASS_INTEGRACIONES` in the env file) and `nats-init` (stream `VIJOR_INTEGRACIONES`; init never
   deletes a stream).
6. **The producer**: `bash infra/deploy/deploy.sh <env> <tag> --only integraciones --republish-clientes --yes` — its
   first boot replays ≤ 30 days of `VIJOR_CLIENTES` and the clientes republish rebuilds every account, so every
   customer is snapshotted (and, simulated, recorded locally — nothing sent).
7. **Apps, then the edge**: `--only erp,portal,tecnico` then `--only edge` (the API host now allows
   `POST /integraciones/v1/webhooks/netops`; `/monitoreo/v1/webhooks/rmm` answers 404). Re-render obs (`obs-config`) in
   prod: no absent component any more; re-import Kuma with "Skip existing" (internal monitor "Servicio integraciones").
8. **Check, do not assume, the flags**: `bash infra/compose/vijor.sh <env> exec -T catalogo wget -qO- http://127.0.0.1:3000/api/v1/flags`
   → `monitoreo_antivirus`, `respaldo_nube`, `respaldo_probado_mensual`, `internet_lo_resolvemos`,
   `confidencialidad_bitacora`, `usuario_adicional_automatico` and `reporte_mensual` are `"implemented":false` (their
   module is `integraciones` after the catalogue seed). A flag found ON goes OFF through the ERP (always allowed) before
   continuing. ERP → Catálogo shows "Requiere Vijor NetOps conectado: la integración está en modo simulado".
9. **Destructive half**: `bash infra/deploy/retire-monitoreo.sh --env <env> --confirm <env> --copied` (step 4: exports and
   purges the `dlq.monitoreo` dead letters and the `monitoreo.*` dead letters of the other DLQ subjects, deletes the
   durable `monitoreo-on-clientes` and the stream `VIJOR_MONITOREO`; step 5: `DROP DATABASE vijor_monitoreo`,
   `DROP ROLE monitoreo`; step 6 prints what a person removes by hand: `RMM_*` and `PG_PASS_MONITOREO` from the env
   file, the TRMM URL Actions re-pointed to NetOps).
10. **Smoke** (Step 11) plus: `STATUS integraciones` → `mode "simulated"`, `devTools false`; `curl -s -o /dev/null -w '%{http_code}' -X POST https://api.<apex>/integraciones/v1/webhooks/netops` → `401`
    (no signature); ERP → Integraciones shows "Modo simulado: nada sale hacia Vijor NetOps."; the DLQ has no new
    `dlq.integraciones` message after 30 minutes.

Rollback before step 9: the normal `rollback.md` (the Phase-7 facturacion also accepts `netops_count`). After step 9
the monitoring service cannot come back (data dropped; dump and CSVs kept) — see `rollback.md`.

