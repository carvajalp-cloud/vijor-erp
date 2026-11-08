# @vijor/ops

Operations CLI and daemon of Phase 7 (CONTRACT §9, §14): backups of every Postgres database, the roles, the
Garage buckets and the Keycloak realm — encrypted with `age`, with GFS retention, to a local directory or to Azure
Blob — the restore drill, and the static checks and renderers used by compose, edge, observability and the gate.
It ships as the image `vijor/ops` (`infra/ops/Dockerfile`: Node 22 + `postgresql16-client` + `age` + `rclone`, uid
10001, `ENTRYPOINT ["node","dist/cli.js"]`, `CMD ["daemon"]`).

Nothing here deploys anything. In dev, backups go only to `/tmp/vijor-p7-*` with a throwaway key.

## Layout

| Path | What |
|---|---|
| `src/domain/` | pure rules (ops-domain lane): retention, schedule, manifest, templates, compose policy, realm sanitizer, secret scan, env templates, dashboards, redirects, parity, TOTP, caddy diff — coverage gate 90/85 |
| `src/env.ts` | Zod schema of the environment (§9.2); errors name the variable, never the value |
| `src/adapters/` | `exec.ts` (spawn; secrets only in the child env; stderr redacted), `target.ts` + `local.ts` + `rclone-azure.ts` (targets), `postgres.ts`, `garage.ts`, `keycloak.ts`, `age.ts`, `http.ts`, `support.ts` |
| `src/commands/` | one file per command; `daemon.ts` holds the scheduler (injected clock and runner) |
| `src/cli.ts` | argument parsing, exit codes **0** ok · **1** failed check · **2** usage or missing precondition |
| `test/*.test.ts` | unit tests (default `pnpm test`) |
| `test/*.int.test.ts` | integration tests (`pnpm test:int`, never part of `pnpm test`) |

## Environment (backup family)

| Variable | Default | Notes |
|---|---|---|
| `BACKUP_ENV` | required | `dev` \| `rehearsal` \| `staging` \| `prod` — first path segment of every set |
| `BACKUP_TARGET` | `local` | `local` \| `azure` |
| `BACKUP_LOCAL_DIR` | `/backups` | local target root (files 600, dirs 700) |
| `AZURE_BLOB_SAS_URL` / `AZURE_BLOB_CONNECTION_STRING` | — | **secret**; exactly one with `azure` (SAS preferred: container-level, `racwdl`) |
| `AZURE_BLOB_CONTAINER` | `vijor-backups` | ignored with a SAS URL (the URL names the container) |
| `BACKUP_AGE_RECIPIENTS` | — | comma-separated `age1…` public keys; required by `backup` |
| `BACKUP_AGE_IDENTITY_FILE` | `/run/secrets/backup_age_identity` | private key, only for `verify` (decrypt), `drill`, `restore` |
| `PGHOST` `PGPORT` `PGUSER` `PGPASSWORD` | `postgres` 5432 `vijor_admin` — | admin connection; password **secret** |
| `PG_DATABASES` | the 10 module databases + `keycloak` | |
| `S3_ENDPOINT` `S3_REGION` `S3_ACCESS_KEY` `S3_SECRET_KEY` `S3_BUCKETS` | `http://garage:3900` `garage` — — six buckets | Garage source |
| `KEYCLOAK_URL` `KEYCLOAK_REALM` `VIJOR_OPS_CLIENT_ID` `VIJOR_OPS_SECRET` | `http://keycloak:8080` `vijor` `vijor-ops` — | realm export + `ops admin`; dev only: fallback to `KEYCLOAK_ADMIN`/`KEYCLOAK_ADMIN_PASSWORD` |
| `BACKUP_HOUR_PA` `BACKUP_DRILL_DAY` `BACKUP_DRILL_HOUR_PA` | 2, 1, 4 | Panamá time (UTC−5) |
| `BACKUP_RETENTION_DAILY/WEEKLY/MONTHLY/YEARLY` | 7/4/12/5 | GFS on Panamá dates (yearly: fiscal records) |
| `BACKUP_MIN_FREE_FACTOR` | 2.2 | `backup`/`drill` refuse (exit 2) when free space in `OPS_WORK_DIR` < factor × last complete set |
| `BACKUP_DRILL_ENABLED` | `true` | monthly drill in the daemon |
| `OPS_CLOCK` | — | `<iso start>,<speed>` fake clock; refused for staging/prod |
| `OPS_METRICS_PORT` | 9105 | `/healthz`, `/metrics` |
| `OPS_WORK_DIR` | `/work` | scratch (always removed) |

rclone remotes exist only as `RCLONE_CONFIG_VIJORAZ_*` / `RCLONE_CONFIG_GARAGE_*` variables of the child process;
no rclone config file is ever written. A connection string is parsed into account, key and endpoint (rclone has
no connection-string option).

## Set layout

```
<BACKUP_ENV>/<setId>/pg/<db>.dump.age            pg_dump -Fc, snapshot-consistent (row counts in the same snapshot)
<BACKUP_ENV>/<setId>/pg/globals.sql.age          pg_dumpall --globals-only --no-role-passwords
<BACKUP_ENV>/<setId>/garage/<bucket>.tar.age     tar of an rclone copy of the bucket
<BACKUP_ENV>/<setId>/keycloak/realm-<realm>.json.age   admin partial export (secrets masked by Keycloak)
<BACKUP_ENV>/<setId>/manifest.json               plaintext, no secrets (sha256 + sizes + row counts + object lists)
<BACKUP_ENV>/<setId>/DONE                        written last = sha256(manifest.json)
<BACKUP_ENV>/<setId>/drill/<yyyymmddhhmm>.json|.md     after a drill
```

A set made with `--only` is **partial**: it has `DONE` (it can be verified, drilled and restored) but retention
treats it as incomplete (kept 48 h) and `--set latest` picks the newest **full** set unless `--only` asks for items.

## Commands

| Command | What it does |
|---|---|
| `ops backup [--only …] [--no-retention] [--json]` | F3. `--only pg:<db>,globals,garage:<bucket>,keycloak`. A full CLI backup runs retention afterwards |
| `ops verify [--set <id\|latest>] [--no-decrypt]` | DONE, age header, ciphertext sha256/size; with the identity also the plaintext |
| `ops drill [--set …] [--only …] [--report-dir <dir>]` | F4: restore into `drill_<db>_<yyyymmddhhmm>`, compare row counts, objects and realm clients, drop everything, report next to the set |
| `ops restore --mode drill\|replace …` | `replace` needs `--confirm <BACKUP_ENV>`, refuses `dev`; databases restored into `restore_<db>_<stamp>`, counts checked, live DB renamed `<db>_pre_<stamp>` (or dropped with `--drop-previous`); buckets copied back; roles and realm never replaced; `--set latest` without `--only` = newest full set; with `--only`, the newest set holding **every** selected item (a newer partial set is used only when it holds all of them; `pg` / `garage` without a name need a full set; none = refused, name the set with `--set <id>`) |
| `ops retention [--dry-run]` | GFS plan and deletion (`DONE` deleted first) |
| `ops daemon` | §14 scheduler + `/healthz` + `/metrics` (port 9105) |
| `ops metrics` | prints the ops metric families (§10.1) |
| `ops admin <svc> <METHOD> <path> [--body json]` | post-deploy calls with the `vijor-ops` token to `http://<svc>:3000` |
| `ops render-obs --out <dir>` | Alertmanager config, rules (runbook URL, A7 absent-consumer matcher), `file_sd` targets; directories 755 and files 644 (read by Prometheus/Alertmanager, uid 65534, from the `obsconfig` volume at `/obs-config`); alias `ops render-alertmanager` prints the Alertmanager config |
| `ops render-redirects [--check]` | `infra/caddy/legacy-redirects.csv` → `infra/caddy/prod/snippets/legacy-redirects.caddy` |
| `ops render-kuma --apex <apex> [--skip a,b]` | importable Uptime Kuma JSON |
| `ops realm-sanitize <in> <out>` | dev partial export → production realm (placeholders only) |
| `ops compose-check <json\|-> --env --topology` | R1–R18 on `docker compose config --format json` |
| `ops env-check <compose…> --template <file> [--env prod]` | template completeness, secrets empty, public values, prod boot policy |
| `ops env-fill <example> [--keep a,b]` | example with dummy values (for `config` checks only) |
| `ops secret-scan [--files-from -\|<list file>] [paths…]` | tracked files (`git ls-files`) by default; `--files-from` reads the list (one path per line or NUL) from stdin or a file |
| `ops dashboards-check <dir>` | metrics and datasource uids of the Grafana dashboards |
| `ops parity --base <url> [--sitemap] [--resolve h:443:ip] [--insecure]` | cutover content parity |
| `ops redirects-check --base <url>` | legacy redirects answer their code and `Location`; targets 200; unknown 404 |
| `ops caddy-diff <current> <cutover>` | T2 host Caddyfile: only the `vijornetworks.com` block may change |

## Running it in dev (never staging/prod here)

```bash
# throwaway key and target under /tmp; the ops image on the dev network; PGPASSWORD exported once, passed by name
mkdir -p /tmp/vijor-p7-ops && chmod 700 /tmp/vijor-p7-ops
( umask 077; docker run --rm --entrypoint age-keygen vijor/ops:p7 2>/dev/null > /tmp/vijor-p7-ops/key )   # age-keygen -o /dev/stdout fails as uid 10001
set -a; . ./.env; set +a; export PGPASSWORD="$PG_ADMIN_PASSWORD"
OPS="docker run --rm --network vijor_default -u $(id -u):$(id -g) -v /tmp/vijor-p7-ops:/tmp/vijor-p7-ops \
  -e BACKUP_ENV=dev -e BACKUP_LOCAL_DIR=/tmp/vijor-p7-ops/target -e OPS_WORK_DIR=/tmp/vijor-p7-ops/work \
  -e BACKUP_AGE_RECIPIENTS=$(grep -oE 'age1[0-9a-z]{58}' /tmp/vijor-p7-ops/key) -e BACKUP_AGE_IDENTITY_FILE=/tmp/vijor-p7-ops/key \
  -e PGHOST=postgres -e PGUSER=$PG_ADMIN_USER -e PGPASSWORD -e S3_ENDPOINT=http://garage:3900 -e S3_ACCESS_KEY -e S3_SECRET_KEY \
  -e KEYCLOAK_URL=http://keycloak:8080 -e KEYCLOAK_ADMIN -e KEYCLOAK_ADMIN_PASSWORD vijor/ops:p7"
$OPS backup && $OPS verify --set latest && $OPS drill --set latest && $OPS retention --dry-run
rm -rf /tmp/vijor-p7-ops
```

Azurite (only with `MemAvailable ≥ 900 MB`): `docker run -d --name vijor-p7-azurite --network vijor_default
--memory 256m -p 127.0.0.1:10000:10000 mcr.microsoft.com/azure-storage/azurite:3.34.0 azurite-blob --blobHost
0.0.0.0 --skipApiVersionCheck --loose`, then the same command with `-e BACKUP_TARGET=azure -e
AZURE_BLOB_CONNECTION_STRING="DefaultEndpointsProtocol=http;AccountName=devstoreaccount1;AccountKey=<the public
Azurite key>;BlobEndpoint=http://vijor-p7-azurite:10000/devstoreaccount1;"` and `--only pg:vijor_catalogo`;
remove the container afterwards.

## Tests

| Script | What |
|---|---|
| `pnpm --filter @vijor/ops test` | unit tests (`src/**/*.test.ts`, `test/*.test.ts`); excludes `test/**/*.int.test.ts` |
| `pnpm --filter @vijor/ops exec vitest run src/domain --coverage` | domain coverage gate (90/85) |
| `pnpm --filter @vijor/ops test:int` | integration tests. Without Docker: `daemon.int.test.ts` (fake clock + fake runner) and `retention.int.test.ts` run; the rest are skipped |
| inside the image (binaries + dev stack) | `docker run --rm --network vijor_default -u $(id -u):$(id -g) -v /data/vijor-erp:/data/vijor-erp -w /data/vijor-erp/tools/ops -e OPS_INT_STACK=1 -e OPS_INT_TMP=/tmp -e PGHOST=postgres … --entrypoint node vijor/ops:p7 node_modules/vitest/vitest.mjs run --config vitest.int.config.mjs` (+ `-e AZURITE_URL=http://vijor-p7-azurite:10000/devstoreaccount1` with Azurite running) |
