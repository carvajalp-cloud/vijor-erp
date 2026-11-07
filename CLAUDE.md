# Vijor Networks ERP — working conventions

Read `docs/phase-0-proposal.md` and the ADRs in `docs/adr/` first; they are the contract. This file is the short operating manual and is kept current at every phase.

## Language
- Code, identifiers, commits, technical docs: **English**.
- Anything a person reads in the product (UI copy, emails, WhatsApp, PDFs): **Spanish of Panamá, "tú"**, no technical acronyms on public pages. Copy lives in `apps/*/messages/es-PA.json`, never hard-coded in components.

## Layout
- `apps/*` Next.js 15 front ends · `services/*` NestJS 11 modules (one database each) · `packages/*` shared code · `infra/*` runtime config · `tools/*` scripts.
- A service **never imports another service or app**; only `@vijor/*` packages. Enforced by eslint (`import/no-restricted-paths`). Modules talk through NATS events (ADR-0003) and read others' data only from their own read models (ADR-0004).
- Inside a service: `src/domain` (pure rules, no I/O, unit-tested) → `src/application` (use cases) → `src/infrastructure` (Drizzle, NATS, HTTP clients) → `src/http` (controllers, Zod DTOs) → `src/events` (consumers). Dependencies point inward.

## Events
- Contracts only in `packages/events` (Zod). Subject `<module>.<entity>.<event>.v<N>`; stream `VIJOR_<MODULE>`.
- Producers write to `outbox` in the same transaction; consumers insert into `inbox` first (idempotent). Never publish from a controller directly.
- Breaking payload change = new version `.vN+1`; keep the old one for one release.

## Data
- Drizzle ORM; schema in `src/infrastructure/db/schema.ts`; migrations generated with `pnpm --filter <svc> db:generate` and committed under `services/<svc>/drizzle/`; applied on boot (advisory lock).
- Every table: `tenant_id`, `created_at`, `updated_at` (+ `created_by/updated_by` on mutable rows). Money = `numeric(12,2)` + currency; arithmetic only in `domain/` with `decimal.js`.

## Running things
- **Everything runs on the server `20.1.179.127`** (ADR-0008): repo at `/data/vijor-erp` (symlink `~/vijor-erp`), VS Code Remote-SSH, user `vilmai`. The PC is a thin client.
- Toolchain on the server (nothing global beyond what was there): Node 22 via nvm (`.nvmrc`), `corepack pnpm` (aliased as `pnpm` below), Docker 29 + Compose. Over non-interactive SSH, prefix `export PATH="$HOME/.nvm/versions/node/v22.23.1/bin:$PATH"`.
- `pnpm install` → `pnpm stack:up` (profiles core+auth+pdf; **never `edge` on the server** — the host Caddy serves the holding page and is the only edge) → `pnpm --filter @vijor/<svc> dev`.
- Reach dev ports through VS Code port forwarding: Postgres 5432, NATS 4222/8222, Redis 6379, Garage S3 3900 / admin 3903, Keycloak 8080, Gotenberg 3005, apps 3100–3103, Grafana 3200 (obs profile, on demand only — RAM).
- Secrets only in `.env` files (ignored, mode 600) — each service documents its variables in `.env.example`. Line endings LF (`.gitattributes`).

## Phase 1 specifics (apps/web)
- Public copy only in `apps/web/messages/es-PA.json`; promise blocks only through `components/promise.tsx` (`IfFlag` / `flagOn`) — never hard-code a promise.
- The site talks to `catalogo` and `ventas` server-side only (`src/lib/*.ts`, route handlers under `src/app/api`); responses are validated with Zod.
- Booking = saga: web → ventas `POST /visit-requests` → `ventas.visita.solicitada` → mesa reserves → `mesa.visita.confirmada` → ventas; availability comes from ventas' `slot_rm` fed by `mesa.agenda.cupos`.
- Services: catalogo 3010 · ventas 3011 · mesa 3013 · web 3100. e2e + Lighthouse run in the Playwright container (`pnpm e2e`, `pnpm lighthouse`).

## Phase 2 specifics (ventas, clientes, notificaciones, apps/erp)
- Read models are fed by events only (`ventas` ← `catalogo.*`, `notificaciones` ← `ventas.lead.*` / `clientes.cuenta.creada`); `POST /api/v1/admin/republish` in catalogo (or its seed) rebuilds them. Never call another service's API to "fetch" data.
- Money paths: `services/ventas/src/domain/quote.ts` is the only place that computes a quote; PDFs are HTML in `src/infrastructure/pdf/*.html.ts` → Gotenberg → Garage bucket `contratos`.
- Outbound messages are queued in a `messages` row inside the consumer's transaction and sent by the dispatcher after commit; adapters honour `WHATSAPP_MODE` / `EMAIL_MODE` (`simulated` outside prod until credentials exist).
- Onboarding is `clientes` consuming `ventas.contrato.firmado`; portal users are created through the kit's `KeycloakAdminClient` (`KEYCLOAK_ADMIN_MODE=simulated` in tests).
- apps/erp: server components + server actions call services with the session token (`src/lib/api.ts`, `src/lib/actions.ts`); no business rules in the UI. Ports: clientes 3012 · notificaciones 3015 · erp 3101.
- Scheduled work goes through `JobsService` (BullMQ): `define` the handler, then `schedule`/`every`; handlers are idempotent.
- Keycloak: after any realm import run `bash infra/keycloak/seed-dev-users.sh` (client scope `vijor-account`, service-account scope mappings for `clientes-service`, user-profile attribute `accountId`, dev users); see `infra/keycloak/README.md` for the traps (built-in scopes, `fullScopeAllowed`, PUT = replace).

## Phase 3 specifics (mesa help desk, monitoreo, notificaciones, apps/erp, apps/tecnico)
- Help-desk rules live only in `services/mesa/src/domain` (`sla.ts` business-hours clock, escalations 60/90 and breaches; `classify.ts`; `ticket.ts` transitions, first response, thanks-only, acknowledgement throttle; `visit.ts`, `quota.ts`, `equipment.ts`, `phone.ts`, `contract.ts`); monitoring rules in `services/monitoreo/src/domain` (link state machine, control target, device count, backup age, RMM webhook parsing). Panamá time only through `src/domain/time.ts` (UTC-5 all year), never `Date` local-time methods. Coverage gate for both: `vitest run src/domain --coverage` ≥ 90 % lines / 85 % branches.
- One queue, one numbering: WhatsApp, manual, RMM, backup, link and preventive tickets all get `TK-YYYY-NNNN` from mesa; monitoring tickets use the id pre-allocated by monitoreo (`ticketId` in the event, inserted with `onConflictDoNothing`). Business-key idempotency everywhere (`webhook_inbox`, unique indexes, `ticket_events.dedupe_key`, `messages.dedupe_key`, `client_commands`), never the event id alone.
- Replay cutovers, never age filters: new durables replay their stream once; mesa (`mesa_settings`) and notificaciones (`settings`) skip events older than the `*_since` value written at their first boot. Read models upsert with a `last_event_at` guard; `POST /api/v1/admin/republish` on clientes rebuilds them (`clientes.cuenta.actualizada`, never a second `cuenta.creada`).
- Consumers: one class per producer module (`src/events/<producer>.consumer.ts`) that only delegates to a public application method `(tx, payload, meta: EventMeta)`; integration tests call those methods inside `db.transaction` and assert outbox rows by subject + payload. Events about a ticket carry the ticket's `correlation_id`.
- Never `await` BullMQ inside a transaction or at boot: every `jobs.schedule|cancel|every` goes through `safely()` (`src/infrastructure/jobs.ts`). In-process loops decide (mesa SLA sweep every 60 s, monitoreo link probe and maintenance); delayed jobs only add precision, so correctness never depends on Redis (`/status.jobsEnabled` only says it is configured).
- Dev simulators (`/dev/*`): `@Public()` and refused (403 `dev_only`) unless `ENV_NAME` is `dev|test`; `/dev/rmm/*` and `/dev/links/*` also refuse with `RMM_MODE=real`; `GET /dev/outbox` is admin-only behind the same gate. They call the same application method as the real path.
- Dev-user rule: with `AUTH_DISABLED=true` (dev/test only) every request is the `dev` admin user; in dev|test mesa resolves it to the default technician (`MESA_DEFAULT_TECHNICIAN_EMAIL`, dev `tecnico@vijor.test`) and honours `?technicianId=`. Technician scoping (the e-mail is the anchor of the Keycloak user) is proven with `AuthUser` fixtures in the integration tests.
- apps/tecnico (PWA, port 3103): the browser talks only to the app's own route handlers, which call mesa with the session token (no Keycloak token or service URL in the browser); shell pages are static and marked `x-vijor-shell: 1`, the hand-written `public/sw.js` caches only those and static assets — never `/api/*`, `/login*` or RSC requests; offline writes go to the IndexedDB queue with a `clientEventId` (replays are idempotent in mesa); 401 stops the replay and keeps the queue; cookies are `tecnico.*`; service worker, geolocation and camera need HTTPS outside `localhost` (ADR-0010). No new third-party dependency.
- Notifications: customer messages only when the ticket's `notify_customer` is true (an explicit staff reply always goes out); internal alerts to `NOTIF_INTERNAL_WHATSAPP` / `NOTIF_INTERNAL_EMAIL` without `accountId`; every ticket message carries a UUID `correlation.ticketId`; `WHATSAPP_MODE` / `EMAIL_MODE` stay `simulated` outside prod (the demo and the e2e suites abort otherwise).
- Integration tests share the dev databases: data prefixed `TEST `, outbox asserted by subject + payload (never "the last row"), `afterAll` marks the run's outbox rows published, and the owner **stops its running service before its integration tests** and restarts it afterwards; never against staging. ventas' Phase-2 `sales.int.test.ts` leaves its fixtures in the live ventas catalogue read models (Negocio with 2 visits), so after `pnpm test` republish the catalogue (`curl -s -X POST localhost:3010/api/v1/admin/republish`) before quoting or the e2e suites; the demo compares the two catalogues in step 0 and republishes by itself (runbook §5d).
- Content flags (golden rule): switched only through `PUT /api/v1/flags/:key` — in dev by `pnpm demo:phase3` step 14, and only when the steps that prove the promise passed in the same run; `monitoreo_antivirus`, `respaldo_nube`, `usuario_adicional_automatico` and `confidencialidad_bitacora` stay OFF until a real Tactical RMM is verified (the ERP disables their switch while monitoreo is simulated). Flags are per environment: in staging/prod `soporte_whatsapp_ilimitado`, `internet_lo_resolvemos` and `en_sitio_siguiente_dia` need `WHATSAPP_MODE=real` + `EMAIL_MODE=real` and Meta-approved templates, and `internet_lo_resolvemos` also an empty monitoreo `/status.unmonitoredInternetSites`; no copy mentions an SLA credit (Phase 4).
- Ports: monitoreo 3014 · tecnico 3103 (Keycloak client `tecnico`). Demo and e2e: `pnpm demo:phase3` (step 13 retires its simulated agents and cancels its contracts, so no automatic job touches its account afterwards), `pnpm e2e:erp`, `pnpm e2e:tecnico` (runbook §5d; `run-e2e.sh` stops unless notificaciones is simulated). `AUTH_DEBUG` stays unset on the shared server (Auth.js debug output carries the tokens). On the shared dev server run builds, tests, e2e and demos one at a time (`flock -o -w 3600 /tmp/vijor-build.lock …`; long jobs detached: `nohup setsid flock -o -w 3600 /tmp/vijor-build.lock bash /tmp/run-<label>.sh > /tmp/run-<label>.log 2>&1 &`), services with `--concurrency=2`, Next apps one at a time, `next start` (never `next dev`), never the `obs` profile while building. The `-o` is mandatory: without it every service or `next start` launched by a locked script inherits the lock and keeps it after the script ends, blocking everyone. After `chmod -R a+rX <dir>`, set every `.env` under it back to 600 (`find <dir> -name .env -not -path '*/node_modules/*' -exec chmod 600 {} +`).

## Testing
- `pnpm test` (Vitest unit + Supertest API) must be green before any commit on a phase branch; the Playwright suites (`pnpm e2e`, `pnpm e2e:erp`, `pnpm e2e:tecnico`, in the official container) before a phase is declared done.
- Business rules (SLA, prices, discounts, proration, guarantee, visits) live in `domain/` with ≥ 90 % line coverage.

## Git
- Conventional Commits (`feat(mesa): …`, `fix(facturacion): …`, `chore(infra): …`); small commits; one branch per phase `phase/<n>-<name>`; PR with the phase checklist.
- Never commit `.env`, keys, dumps or generated SDK drift; CI fails on it.

## Phase gates (brief §5/§8)
Each phase ends with tests green, `docker compose up` healthy, a README per touched module and a guided demo (`pnpm demo:phase<N>`), then **waits for the owner's "aprobado"** before the next phase starts. No deploy to any server without explicit confirmation.
