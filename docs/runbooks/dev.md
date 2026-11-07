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
(cd services/catalogo && pnpm exec tsx --env-file=.env src/seed.ts)   # real catalogue (`pnpm db:seed` alone does not read .env)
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
docker run --rm --network vijor_default natsio/nats-box:latest nats --server nats://nats:4222 stream ls </dev/null   # the streams + DLQ
curl -s 'localhost:8222/jsz?streams=true&consumers=true'                                                        # same data from the monitoring port
pnpm demo:phase0                                                                                                 # publish → consume round trip
```
`nats-init` is a one-shot container (it exits after creating the streams), so `docker compose exec nats-init …` does not work: use a throwaway `nats-box` on the `vijor_default` network. Consumers are `<service>-on-<module>`; dead letters land on `dlq.<service>` (stream `VIJOR_DLQ`).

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

## 5c. Phase 2: ventas pipeline, clientes, notificaciones, ERP
```
for s in catalogo ventas mesa clientes notificaciones; do (cd services/$s && nohup node --env-file=.env dist/main.js > /tmp/$s.log 2>&1 &); done
(cd services/catalogo && node --env-file=.env dist/seed.js)      # also republishes catalogo.* → ventas read models
bash infra/keycloak/seed-dev-users.sh                            # once: dev users (admin@vijor.test …, password vijor-dev-2026) + service-account roles
(cd apps/erp && corepack pnpm exec next start -p 3101)           # ERP → forward 3101 AND 8080 (Keycloak login runs in the browser)
pnpm demo:phase2                                                 # lead → quote → acceptance → contract → OTP → signature → account → welcome
pnpm e2e                                                         # web: forms, booking, quote acceptance + signature
pnpm e2e:erp                                                     # ERP: Keycloak login, lead, quote
```
Ports: clientes 3012 · notificaciones 3015 · erp 3101. Each service's `.env` from its `.env.example`; ventas needs `S3_ACCESS_KEY/S3_SECRET_KEY` (root `.env`), clientes needs `KEYCLOAK_CLIENT_SECRET` (= `CLIENTES_SERVICE_SECRET`) and `REDIS_URL`, notificaciones runs `WHATSAPP_MODE=simulated` / `EMAIL_MODE=simulated` until the credentials arrive (messages are visible in the ERP → Mensajes). WhatsApp inbound in dev: `POST http://localhost:3015/api/v1/dev/whatsapp/inbound {"from":"+5076…","text":"…"}`.

## 5d. Phase 3: help desk, monitoring, technician PWA
Start consumers before producers: notificaciones, clientes, mesa and monitoreo first, then catalogo and ventas. On the very first Phase-3 boot the new durables (`mesa-on-clientes`, `monitoreo-on-clientes`, `mesa-on-notificaciones`, `mesa-on-monitoreo`, `notificaciones-on-monitoreo`, `clientes-on-monitoreo`) replay ≤ 30 days of their streams; mesa and notificaciones skip events older than their first-boot cutover (`mesa_settings` / `settings` `*_since`).
```
for s in notificaciones clientes mesa monitoreo catalogo ventas; do (cd services/$s && nohup node --env-file=.env dist/main.js > /tmp/$s.log 2>&1 &); done
for p in 3015 3012 3013 3014 3010 3011; do curl -s -o /dev/null -w "$p %{http_code}\n" localhost:$p/health/ready; done   # all 200
(cd services/catalogo && node --env-file=.env dist/seed.js); (cd services/mesa && node --env-file=.env dist/seed.js)
bash infra/keycloak/seed-dev-users.sh                                     # dev users: tecnico@ / coordinador@ / admin@vijor.test, password vijor-dev-2026
(cd apps/web && nohup corepack pnpm exec next start -p 3100 > /tmp/web.log 2>&1 &)
(cd apps/erp && nohup corepack pnpm exec next start -p 3101 > /tmp/erp.log 2>&1 &)
(cd apps/tecnico && nohup corepack pnpm exec next start -p 3103 > /tmp/tecnico.log 2>&1 &)   # PWA → forward 3103 AND 8080
pnpm demo:phase3        # 14 steps: WhatsApp → ticket → SLA 60/90/breach → reply → visits → check-in/out → RMM → backup → device count → link → flags
pnpm e2e:erp            # ERP: Pipeline (unchanged) + tickets (manual ticket → reply → resolve)
pnpm e2e:tecnico        # PWA, 3 specs (~22 s): tecnico (login, offline check-in synced, equipment, installability), shell (service worker and caches), shared-device (another technician's queued change is never sent, §10.4 rules 1 and 7)
```
Restart one process by its port, never with `pkill -f` (that kills every service): `fuser -k 3013/tcp`, then start it again as above. Ports: monitoreo 3014 · tecnico 3103.

`.env` additions (copy `.env.example`; take secrets from the root `.env` inside the shell without printing them; mode 600):

| File | Keys |
|---|---|
| `services/mesa/.env` | `REDIS_URL=redis://:<REDIS_PASSWORD>@localhost:6379/4`, `S3_ENDPOINT=http://localhost:3900`, `S3_REGION=garage`, `S3_ACCESS_KEY` / `S3_SECRET_KEY` (copy the four `S3_*` lines of `services/ventas/.env`, the same Garage key as the root `.env`; without them photos answer 503 `storage_unavailable`), `MESA_DEFAULT_TECHNICIAN_EMAIL=tecnico@vijor.test`, `MESA_CHECKIN_GRACE_MIN=15`, `MESA_PHOTO_MAX_BYTES=5242880` |
| `services/monitoreo/.env` (new) | the generated keys (`PORT=3014`, `DATABASE_URL` of `vijor_monitoreo`, `AUTH_DISABLED=true` in dev only) + `REDIS_URL=…/5`, `RMM_MODE=simulated`, `RMM_BASE_URL=`, `RMM_API_KEY=`, `RMM_WEBHOOK_SECRET` (≥ 24 characters), `RMM_BACKUP_MAX_AGE_HOURS=36`, `LINK_PROBE_INTERVAL_SEC=60`, `LINK_FAILURE_THRESHOLD=3`, `LINK_RECOVERY_THRESHOLD=2`, `LINK_PROBE_TIMEOUT_MS=5000`, `LINK_FLAP_WINDOW_MIN=30`, `LINK_CONTROL_TARGET=https://dns.google`, `LINK_CONTROL_BLIND_RUNS=5`, `DEVICE_ACTIVE_DAYS=30` |
| `services/notificaciones/.env` | `NOTIF_INTERNAL_WHATSAPP=50769990000` (a staff number, never the public business number), `NOTIF_INTERNAL_EMAIL=soporte@vijor.test`, `ERP_URL=http://localhost:3101`; `WHATSAPP_MODE` / `EMAIL_MODE` stay `simulated` |
| `apps/erp/.env` | `MONITOREO_URL=http://localhost:3014` |
| `apps/tecnico/.env` (new) | `AUTH_SECRET`, `AUTH_URL=http://localhost:3103`, `AUTH_TRUST_HOST=true`, `AUTH_KEYCLOAK_ISSUER=http://localhost:8080/realms/vijor`, `AUTH_KEYCLOAK_ID=tecnico`, `MESA_URL=http://localhost:3013` |
| `apps/web/.env` | `REVALIDATE_SECONDS` small in dev (export the same value before `pnpm demo:phase3`: step 14 polls the site for up to 2 × that + 30 s) |

- **The demo** aborts (exit 2, nothing created) unless the six services answer `/health/ready` and notificaciones `GET /api/v1/status` reports `whatsappMode` and `emailMode` `simulated` (its synthetic numbers are valid Panamá mobiles), and when ventas' plan read model still differs from catalogo after the republish of step 0 (see "Republish the catalogue" below). It also needs notificaciones with `NOTIF_INTERNAL_*` (internal alerts of steps 4 and 8), mesa with `REDIS_URL …/4` and `S3_*`, monitoreo with `RMM_MODE=simulated` and a `LINK_CONTROL_TARGET` the server reaches (step 12), catalogo on 3010 (step 12 recovers the demo link by pointing its monitor at `http://localhost:3010/health/live`), and `REVALIDATE_SECONDS` exported with the web's value before the run: `export REVALIDATE_SECONDS=$(grep -E '^REVALIDATE_SECONDS=' apps/web/.env | cut -d= -f2)` (step 14 polls `/soporte-ti` and `/internet` for up to 2 × that + 30 s and stops as soon as the promises show).
- **Included visits** are catalogue data, never a fixed number in code or in the demo: Básico 1, Negocio 1, Empresa 2 per month since the owner's amendment of 2026-11-07 (`services/catalogo/src/seed.ts` and the live catalogue; a signed contract keeps the number it was signed with). The demo reads the plan's `visitsIncluded`; with its Negocio contract, step 8 books the extra visit (`billableExtra true`, `mesa.visita_extra.requerida` with `visitsUsed`/`visitsIncluded` 1/1) right after the first one and runs the missing check-in watch on it, and step 14 checks each plan card of `/soporte-ti` against its own value.
- **What the demo leaves**: it switches a content flag ON only when every step that proves it passed in the same run (and OFF when an earlier run left it ON and its proof fails now), keeps the RMM-dependent flags OFF and exits 0 only with 14/14 steps verified and no new dead letters of the Phase-3 services (exit 1 otherwise). Each run creates one account (`Demo Fase 3 <stamp>, S.A.`, WhatsApp `6xxx-xxxx`) and step 13 ends it: the first visit checked out before its slot, the other demo visits cancelled, every ticket resolved, the backup back to ok, the link monitor deactivated (step 12), the simulated agents retired (21 after step 11) and both contracts (soporte, internet) cancelled with the reason "fin de la demo". Inside the 30-day guarantee a cancellation ends the service at once, so the account becomes `cancelado` (clientes emits `cuenta.actualizada {reason "estado"}`) and the demo checks that monitoreo and mesa see it. What stays is history: the cancelled account and contracts, the resolved tickets, the visits, the retired agents, the equipment rows and the simulated messages. Without that end, every past demo account would take one slot of the single technician's agenda every month from the second month on (mesa's automatic preventive run books a visit and opens a ticket for each active account, from the slots the public booking calendar sells), its simulated backup, which never refreshes, would reopen a "Respaldo fallido" ticket about 36 h after the run, and its internet site, whose monitor step 12 deactivates, would stay in monitoreo `/status.unmonitoredInternetSites`.
- **Order with the e2e suites** (as in the integration gate): `pnpm test --concurrency=1` with the services stopped → services and apps started → catalogue republished (`curl -s -X POST localhost:3010/api/v1/admin/republish`, see the next point) and a wait until ventas' `plan_rm` shows `negocio|1` (poll the check of the next point every 2 s, up to 60 s; stop when it never does) → `pnpm e2e`, `pnpm e2e:erp`, `pnpm e2e:tecnico` → `pnpm demo:phase3` → `fuser -k 3014/tcp; E2E_MONITOREO_DOWN=1 bash tools/e2e/run-e2e.sh erp` → start monitoreo again. Stop only monitoreo for that run: notificaciones (3015) keeps running, because both `run-e2e.sh` and the ERP Playwright `globalSetup` (`apps/erp/e2e/global-setup.ts`, before every ERP run, the `@monitoreo-down` one included) read its `GET /api/v1/status` and abort unless `whatsappMode` and `emailMode` are `simulated` (N30); the two checks coexist. The "servicio no disponible" spec needs an `rmm` ticket in mesa, which demo step 9 creates; without one that test is reported as skipped instead of proving the panel.
- **Republish the catalogue after `pnpm test`**: ventas' integration test `services/ventas/test/sales.int.test.ts` (unchanged since Phase 2) writes its Phase-2 fixtures into the live ventas read models and leaves them there: plan `negocio` with 2 visits, plan `conecta`, add-on `usuario_adicional`, promotion `instalacion_gratis` with `used 0` and rule `combo_internet`. Until the catalogue is republished, every new quote and contract takes Negocio's 2 visits instead of the catalogue's 1, so demo steps 1, 6, 7 and 8 fail (integration gate, 2026-11-07). `POST localhost:3010/api/v1/admin/republish` re-emits every catalogue entity and ventas upserts each row with the live values. The demo compares ventas' plans (`GET localhost:3011/api/v1/catalog`) with catalogo's (`GET localhost:3010/api/v1/plans`: visits, users and price of every priced plan) in step 0; when they differ it prints the difference, republishes and waits until ventas agrees before it creates anything (exit 2 when ventas never does). The e2e suites do not check, so republish before them. Check: `docker exec vijor-postgres-1 sh -c 'psql -U "$POSTGRES_USER" -d vijor_ventas -Atc "select code, visits_included from plan_rm order by code"' </dev/null` lists `basico|1`, `empresa|2` and `negocio|1`.
- **Preventive visits**: the automatic runs (BullMQ cron at 06:30 Panamá on day 1 and the hourly catch-up on Panamá days 1–7) skip accounts whose company starts with `TEST `; `POST http://localhost:3013/api/v1/jobs/preventive-visits {"period":"YYYY-MM","accountId":"<uuid>"}` always runs. An account whose contract starts during a month is eligible from the next month on (F7). `pnpm demo:phase3` cancels its account in step 13, so its accounts never are; the accounts left by `pnpm demo:phase2` (`Demo Dos <stamp>, S.A.`) and the Phase-2 account `Fase Dos, S.A.` (which `apps/web/e2e/contract.spec.ts` signs a new contract for at every run) stay `activo` and, from 2026-12 on, each gets one preventive visit and ticket a month.
- **clientes**: `curl -s -X POST localhost:3012/api/v1/admin/republish` → `200 {"accounts":N}` (one `clientes.cuenta.actualizada {reason "republish"}` per account, without credentials). `GET /api/v1/dev/outbox?subject=&limit=` (admin, `ENV_NAME` dev or test, else 403 `dev_only`) returns only `clientes.usuarios.actualizados.v1`; any other subject answers 403 `forbidden_field` (account events carry contacts and one-time passwords). mesa and monitoreo show only their own `mesa.*` / `monitoreo.*` subjects there.
- **Notifications**: the Phase-3 template table (codes, recipients, dedupe keys, correlation rules) and the note on Meta's 24-hour window are in `services/notificaciones/README.md`. Every ticket message carries a UUID `correlation.ticketId`; the internal `monitoreo_sin_control` / `monitoreo_control_restablecido` alerts carry `correlation {}` (they belong to no ticket).
- **Dead letters**: `docker run --rm --network vijor_default natsio/nats-box:latest nats --server nats://nats:4222 stream subjects VIJOR_DLQ </dev/null` (messages per `dlq.<service>`); read one with `… stream view VIJOR_DLQ` and fix the handler before replaying anything.
- **Read-model rebuild** (mesa, monitoreo, notificaciones): `POST http://localhost:3012/api/v1/admin/republish` re-emits every account as `clientes.cuenta.actualizada` (no welcome is resent). A full rebuild of one consumer: stop the service, delete its read-model rows, `nats consumer rm VIJOR_CLIENTES <svc>-on-clientes` (nats-box), start the service, then republish.
- **Integration tests** run only against the dev stack, never against staging. Stop your own service before its integration tests (they share its database and outbox relay) and start it again afterwards: `fuser -k 3013/tcp; corepack pnpm turbo run test --filter=@vijor/mesa --ui=stream; (cd services/mesa && nohup node --env-file=.env dist/main.js > /tmp/mesa.log 2>&1 &)`.
- **mesa's suites** (`tickets`, `sla`, `visits`, `monitoring`, `equipment`, `readmodel`) need mesa stopped and run one at a time with the e2e suites and the demo (the lock below). They touch shared dev data: V2 (`visits`) blocks every free slot of the real 30-day horizon for under a second (the blocks are removed in `finally` and by the `TEST ` prefix clean-up); S4 (`sla`) runs `POST /jobs/sweep`, which evaluates every due real ticket as of now (`afterAll` then marks those outbox rows published); a full run takes about 30 `TK-` numbers. The V9 photo upload (201) runs only with storage keys and is skipped otherwise. To run it, export the keys for that command only and call pnpm directly. Turborepo runs tasks in strict environment mode (`turbo.json` declares no pass-through), so a `turbo run test` would drop the `S3_*` variables and skip V9 again: `(set -a; . <(grep -E '^S3_(ENDPOINT|REGION|ACCESS_KEY|SECRET_KEY)=' services/mesa/.env); set +a; corepack pnpm --filter @vijor/mesa test)`. The integration gate of 2026-11-07 ran it this way: 19 files, 214 tests, none skipped.
- **Coverage gate** (help desk and monitoring rules): `corepack pnpm --filter @vijor/mesa exec vitest run src/domain --coverage` and the same for `@vijor/monitoreo` — ≥ 90 % lines / 85 % branches (thresholds in each `vitest.config.mjs`; CI runs both).
- **Shared server lock** (2 vCPU / 3.8 GB): every install, build, typecheck, lint, test, `db:generate`, service or app (re)start, e2e run and demo takes the global lock **with `-o`**; long jobs run detached and you poll the log: `nohup setsid flock -o -w 3600 /tmp/vijor-build.lock bash /tmp/run-<label>-<n>.sh > /tmp/run-<label>-<n>.log 2>&1 &`. Without `-o` every service or `next start` launched by the script inherits the lock's file descriptor and keeps the lock after the script ends, which blocked every other job twice on 2026-11-07. Hold the lock only while working and never sleep while holding it; services build with `--concurrency=2`, Next apps one at a time; `next start`, never `next dev`; never start the `obs` profile while building.
- **`.env` permissions**: every `.env` stays mode 600. `chmod -R a+rX <dir>` (for example after extracting a sync tar) turns them into 644, so follow it with `find <dir> -name .env -not -path '*/node_modules/*' -exec chmod 600 {} +`.
- **`AUTH_DEBUG`** stays unset on the shared dev server: Auth.js debug output carries the OAuth access, refresh and id tokens, and apps/erp and apps/tecnico install `logger.debug` only with `AUTH_DEBUG=true` (erp's server `.env` had it until 2026-11-07; the `/tmp` run logs that held such lines were scrubbed). Use it only to debug a login on your own machine.
- **The e2e suites** (`pnpm e2e`, `pnpm e2e:erp`, `pnpm e2e:tecnico`) stop with exit 2 before Playwright starts unless notificaciones `GET /api/v1/status` reports `whatsappMode` and `emailMode` `simulated` (`tools/e2e/run-e2e.sh`, N30): their numbers 6112-4242 and 6112-0000 are valid Panamá mobiles, and `tickets.spec.ts` sends a staff WhatsApp reply.
- **PWA on a phone**: the service worker, geolocation and the camera need a secure context — `localhost` (VS Code port forwarding of 3103 and 8080) or HTTPS; any other origin over plain HTTP loses them (ADR-0010).
- **Real RMM** (later): `RMM_MODE=real` needs `RMM_BASE_URL`, `RMM_API_KEY` and a non-default `RMM_WEBHOOK_SECRET`; the dev simulators `/dev/rmm/*` and `/dev/links/*` then answer 403.

## 5e. Amendment A1: prices v2, Conecta as a managed link, contract and signature, operations (ADR-0011)
**Deploy and restart order (D38, consumers first; dev rebuilds everything at once but restarts in this order):** `packages/events` → catalogo with migration `0002` (**no seed yet**) → notificaciones + clientes → mesa with migration `0003` → ventas with migration `0002` → catalogue seed (prices v2, add-ons with history and `billing`, Conecta's name and description, the six flags; its `republishAll` gives ventas the `billing` of each add-on) → mesa extra-visit republish → monitoreo with migration `0001` → apps/web, apps/erp, apps/tecnico. No plan quote is created between ventas and the seed (it would snapshot the old prices). In staging/prod one module at a time, each with the owner's confirmation.
```
start_svc() { (cd "services/$1" && nohup node --env-file=.env dist/main.js > "/tmp/$1.log" 2>&1 &); }
start_svc catalogo; start_svc notificaciones; start_svc clientes; start_svc mesa; start_svc ventas   # each: wait for /health/ready
(cd services/catalogo && corepack pnpm exec tsx --env-file=.env src/seed.ts)                         # after ventas A1 is up; `pnpm --filter @vijor/catalogo db:seed` alone fails (no SERVICE_NAME/DATABASE_URL: it does not read .env)
curl -s -X POST -H 'content-type: application/json' -d '{}' localhost:3013/api/v1/admin/extra-visits/republish   # {"emitted":N}
start_svc monitoreo
(cd apps/web && nohup corepack pnpm exec next start -p 3100 > /tmp/web.log 2>&1 &)   # then erp 3101, tecnico 3103
export REVALIDATE_SECONDS=$(grep -E '^REVALIDATE_SECONDS=' apps/web/.env | cut -d= -f2)
pnpm demo:a1            # 10 steps; exit 0 only with 10/10 verified and no new dead letters
```
- **`pnpm demo:a1`** (`tools/demo/amendment-a1.mjs`) has the prerequisites of `pnpm demo:phase3` (services with `AUTH_DISABLED=true`, notificaciones simulated with `NOTIF_INTERNAL_*`, monitoreo `RMM_MODE=simulated`, web on 3100) plus the A1 catalogue seed; it aborts with exit 2 before creating anything otherwise. Steps: [1] catalogue v2 (150/375/550, Conecta 79 renamed, extra user 20 monthly, extra visit 40 one-time, six flags) → [2] the site before the flags → [3] plan quote with its `priceTerms` (monthly 445.66) → [4] acceptance with the security contact, WhatsApp-only code, signature with ID, role and three declarations, two hashes, `contrato_firmado` with the link whose PDF hashes to `signedPdfSha256` → [5] four extra visits: accepted (twice, idempotent), rejected, unanswered (dev expiry) and cancelled → [6] security incident: hint, confirmation, notices at 0/24/48/66/72 h exactly once, close → [7] a 7-hour outage with claim number, carrier account and the credit request → [8] the 60-day renewal notice once per contract number → [9] KPIs and the breach list → [10] `visita_adicional_cotizada` ON only if [5] passed, `aviso_incidentes_seguridad` ON only if [6] passed (OFF otherwise, also when an earlier run left them ON); `precio_congelado_12m`, `salida_por_sla`, `mfa_cuentas`, `respaldo_probado_mensual` and the four RMM flags stay OFF → [fin] clean-up (demo visits cancelled, tickets resolved, the demo account's contracts cancelled inside the guarantee as in demo:phase3) and the dead-letter check of the six services. Each run creates one account `Demo A1 <stamp>, S.A.`. `pnpm demo:phase0`–`phase3` keep working with prices v2 (phase0 PUTs Negocio's current values back, so it never opens a price version; phase1 reads the expected prices from `GET /plans`; phase2/phase3 sign with the A1 body; phase3 prints the automatic extra-visit quote of its step 8 and keeps `respaldo_probado_mensual` among the RMM flags).
- **Prices** live only in catalogo `GET /api/v1/plans` and `GET /api/v1/addons` (public; versions in `plan_prices` / `addon_prices`, `PUT /plans/:code` and `PUT /addons/:code` open a version only when the price changes). The seed versions a price back to its seed value when they differ (T-4): change prices through the ERP **and** the seed values together, or stop re-running the seed in production. Quotes freeze `price_terms`; contracts keep them.
- **`services/ventas/.env`**: `SIGN_OTP_CHANNELS=whatsapp` (default; comma list `whatsapp,email`) — signing codes go by WhatsApp only so the phone is verified; an admin may allow the e-mail code for one contract with a written reason (`POST /api/v1/contracts/:id/allow-email-otp {reason}`, ERP "Permitir código por correo"; the evidence then says "sin teléfono verificado"). `EXTRA_VISIT_ACCEPT_LEAD_MIN=120` (default) — an extra visit must be accepted that many minutes before its start, never less than 60 minutes after the quote is sent and never past the start.
- **`services/monitoreo/.env`**: `LINK_CREDIT_CLAIM_MIN_DOWNTIME_MIN=360` (default; 1–10 080) — an outage strictly longer than this triggers one automatic credit request to the carrier at recovery, citing DE 73 art. 244 (`reclamo_operador_credito`); the customer gets `enlace_recuperado_credito`. Staff type the carrier's claim number on the outage (ERP `/monitoreo`, `PATCH /api/v1/link-incidents/:id`); the customer's account with the carrier goes on the monitor (`carrierAccountRef`).
- **Extra-visit republish**: `POST localhost:3013/api/v1/admin/extra-visits/republish {}` (admin; optional `visitId`, `period`) re-emits `mesa.visita_extra.requerida` for future billable visits still `pendiente` (never quoted): run it after every ventas deploy that followed mesa, or use "Cotizar visita extra" in the ERP. A visit never quoted is never auto-cancelled; one quoted and not accepted by its deadline is cancelled by mesa's 60-s sweep and the customer is told (`visita_extra_no_aceptada`). Dev: `POST /api/v1/dev/visits/:id/extra-quote/expire {}` runs the same expiry now and answers the `VisitView`.
- **Security incidents**: staff confirm one from the ticket (`POST /api/v1/tickets/:id/security`, admin or coordinador; ERP panel); 72 calendar hours from `knownAt`, reminders and alerts driven by the 60-s sweep (no Redis dependency), never an SLA breach or a credit; a ticket with an open record cannot be closed (`security_open`); close the record with `POST …/security/close {reason, note}`. The phrase hint ("nos hackearon", …) is only an internal alert. Dev: `POST /api/v1/dev/tickets/:id/security/evaluate {at}` → `{emitted[], nextCheckAt, security}` (the stages emitted by that evaluation; a repeated `at` emits nothing). `POST /api/v1/jobs/sweep` (admin) also answers `securityNotices` and `extraVisitsExpired`. In staging/prod `aviso_incidentes_seguridad` also needs `EMAIL_MODE=real` and `NOTIF_INTERNAL_*` (e-mail is the guaranteed channel; WhatsApp outside the 24-hour window needs the Meta templates of contract T-10).
- **KPIs and the breach list**: `GET localhost:3013/api/v1/stats/kpis?period=YYYY-MM` (default: the previous Panamá month; `includeTest=true` / `includeSimulated=true` widen the read) → tickets per contracted user, first-response business minutes (avg/median/p90), % SLA met (by due date), endpoints per technician (point in time), hours per visit; `source "snapshot"` for a closed month (frozen on Panamá days 1–7 by the hourly maintenance, which also runs once at boot — dev already holds the `2026-10` snapshot written when mesa A1 first started) or `"live"`. `GET /api/v1/sla-breaches?accountId=&from=&to=&includeSimulated=` → the recorded breaches (90 days by default, newest first), shown on the ERP customer page.
- **Renewal notice**: clientes' daily lifecycle emits `clientes.contrato.por_vencer` with the contract number; notificaciones sends `contrato_por_vencer` once per number and channel. Dev: `POST localhost:3012/api/v1/dev/jobs/lifecycle {at, contractId}` runs it for one contract and answers 201 `{notices, renewals, closedAccounts}` (strict body: any other field is a 400; 403 `dev_only` outside dev/test).
- **Rules that come with A1**: remote sessions on customer equipment only through Tactical RMM (it records them; the contract's remote-access clause relies on it); services reachable only through Caddy or the internal network — ventas trusts the internal proxy hop (`trust proxy` loopback, linklocal, uniquelocal) to record the signer's real IP, so never expose a service port publicly, and with a CDN in front Caddy needs `trusted_proxies`. In dev (no Caddy) the stored IP is the server's own address.
- **`sales.int.test.ts`** now snapshots the ventas read-model rows it touches and restores them in `afterAll` (T-7), so `pnpm test` no longer leaves the Phase-2 fixtures in `plan_rm`; the demos still compare and republish in step 0 as a guard.
- **Before the first real signature** (nothing blocks automatically): lawyer review of every clause, annex, declaration and notice ("Texto pendiente de revisión de abogado" stays on the PDFs until then), an encrypted password manager for customer credentials, a real Tactical RMM with session audit, the names and countries of the subprocessors (Annex B shows "Por definir"), WhatsApp Business templates or real e-mail, staff two-step login (recommended). See `docs/amendment-a1-plan.md` §3.

## 6. Tests and quality gates
`pnpm lint` · `pnpm typecheck` · `pnpm test` (Turborepo runs every package; on the shared dev server use `pnpm test --concurrency=1` with the services stopped, see §5d). Domain code must keep ≥ 90 % line coverage (`packages/config/vitest.base.mjs`); mesa and monitoreo enforce it with `vitest run src/domain --coverage` (90 % lines / 85 % branches).

## 7. New module
`pnpm gen:service <name>` → `corepack pnpm install` → edit schema → `db:generate` → declare events in `packages/events` → compose/Caddy entries when reachable.

## 8. Back-ups (dev)
Dev data is disposable. `/data/backups` holds the VilmIA respaldo and must not be touched. Production backups (pg_dump + MinIO → Azure Blob) arrive in Phase 7.
