# services/mesa

Help desk of Vijor Networks (port **3013**): **one ticket queue and one numbering** (`TK-YYYY-NNNN`) for WhatsApp, manual (ERP, e-mail, phone), RMM alerts, backup failures, link incidents and preventive maintenance; the **business-hours SLA** with escalations at 60/90 minutes and recorded breaches; **on-site visits** on the next on-site business day through the technician agenda; check-in / check-out from the technician PWA (offline-safe through an idempotency ledger) and the missing check-in watch; the **included-visits quota** and the extra-visit flag; the **monthly preventive visit**; the **customer equipment** register (manual + RMM sync); the technician identity. Phase 1 shipped the agenda (pre-sale visit slots, still served unchanged); Phase 3 adds everything else (`docs/phase-3-plan.md`, the Phase-3 contract).

Layout: `src/domain` (pure rules) → `src/application` (use cases, `fn(tx, …, now = new Date())`) → `src/infrastructure` (Drizzle schema, `safely()`, raw photo body) → `src/http` (controllers, Zod DTOs, response types) → `src/events` (one consumer class per producer + `MesaJobs`). Controllers open the transaction; nothing publishes from a controller (outbox in the same transaction).

## Business rules (`src/domain`, pure, coverage ≥ 90 % lines / 85 % branches)

- **Time** (`time.ts`): Panamá is UTC-5 all year; only `time.ts` converts (`toPanama`, `fromPanama`, `panamaDay`, `addDays`), never `Date` local-time methods. Calendar of the brief (table `business_calendar`): Mon–Fri 08:00–18:00 with on-site visits (slots 08:00, 10:00, 13:00, 15:00, 2 h), Saturday 08:00–12:00 **remote only**, holidays from table `holidays` (seeded until 2027-12-25; after the last holiday every weekday counts as working — `GET /calendar` and `GET /status` report `holidaysUntil` and `holidayWarning` when fewer than 183 days remain; add years with `POST /holidays`).
- **SLA** (`sla.ts`):
  - Response clock in business minutes from `opened_at` (WhatsApp: `min(receivedAt, now)`, so consumer lag never extends the promise); it starts at the next business instant. Policy `estandar` (self-seeded in `sla_policies`): response **120 min**, escalations at **60 → coordinación** and **90 → administración**; the contract's `slaPolicy.responseMin` replaces the 120.
  - **First response** (stops the clock) = the first staff reply (`mensaje`), a staff move to `en_proceso`, a check-in or the resolution. Notes, assignment and `esperando_cliente` do not count.
  - **Pause**: `esperando_cliente` freezes the response clock; a customer message, a staff status, a check-in or the resolution resumes it, adds the paused business minutes to `paused_minutes` and moves the due (`sla_state.plan += 1`).
  - **On-site due** = close of the next on-site business day after the first `POST /tickets/:id/visits` (set once per ticket); a customer-requested later date or a no-show defers it (no `sitio` breach). A check-in after that due records the `sitio` breach.
  - Every path that stops or pauses the response clock (staff reply, status change, resolution, check-in) first records the decisions due as of that instant, so a due that passed between two sweeps is never lost (a reply 30 s late records the `respuesta` breach in the reply's transaction). The due is computable however long a ticket was paused: `addBusinessMinutes` throws only after 400 **consecutive** days without opening hours (or for a count beyond about 11 years).
  - Every decision is recorded **exactly once** (`sla_state` flags read under `FOR UPDATE` + `ticket_events.dedupe_key`). `mesa.sla.incumplido` is published only when the ticket has an account **and** a contract (active soporte, else internet); otherwise the breach stays local (`sla_state.unpublished`, classification suffix `+sin_contrato`). Preventive and dev-seeded tickets are SLA-exempt. Decisions taken by a dev evaluation are `simulated` (sticky per ticket; Phase-4 billing ignores them). No copy mentions an SLA credit (Phase 4).
- **Classification** (`classify.ts`): deterministic regex groups (incidents → `alta`; `critica` for "nadie puede trabajar / toda la oficina / no tenemos internet…"; maintenance; requests); a staff change of kind/priority is `rule "manual"`.
- **Tickets** (`ticket.ts`): 7×7 transition matrix; number from `counters(kind "TK", Panamá year)`; a thanks-only message within 72 h of a resolution is appended to the resolved ticket without a reply, any other message opens a new number; the follow-up acknowledgement (`ticket_mensaje_agregado`) goes out at most once per 4 h and only after 4 h of silence or outside business hours. A WhatsApp message from the number of an open manual ticket of the same account adopts that ticket (conversation adoption). Phones are compared as WhatsApp ids (`phone.ts`, a verbatim copy of the notificaciones `samePhone`): a number typed with 7 or 8 digits is `507` + those digits, so the landline 260-1234 is the sender 5072601234, and the loose last-8 rule only compares numbers typed with at least 8 digits. A manual ticket created with "Avisar al cliente" counts its `ticket_abierto` as the acknowledgement (`sla_state.lastAckAt`), so a reply within 4 h is not acknowledged twice.
- **Visits and quota** (`visit.ts`, `quota.ts`): status machine (`confirmada → en_sitio → hecha`, `no_show`, `cancelada`); device clock correction `clamp(at + (receivedAt − sentAt), visit.created_at, receivedAt)` stored beside the raw device and receive times; included visits per Panamá month of the visit (no rollover, pre-sale excluded, preventive counts); "committed" = non-extra soporte/preventiva visits not cancelled/no-show, computed from `visits`; a support visit booked when committed ≥ included is `billable_extra` (`mesa.visita_extra.requerida`, quoted in Phase 4). `visit_quotas.used/extra_used` are recomputed at every check-out, never incremented.
- **Equipment** (`equipment.ts`): serial/hostname normalisation; an RMM item links to an existing row by asset id → serial → hostname, new agents are inserted (`source rmm`), RMM rows missing from a snapshot become `desconocido` (never deleted). The RMM's coarse type (`servidor`/`computadora`) only fills the rows the sync inserts: a linked or updated row keeps the type a person registered or corrected.

## API (`/api/v1`; Keycloak roles, `admin` always passes)

R1 = admin, coordinador, tecnico · R2 = admin, coordinador · R3 = R1 + ventas. OpenAPI at `/api/v1/docs`; health at `/health/live` and `/health/ready`.

| Method | Path | Roles | Notes |
|---|---|---|---|
| GET | `/tickets` | R3 | the queue; filters `status` (comma list), `open`, `priority`, `channel`, `kind`, `assigneeId` (uuid or `none`), `accountId`, `externalRef`, `q` (text in the ticket number, the subject or the account's company, case-insensitive), `limit` (≤ 200); open first, then `incumplido`/`en_riesgo`, priority, oldest. Empty values are 400. |
| GET | `/tickets/:id` | R3 | detail: SLA summary, timeline, visits |
| POST | `/tickets` | R1 | manual ticket → 201 (`notifyCustomer` default false) |
| PATCH | `/tickets/:id` | R1 (`accountId` R2) | kind/priority (→ `rule "manual"`), subject, site, account |
| POST | `/tickets/:id/assign` | R2 | `{assigneeId \| null}` |
| POST | `/tickets/:id/status` | R1 | `asignado \| en_proceso \| esperando_cliente` (pause/resume); `clientEventId` optional |
| POST | `/tickets/:id/events` | R1 | `mensaje` (staff reply, sent by WhatsApp) or `nota` (internal) → 201 |
| POST | `/tickets/:id/resolve` | R1 | `{resolutionCode, note?, customerSummary?}`: `note` stays internal, only `customerSummary` reaches the customer; 409 `already_done` when already resolved |
| POST | `/tickets/:id/close` | R2 | `{note?}` (the body may be omitted): from `resuelto` only |
| POST | `/tickets/:id/visits` | R2 | on-site visit on the next on-site business day, first free slot → 201 `ScheduleVisitResult`; 409 `sin_cupo` names the next free slot and **keeps the attempt in the timeline** (the transaction commits first, the 409 is raised after it); also `slot_not_free`, `fuera_de_cobertura`, `sin_contrato_activo`, `sin_cuenta`, `ticket_closed` |
| GET | `/stats/helpdesk` · `/sla/policies` | R3 · R2 | dashboard tiles · policies |
| GET | `/visits` · `/agenda/slots` | R3 | visits (default now → +30 d; filters `technicianId`, `accountId`, `ticketId`, `status`; Phase-1 field names kept) · free pre-sale slots |
| GET | `/visits/:id` | R1 (tecnico: own visits) | one visit |
| POST | `/visits/:id/checkin` · `/checkout` · `/no-show` · `/notes` | R1 + ownership | technician commands → 200 (`clientEventId` ledger); check-out before check-in → 409 `checkin_required`; an early check-out frees the slot |
| POST | `/visits/:id/photos?clientEventId&at` | R1 + ownership | raw photo body → 201 with `photoId` |
| GET | `/visits/:id/photos/:photoId` | R1 | the image (`cache-control: private, max-age=300`) |
| POST | `/visits/:id/cancel` | R2 | `{reason?}` (the body may be omitted): support/preventive visit → `cancelada`, slot freed (pre-sale visits are cancelled from ventas: 409 `invalid_transition`) |
| GET | `/me` · `/me/visits?from&to` · `/me/tickets` | R1 | the PWA: technician of the session, visits (default today 00:00 Panamá → +7 d, no cancelled ones), open tickets assigned or linked to those visits |
| GET | `/accounts/:id/visit-quota?period` | R3 + contador | `included`, `used`, `committed`, `reserved`, `available`, `extra` (404 `account_not_synced`) |
| GET · POST | `/accounts/:id/equipment` | R3 · R1 | equipment of an account (`?status`) · manual register → 201 (`clientEventId` optional) |
| PATCH · GET | `/equipment/:id` · `/equipment` | R1 · R3 | edit or retire · global list (`accountId`, `q`, `source`, `status`, `limit`) |
| GET · PUT | `/calendar` | R3 · admin | calendar + `holidays` + `holidaysUntil` + `holidayWarning` · edit (re-plans open tickets in the same transaction) |
| POST · DELETE | `/holidays` · `/holidays/:day` | admin | add (201, 409 `holiday_exists`) / remove a holiday; both re-plan open tickets |
| GET · POST · PUT | `/technicians` · `/technicians` · `/technicians/:id` | R3 · admin · admin | technicians (`email` = Keycloak anchor, 409 `email_taken`) |
| POST | `/agenda/blocks` · `/agenda/unblock` | R2 | block every free slot starting in `[from, to)` / unblock slots; the block covers the whole single capacity from now (support visits have no pre-sale notice; past the 30-day horizon too) |
| GET | `/status` | R3 | `envName`, `jobsEnabled` (Redis configured), `storageConfigured`, `lastSweepAt`, `whatsappTicketsSince`, `holidaysUntil`, `holidayWarning`, `devTools` |
| POST | `/jobs/sweep` · `/jobs/preventive-visits` | admin | one SLA + check-in sweep now (`{at}` honoured only in dev/test, simulated) · preventive booking `{period?, accountId?}` (default: the current Panamá month) |

**Errors** are problem+json with a machine code in `errors[0].code` (CONTRACT §4.0) and a Spanish message ("tú"). Mutable-resource params are `:id` (uuid-validated).

**Ledger** (`client_commands`): every command that carries a `clientEventId` (check-in, check-out, no-show, visit notes, photos, ticket status/resolve/events, equipment create/update) is claimed first (PK `client_event_id`); a replay answers the stored status and body with header `Idempotent-Replayed: true`; the same id for another command or target is 409 `idempotency_key_reused`; a failing command rolls its claim back, so the client may retry.

**Technician identity**: a Keycloak user resolves by `keycloak_user_id`, else by e-mail (the e-mail is the anchor and stores/overwrites the sub with a `warn`). Ownership: admin/coordinador act on any visit; a technician only on its own (403 `not_your_visit`; nobody → 403 `not_technician`). In dev/test only: `?technicianId=` is honoured and the `dev` user of `AUTH_DISABLED=true` resolves to the default technician (`MESA_DEFAULT_TECHNICIAN_EMAIL`), so the PWA on the dev server lists that technician's visits; scoping is proven with `AuthUser` fixtures in the integration tests. Single capacity: the agenda books the first active technician (multi-technician scheduling is deferred).

**Photos**: `POST /visits/:id/photos?clientEventId=<uuid>&at=<iso>` takes the **raw** body with `content-type` `image/jpeg | image/png | image/webp` (≤ `MESA_PHOTO_MAX_BYTES`, 5 MiB: 413 `payload_too_large`; other types 415 `unsupported_media_type`) and stores it in the Garage bucket **`fotos`** under `visits/<visitId>/<clientEventId>.<jpg|png|webp>` after the ledger claim and before commit (deterministic key: a retry overwrites the same object) + a `visit_photos` row + an `adjunto` timeline event. Without `S3_ACCESS_KEY`/`S3_SECRET_KEY` (or with Garage down) it answers 503 `storage_unavailable` and the PWA keeps the photo pending. There is no delete path: objects of deleted test visits stay in the bucket (a few bytes each).

## Dev endpoints (`ENV_NAME` dev|test only, else 403 `dev_only`)

`@Public()` simulators that call the same application methods as the real paths:
- `POST /dev/tickets/:id/sla/evaluate {at}` — evaluate the SLA as of `at` (`simulated: true`; escalations 60/90 and the breach are recorded once).
- `POST /dev/visits/:id/checkin-watch {at?}` — the missing check-in watch as of `at` (default scheduled + grace; simulated) → `{visitId, alerted, reason}`.
- `POST /dev/visits/seed {technicianEmail?, accountId?, address, durationMin?}` → 201 `{visitId, ticketId, technicianId, scheduledAt}`: a support visit at the first free slot from now (no notice), with an SLA-exempt `TEST E2E visita` ticket; rows written directly (no `mesa.visita.confirmada`, so no customer message); only the pre-sale snapshot is published. The visit carries its quota period, so it counts toward the account's included visits of that month (each tecnico e2e run uses one).
- `GET /dev/outbox?subject=mesa.…&limit=` — `@Roles("admin")` + the same gate; returns only `mesa.*` subjects (anything else → `[]`), never credentials.

## Events

- **Consumes** (durables `mesa-on-<producer>`, one class per producer in `src/events`, each delegating to a public application method `(tx, payload, meta)`):
  - `ventas.visita.solicitada|cancelada` → pre-sale agenda saga (Phase 1, unchanged).
  - `clientes.cuenta.creada|actualizada`, `clientes.contrato.activado|por_vencer|renovado|cancelado` → read models `account_rm` / `contract_rm` (upserts guarded by `last_event_at ≤ occurredAt`; a cancelled contract is never revived; `temporaryPassword` and `keycloakUserId` are never stored).
  - `notificaciones.whatsapp.recibido` → new ticket, follow-up, adoption or thanks-only append (matched accounts only).
  - `monitoreo.alerta.critica|resuelta`, `monitoreo.respaldo.fallido`, `monitoreo.enlace.caido|recuperado` → tickets inserted with the id **pre-allocated by monitoreo** (`ticketId`, `onConflictDoNothing`): auto-resolve (`alerta_resuelta`, `recuperado`), backup failures append to the open ticket, reopen the episode's resolved ticket (the `ticketId` one, or its newest replacement once staff closed that one: monitoreo keeps the first `ticketId` for the whole episode) and open a new one (fresh id, same `backup:<agentId>` ref) only when that ticket is `cerrado`, link flaps reopen the resolved ticket; a flap after staff closed it opens a new ticket (fresh id, same `link:<incidentId>` ref; no new customer notice or carrier claim), and the recovery resolves the incident's open ticket found by that ref.
  - `monitoreo.inventario.actualizado` → equipment sync.
- **Publishes**: `mesa.ticket.creado|actualizado|resuelto|cerrado`, `mesa.sla.escalado|incumplido`, `mesa.visita.confirmada|rechazada|checkin|checkout|sin_checkin`, `mesa.visita_extra.requerida`, `mesa.equipo.inventariado`, `mesa.agenda.cupos` (pre-sale snapshot after every agenda change and every 15 min). Every event about a ticket carries the ticket's `correlation_id`; events caused by an event carry its correlation and causation. `mesa.visita.rechazada` is emitted only for a ventas visit request (it needs `visitRequestId`).

**Replay cutovers** (never age filters): the first Phase-3 boot writes `mesa_settings.whatsapp_tickets_since` and `monitoreo_events_since` (once, `onConflictDoNothing`). WhatsApp messages with `receivedAt` before the first and monitoring events whose envelope `occurredAt` is before the second are skipped, so the first replay of the new durables (≤ 30 days of stream) never opens old tickets; a late but post-cutover message is always processed. The read models replay normally (idempotent upserts). Dev value: both `2026-11-07T08:44:06Z`.

**Rebuilding the read models / republish**: `POST /api/v1/admin/republish` on clientes re-emits `clientes.cuenta.actualizada` (account + every contract snapshot) for every account — use it when the 30-day stream retention lost older accounts or after a rebuild (runbook §5d). Full rebuild of mesa's read models: stop mesa, delete the `account_rm` / `contract_rm` rows, `nats consumer rm VIJOR_CLIENTES mesa-on-clientes`, start mesa (the durable is recreated and replays), then republish.

## Jobs (CONTRACT §7)

- **In-process, always on** (started in `onApplicationBootstrap`, `unref`'d, never started with `ENV_NAME=test`): the **60-s sweep** (≤ 50 tickets with `next_sla_check_at ≤ now` and ≤ 50 soporte/preventiva visits past their check-in grace, one short transaction per row under `FOR UPDATE`; a failing ticket is postponed 5 min; `lastSweepAt` in `/status`) and the **hourly maintenance** (preventive catch-up on Panamá days 1–7 of the month, scheduler re-registration). At boot: one sweep, the re-scheduling of the delayed jobs of open tickets and future visits (deterministic ids → no duplicates), then the hourly work. Correctness never depends on Redis.
- **BullMQ** (`REDIS_URL`, Redis DB **4**) only adds precision: `sla-check {ticketId}` at each SLA instant (ids `sla-<ticketId>-<60|90|120>-p<plan>` and `sla-<ticketId>-sitio-p<plan>`; the plan suffix gives fresh ids after a re-plan), `checkin-watch {visitId}` at start + `MESA_CHECKIN_GRACE_MIN` (`checkin-watch-<visitId>`), and the cron **`preventive-visits-monthly`** `30 11 1 * *` (06:30 Panamá, day 1). Every `schedule`/`cancel`/`every` goes through `safely()` (`src/infrastructure/jobs.ts`: fire-and-forget with a 2-s timeout, never awaited inside a transaction or at boot). Handlers open their own transaction and re-read state, so a job that runs twice, late or never changes nothing.
- **Preventive visits**: one SLA-exempt `mantenimiento` ticket per account and period (`external_ref preventiva:<accountId>:<YYYY-MM>`, lock 7303) with a `preventiva` visit inside the period when a site has on-site coverage (remote-only ticket otherwise); eligible = account `activo` with a soporte contract with included visits that is active at the first instant of the period **and started on or before it** (an account onboarded during the month waits for the next one). Never books an extra visit; a second run books nothing. Automatic runs (cron, catch-up) skip accounts whose company starts with `TEST ` (fixtures replayed from other services' tests); `POST /jobs/preventive-visits {accountId}` always runs for that account.

## Configuration (`.env`, see `.env.example`)

| Variable | Default / dev value | Purpose |
|---|---|---|
| `SERVICE_NAME`, `ENV_NAME`, `TENANT_ID`, `PORT` | `mesa`, `dev`, `vijor`, `3013` | kit base (`ENV_NAME` dev\|test enables the dev endpoints) |
| `DATABASE_URL` | `postgresql://mesa:…@localhost:5432/vijor_mesa` | own database; migrations applied at boot |
| `NATS_URL` | `nats://localhost:4222` | events |
| `REDIS_URL` | `redis://:<REDIS_PASSWORD>@localhost:6379/4` | BullMQ delayed jobs and cron (optional: without it `jobsEnabled` is false and the sweep still decides) |
| `KEYCLOAK_ISSUER`, `KEYCLOAK_JWKS_URL` | realm `vijor` | required unless `AUTH_DISABLED=true` |
| `AUTH_DISABLED` | `false` | dev/test only: every request is the admin `dev` user |
| `LOG_LEVEL`, `OTEL_EXPORTER_OTLP_ENDPOINT` | `info`, empty | logs, traces |
| `MESA_DEFAULT_TECHNICIAN` | `Técnico Vijor` | name of the self-seeded technician |
| `MESA_DEFAULT_TECHNICIAN_EMAIL` | dev `tecnico@vijor.test` | e-mail given to the first technician (Keycloak anchor; the dev user resolves to it) |
| `MESA_CHECKIN_GRACE_MIN` | `15` | missing check-in alert this many minutes after the start |
| `MESA_PHOTO_MAX_BYTES` | `5242880` | photo size limit |
| `S3_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` | `http://localhost:3900`, `garage`, empty, empty | Garage (bucket `fotos`); empty keys → photos 503 `storage_unavailable` |

Dev server: `services/mesa/.env` is built inside the remote shell from the root `.env` (`REDIS_URL` with `REDIS_PASSWORD`, DB 4) and the `S3_*` lines of `services/ventas/.env`, mode 600; values are never printed.

## Data

- Migrations `drizzle/0000`–`0002` (generated with `db:generate`, never hand-edited; `0002_melodic_talkback` is applied in dev, so any further change is a new `0003`). Schema changes are additive only; enums are inline (`test/enums.test.ts` checks them against the domain constants and `@vijor/events`).
- **Partial-index note** (CONTRACT §5): the generated SQL was checked and keeps the predicates of the three partial unique indexes: `tickets_open_ref_uq (external_ref) WHERE external_ref is not null and status not in ('resuelto', 'cerrado')`, `equipment_asset_uq (account_id, asset_id) WHERE asset_id is not null`, `equipment_serial_uq (account_id, serial_norm) WHERE serial_norm is not null`. They are the backstop; the primary guards are the advisory locks (two-key form, never overlapping the kit's migration lock): **7301** ticket refs (`pg_advisory_xact_lock(7301, hashtext(ref))`, needed because before the first ticket there is no row to lock), **7302** equipment per account (always taken before an equipment row lock, by the RMM sync and by `PATCH /equipment/:id`), **7303** preventive key. Row-lock order: visit → ticket → quota (check-in, check-out, no-show, notes) and ticket → quota (scheduling), so concurrent commands on one ticket and month never deadlock. If a future drizzle-kit version ever emits one of these indexes without its `WHERE`, remove that index (never keep it without its predicate) before anything applies the migration, regenerate, and record it here.
- `ensureDefaults()` (every boot, idempotent) seeds the calendar, the Panamá holidays, the default technician (+ e-mail), the `estandar` policy and the cutovers, and back-fills `visits.technician_id` / `visits.period` by SQL. Each entry of `holidays-pa.ts` is seeded **once**: `mesa_settings.holidays_seeded_until` keeps the last seeded day, so a holiday deleted with `DELETE /holidays/:day` stays deleted after a reboot, and entries a later release appends are still seeded (`db:seed` follows the same rule).
- Cleanup order for test data: visits before tickets (`visits.ticket_id` has no cascade); `ticket_events` and `visit_photos` cascade.

## Tests

- Unit (`src/**/*.test.ts`, no database): the domain tables of CONTRACT §6.1–§6.6 (SLA S1–S25, agenda C1–C4, the 32 classification phrases, transition matrices, clock correction, quota, RMM matching, `samePhone`, active contract). Coverage gate: `vitest run src/domain --coverage` (provider `@vitest/coverage-v8` pinned to the installed vitest).
- Integration (`test/*.int.test.ts`, dev stack, `listen: false`, `ENV_NAME=test`, `AUTH_DISABLED=true`, `REDIS_URL` deleted; files run one at a time): `tickets` T1–T7, `sla` S1–S6, `visits` V1–V13 (V11: two bookings racing for one slot, the 23505 retry; V12: a check-out or no-show against a booking of the same ticket, the lock order; V13: a body-less cancel), `readmodel` R1–R3, `monitoring` M1–M4, `equipment` E1–E4 (E3: types on link; E4: a PATCH against a snapshot, the lock order), `agenda` (Phase 1/2/3: blocks over the support capacity, holidays seeded once), `enums`. Data is prefixed `TEST ` (seeded accounts `TEST Mesa …`), outbox rows are asserted by subject + payload, `beforeAll` removes leftovers by prefix and `afterAll` removes the run's rows and marks its outbox rows published. **Stop the running mesa first** (`killport 3013`) and restart it afterwards: the suites share the dev database and its outbox. The V9 upload case (201) runs only when the runner exports `S3_ACCESS_KEY`/`S3_SECRET_KEY` (e.g. the `S3_*` lines of `services/mesa/.env`); without them V9 checks 413/415/503.

## Run

```
cp .env.example .env                                   # then fill REDIS_URL and S3_* (dev server: see Configuration)
pnpm --filter @vijor/mesa db:generate                  # after a schema change only (never edit SQL)
pnpm --filter @vijor/mesa db:seed                      # optional: the service self-seeds on boot
pnpm --filter @vijor/mesa dev                          # http://localhost:3013/api/v1/docs
pnpm --filter @vijor/mesa test                         # unit + integration (stop the running mesa first)
pnpm --filter @vijor/mesa exec vitest run src/domain --coverage
```

On the shared dev server every build, test run and restart goes through `flock -o -w 3600 /tmp/vijor-build.lock …` (runbook).
