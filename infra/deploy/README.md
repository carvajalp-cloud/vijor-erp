# infra/deploy — deploy and rollback (CONTRACT §2 F1, F2, §7.4)

Written and rehearsed on the dev server (`infra/compose/rehearsal.sh`); **never run against staging or
production in Phase 7**. Both scripts call compose only through `infra/compose/vijor.sh`, so the env-file
mode check and the `/etc/vijor-host` guard always apply.

## deploy.sh

```bash
bash infra/deploy/deploy.sh <staging|prod|rehearsal> <tag> [--only a,b] [--skip a,b] [--republish-clientes] [--first-install] --yes
```

1. Preflight: env file mode 600, `vijor.sh <env> config -q` (prod with `--profile obs`), ≥ 5 GB free on `/`
   and on the Docker root, `MemAvailable` printed; `--yes` always; **prod** also asks you to type `prod`.
2. Prod: `ops backup` must finish OK first (`--first-install` skips it only when the project has no postgres).
3. For each component of `order.txt` that is selected (names or group names; `--only`, `--skip`):
   third-party infra `up -d --no-deps` + health; one-shots (`nats-init`, `garage-init`, `obs-config`) `run --rm`;
   first-party components: previous tag → `state/<env>.tags.prev`, `TAG_<NAME>=<tag>` → `state/<env>.tags`
   (web: `<tag>-<staging|prod|rehearsal>`), `pull` when `VIJOR_REGISTRY` is a registry, `up -d --no-deps`,
   health wait (180 s, Keycloak 300 s; `HEALTH_TIMEOUT`, `KEYCLOAK_HEALTH_TIMEOUT`), contabilidad and mercadeo
   also `/api/v1/status` lag 0 (600 s, `LAG_TIMEOUT`). **A failure rolls that component back to its previous
   tag, waits for health and stops with exit 1.**
4. Post-deploy (`post` line): catalogo republish when catalogo was deployed, mesa extra-visit republish when
   mesa was deployed, clientes republish only with `--republish-clientes` — through `ops admin` (token of the
   `vijor-ops` client). Skipped in the rehearsal (no Keycloak). **Standalone republish** (after the catalogue
   seed or a database restore): `deploy.sh <env> <current tag> --only post --yes` runs the catalogo and mesa
   republish calls even though nothing is deployed (no pre-deploy backup; add `--republish-clientes` for clientes).
5. Absent components (generic since Phase 8, empty by default): the knob `ABSENT_COMPONENTS="a b"` (first-party
   names; an unknown name stops the run) leaves those components out with a warning and is written to
   `state/<env>.tags`; when Prometheus runs, `obs-config` is re-rendered and Prometheus and Alertmanager get
   `SIGHUP` (M11). The `obs` group runs only in prod.
6. Summary table (component, previous, new, health, seconds, note — `rolled back` when it happened). Exit 0 only
   when every selected component is healthy.

## rollback.sh

```bash
bash infra/deploy/rollback.sh <staging|prod|rehearsal> <component|all> [--to <tag>] --yes
```

Target tag: `--to`, else `state/<env>.tags.prev`. `all` = every first-party component with a previous tag, in
reverse deploy order. Data does not go back with code (migrations are additive): `docs/runbooks/backup-restore.md`
§replace for that.

## order.txt

Consumer-first order (D8, D38 and the Phase 4–6 orders merged). `depends_on` in `stack.yml` only says
"infrastructure healthy"; the application order lives here.

## Phase 8 — retiring monitoreo (`retire-monitoreo.sh`)

Phase 8 (ADR-0016) deletes the `monitoreo` service; `integraciones` (Vijor NetOps integration, group 7 of
`order.txt`) takes its port and its edge webhook route. Historical note: until Phase 7 monitoreo had group 6 and was
left absent in prod while `RMM_MODE` was not `real` — production never ran it.

```bash
bash infra/deploy/retire-monitoreo.sh --plan --dev                 # print the steps, touch nothing
bash infra/deploy/retire-monitoreo.sh --dev [--ignore-lag]         # steps 0–3, stops at COPY_TO_ONEDRIVE <dir>
bash infra/deploy/retire-monitoreo.sh --dev --copied               # after the copy: steps 4–6 (NATS, Postgres)
bash infra/deploy/retire-monitoreo.sh --env staging|prod --confirm <env> --export-only   # later, owner's confirmation
bash infra/deploy/retire-monitoreo.sh --env staging|prod --confirm <env> --copied
```

Steps: 0 kill leftover monitoreo processes (dev) · 1 lag check of the four `*-on-monitoreo` durables (exit 3;
`--ignore-lag` dev only) · 2 backup (`pg_dump -Fc`, mode 600; staging/prod also need an `ops backup` of the last hour)
· 3 handover CSVs for NetOps (carrier data from `link_monitors`, agents), column lists embedded and checked against
`information_schema` (exit 5) · 3b `COPY_TO_ONEDRIVE` stop (exit 6) unless `--copied` · 4 NATS: DLQ export + purge of
the monitoreo dead letters, delete `monitoreo-on-clientes` and the stream · 5 drop the database and the role · 6 what
remains for a person (env keys, TRMM URL actions → NetOps). Output: dev `/home/pablo/vijor-erp/.p8-retire/`,
staging/prod `/srv/vijor/backups/p8-retire/` (mode 700; files 600).

**The release order of staging/prod is not repeated here:** `docs/runbooks/deploy.md` "Phase 8 release note" is the
only source (export-only → stop monitoreo → consumers → integraciones with `--republish-clientes` → apps → edge →
`GET /flags` check → `--copied`).

## lib.sh

Helpers shared by both scripts (health of every container of a component, lag wait, tag files, summary).
