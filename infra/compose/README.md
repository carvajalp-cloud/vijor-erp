# infra/compose — staging, production and the local rehearsal

Phase 7 **prepares** production; nothing here has been started on a staging or production host. Owner
runbooks: `docs/runbooks/deploy.md`, `rollback.md`, `backup-restore.md`, `cutover.md`. Contract: CONTRACT §7.

## Files

| File | What |
|---|---|
| `stack.yml` | Every component: images by tag (`${VIJOR_REGISTRY:-vijor}/<name>:${TAG_<NAME>:-${VIJOR_TAG}}`; third-party by version **and** digest), environment (secrets `${VAR:?}`), healthchecks, infra-only `depends_on`, networks `data` (internal) / `backend` / `edge` (pinned `172.30.70.0/24`), hardening (non-root, read-only root, `cap_drop: [ALL]`, `no-new-privileges`, `init`, `pids_limit`, json-file logs 10 MB × 5), volumes, profile `obs`. No ports, no limits, no aliases. |
| `staging.yml` / `production.yml` | Project `vijor-staging` / `vijor-prod`, memory/CPU limits (§7.3 S / P), `PG_SHARED_BUFFERS`, NATS byte caps (`NATS_MAX_FILE_STORE` 4GB / 8GB, `STREAM_MAX_BYTES` 256MB / 512MB). Production also makes WhatsApp + SMTP mandatory (B4), Keycloak SMTP mandatory and defaults `BACKUP_TARGET=azure`. |
| `topology-t1.yml` | T1 (own host): edge publishes `80:80` / `443:443` and carries the six public hostnames as network aliases (hairpin with valid certificates). |
| `topology-t2.yml` | T2 (behind the host Caddy): edge publishes only `127.0.0.1:8088:8088`; erp, portal, tecnico, web, clientes get `extra_hosts … :host-gateway` for the public hostnames. |
| `rehearsal.yml` | Project `vijor-rehearsal` on the dev server: tmpfs data, loopback ports `127.0.0.1:18080/18443`, column R limits, no Keycloak (`keycloak.invalid` issuer), Turnstile test secret. |
| `.env.staging.example`, `.env.production.example`, `.env.rehearsal.example` | Templates: every variable, secrets empty (owner supplies) or `CHANGE_ME` (generated on the host), public values filled. Comments name the `secrets-inventory.md` row (Sn). |
| `vijor.sh` | The only way to run compose for an environment (see below). |
| `rehearsal.sh` | `up` / `check` / `down` of the local rehearsal. |
| `secrets/README.md` | File-based credentials under `secrets/<env>/` (gitignored). |
| `state/` | Deployed tags `state/<env>.tags` and `<env>.tags.prev`, written by `infra/deploy/deploy.sh` (gitignored). |

## vijor.sh

```bash
bash infra/compose/vijor.sh <staging|prod|rehearsal> <docker compose args…>
# = docker compose -f stack.yml -f <staging|production|rehearsal>.yml -f topology-<t1|t2>.yml \
#     --env-file .env.<staging|production|rehearsal> [--env-file state/<env>.tags] <args…>
```

- Refuses an env file whose mode is not `600`, and one whose `ENV_NAME` does not match (rehearsal = `staging`).
- For `staging`/`prod`, refuses **anything but `config`** unless `/etc/vijor-host` contains that environment
  name (one line, e.g. `prod`). The dev server has no `/etc/vijor-host`: nothing can start there by mistake.
- The topology overlay comes from `TOPOLOGY=T1|T2` in the env file.
- Compose runs with a clean environment: values come only from the env files (a variable exported in your
  shell never overrides them).
- `VIJOR_ENV_FILE=<path>` points to another env file (same rules) — used by checks with a filled copy.

T1 vs T2: T1 → in the env file `CADDY_MODE=tls`, `EDGE_HTTP_PUBLISH=80:80`, `EDGE_HTTPS_PUBLISH=443:443`,
`ACME_EMAIL` set. T2 → `topology-t2.yml` itself sets `CADDY_MODE=behind_host` and publishes only
`127.0.0.1:8088:8088` (plain http; R7), whatever the env file says. `SITE_SCHEME` is never set (the edge image
derives it from `CADDY_MODE`).

## Validating (dev server; nothing starts)

```bash
T=$(mktemp -d /tmp/vijor-p7-env.XXXX); chmod 700 $T
node tools/ops/dist/cli.js env-fill infra/compose/.env.staging.example > $T/.env.staging; chmod 600 $T/.env.staging
docker compose -f infra/compose/stack.yml -f infra/compose/staging.yml -f infra/compose/topology-t1.yml \
  --env-file $T/.env.staging config -q
docker compose … --profile obs config --format json > $T/s.json
node tools/ops/dist/cli.js compose-check $T/s.json --env staging --topology T1      # R1–R18
node tools/ops/dist/cli.js env-check infra/compose/stack.yml infra/compose/staging.yml --template infra/compose/.env.staging.example
rm -rf $T
bash infra/compose/vijor.sh staging up -d      # refused here (no /etc/vijor-host): exit 2, nothing started
```

`env-check` warns that `TOPOLOGY`, `EDGE_HTTP_PUBLISH` and `EDGE_HTTPS_PUBLISH` are "unused": they are read by
`vijor.sh` and the topology overlays, which `env-check` is not given.

## The rehearsal (dev server only, `pnpm` gate / `demo:phase7` step 6)

```bash
bash infra/compose/rehearsal.sh up      # MemAvailable ≥ 1400 MB (exit 3 = SKIPPED), images vijor/*:p7 + web:p7-rehearsal
bash infra/compose/rehearsal.sh check   # rollback, edge, hairpin, ISR, dev endpoints, Turnstile, restore replace
bash infra/compose/rehearsal.sh down    # always (trap); leaves no container, volume, network or p7-broken image
```

Run it under the build lock (`flock -o -w 3600 /tmp/vijor-build.lock …`). It never touches the dev stack
(project `vijor`), never the host Caddy, and publishes only on `127.0.0.1`.

## Rules that keep this safe

- Never start `vijor-staging` / `vijor-prod` on the dev server; never the `obs` or `edge` profiles of the dev
  stack; never `docker compose down -v`.
- Never put a real value in a template; `ops secret-scan` runs in the gate.
- Passwords that go into URLs or the NATS config are hex (`openssl rand -hex 32`).
- Postgres role passwords are read by `infra/postgres/init` **only on an empty data directory**; rotating them
  later is `ALTER ROLE` (credential-rotation.md).
- `TAG_WEB` is per environment (`<tag>-staging`, `<tag>-prod`): `NEXT_PUBLIC_*` are inlined at build time.
- Absent components (generic, empty by default since Phase 8): `ABSENT_COMPONENTS="a b" deploy.sh …` leaves
  those components out and writes the list to `state/<env>.tags` (Prometheus targets, the A7 matcher and Kuma
  follow). `integraciones` (Vijor NetOps) runs in every environment; with `NETOPS_MODE=simulated` in prod it boots
  with a warning (`ops env-check`: `netops_simulated`) and keeps every NetOps-backed content flag locked.
