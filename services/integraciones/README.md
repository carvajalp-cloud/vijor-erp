# services/integraciones

Phase 8 (ADR-0016 "ERP puro"): the **only** module that talks to Vijor NetOps (and, later, to other external tools).
Signed webhook in, customer snapshots out, the controls NetOps reports for the content-flag locks, and a dev
simulator. NetOps payloads never leave this service: it re-publishes normalized ERP events (`integraciones.*`).
Port **3014** (freed by the retired monitoreo), DB `vijor_integraciones`, stream `VIJOR_INTEGRACIONES`, DLQ
`dlq.integraciones`. Authoritative design: Phase-8 `CONTRACT.md` §2–§7, §11, §16.

## Layout
`src/domain` pure rules (≥ 90 % lines / 85 % branches: `signature`, `webhook`, `tickets`, `customer`, `account`,
`backoff`, `controls`, `usage`) → `src/application` use cases (`WebhookService`, `TicketsBridge`, `UsageService`,
`AccessService`, `ControlsService`, `CustomerSyncService`, `StatusService`) → `src/infrastructure` (Drizzle schema, env
guards, `NetopsClient` + `RealNetopsClient` + `SimulatedNetopsClient`) → `src/http` controllers + Zod DTOs →
`src/events` (clientes consumer, in-process loops + gauges).

## Environment (`.env.example`, boot guards `integracionesEnvProblem`)
| Variable | Default | Notes |
|---|---|---|
| `NETOPS_MODE` | `simulated` | `real` needs `NETOPS_API_URL` + `NETOPS_API_TOKEN`; prod/staging with `simulated` boots with a warning and every NetOps lock stays closed |
| `NETOPS_API_URL` | — | base URL of the NetOps integration API (config) |
| `NETOPS_API_TOKEN` | — | Bearer token (secret S12, never logged) |
| `NETOPS_WEBHOOK_SECRET` | `change-me-netops-webhook-secret-dev-only` | min 32; `change-me…` refused with `real`, staging or prod (secret S12) |
| `NETOPS_WEBHOOK_TOLERANCE_SEC` | 300 | accepted skew of the signature's `t` |
| `NETOPS_PUSH_INTERVAL_SEC` | 30 (min 10) | push loop |
| `NETOPS_CONTROLS_POLL_MIN` | 15 | controls poll, real mode only |
| `NETOPS_CONTROLS_STALE_HOURS` | 24 | an older report closes the locks |
| `NETOPS_DELIVERY_RETRY_HOURS` | 24 | a `pendiente` delivery is dropped (`descartado`) after it |
| `NETOPS_HTTP_TIMEOUT_MS` | 10000 | outbound calls |
| `NETOPS_RECOMPUTE_INTERVAL_MIN` | 60 (min 5) | recompute loop (time-driven snapshot changes) |

## API (`/api/v1`; Swagger `/api/v1/docs`; kit `/health/live`, `/health/ready`, `/metrics`)
| Method · path | Auth | Purpose |
|---|---|---|
| `POST /webhooks/netops` | public + HMAC | NetOps webhook (below) |
| `GET /status` | staff | mode, `apiConfigured`, `webhookSecretStrong`, last webhook, deliveries (pendiente, rechazado/procesado 24 h), customers (total, pendiente, error), controls freshness, `devTools` — never a secret |
| `GET /controls` | staff | `ControlsView`: `{mode, envName, source, reportedAt, stale, controls[{key,label,active,real,since}], unmonitoredInternetSites, sources}` — what apps/erp `netopsLock`/`reportLock` read |
| `GET /deliveries?status=&event=&limit≤200` | admin, coordinador | newest first, no payload |
| `POST /deliveries/:id/retry` | admin | re-applies a `pendiente`/`descartado`/`rechazado` delivery now (409 otherwise) |
| `GET /customers?status=&limit≤500` | admin, coordinador | `customer_sync` rows |
| `POST /customers/:accountId/push` | admin | due now and really re-sent (404 unknown account) |
| `POST /admin/resync` | admin | every account rebuilt and re-sent (after a NetOps reset) |
| `GET /accounts/:accountId/netops` | staff, `@CustomerData("monitoreo")` | sync state, last usage, last 12 technical reports, open NetOps tickets; records `integraciones.consulta.registrada` |
| `/dev/netops/*`, `GET /dev/outbox` | public / admin | dev simulator, 403 `dev_only` unless `ENV_NAME` dev\|test **and** `NETOPS_MODE=simulated` |

### Webhook `POST /api/v1/webhooks/netops`
Headers `X-NetOps-Event`, `X-NetOps-Delivery` (≤ 120, same on every retry), `X-NetOps-Signature: t=<unix>,v1=<hex>`
with `v1 = HMAC-SHA256(NETOPS_WEBHOOK_SECRET, "<t>.<raw body>")` (several `v1=` accepted, timing-safe, 300 s).
Body `{ "type", "version": 1, "occurredAt", "data" }`. One transaction: claim the delivery id → parse → apply →
outbox → commit.

| Answer | When |
|---|---|
| `401 {error:"firma_invalida", reason}` | `falta`, `formato`, `vencida`, `futura`, `no_coincide`; nothing stored |
| `422 {error:"payload_invalido", issues}` | invalid `data`, `type` ≠ header, bad JSON, period out of range; stored `rechazado` |
| `200 {status:"ignorado"}` | unknown type or `version ≠ 1` |
| `200 {status:"procesado", outcome}` | applied |
| `200 {status:"pendiente"}` | unknown account/ticket yet: the deliveries loop retries (1 min × 10, then 10 min) for 24 h, then `descartado` |
| `200 {status:"descartado", reason}` | `cuenta_no_activa`, `sede_ajena` |
| `200 {status:"duplicado", stored}` / `422 {…, duplicado:true}` | delivery id seen before: the stored outcome is replayed; a concurrent twin waits on the unique index and answers as a duplicate |
| `413` | body above the kit's JSON limit; nothing stored |
| `503` | DB unavailable (NetOps retries) |

| NetOps type | ERP effect |
|---|---|
| `ticket.requested` | `netops_tickets` (once per NetOps id, mesa id pre-allocated, uuid v7) → `integraciones.ticket.solicitado` (mesa: channel `monitor`, `external_ref netops:<id>`) |
| `ticket.updated` | `integraciones.ticket.actualizado {action: nota \| resuelto}` |
| `incident.resolved` | `… {action:"resuelto", resolution}` once; again → a note "NetOps volvió a reportar la resolución." |
| `usage.monthly` | `usage_reports`; `integraciones.uso.mensual` only when a value changed (`revision` + 1) |
| `access.recorded` | `access_records` (id `netops:<id>`, else `netops-delivery:<delivery>`) → `integraciones.acceso.registrado` once |
| `carrier.claim.updated` | `carrier_claims`; with a known `ticketId` → `ticket.actualizado {action:"reclamo_operador"}`. **Never anything else** (no credit note, no invoice: the credit is the carrier's to the customer) |
| `monitoring.status` | `netops_status` replaced (`source` webhook; simulator → `simulador`, `real` always false) |
| `report.published` | `technical_reports` → `integraciones.informe_tecnico.publicado` when the URL changed |

### Dev simulator (`ENV_NAME` dev|test and `NETOPS_MODE=simulated`)
Every route builds the NetOps body, **signs it with `NETOPS_WEBHOOK_SECRET` and calls the same
`WebhookService.ingest`** as the controller; it answers the ingest status code and body plus `deliveryId`. Every body
accepts an optional `deliveryId` (repeat one to prove idempotency).
`POST /dev/netops/webhook {type, data, deliveryId?, version?, ageSec?}` (raw passthrough; `ageSec: 400` proves the
tolerance) · `POST /dev/netops/bad-signature {type, data}` (401) · `POST /dev/netops/tickets {accountId, siteId?, kind,
severity, title, detail?, startedAt?, externalId?}` → `+ {externalId, ticketId}` · `POST /dev/netops/tickets/:externalId/update
{note, status?}` · `POST /dev/netops/tickets/:externalId/resolve {durationMin?, cause?}` · `POST /dev/netops/usage {accountId,
period, devicesCounted, usersCounted?, servers?, detailUrl?}` (`usersCounted` defaults to `devicesCounted`, `servers` to 0) ·
`POST /dev/netops/access {accountId, technician, technicianName?, device, action, id?, at?}` · `POST /dev/netops/claims
{accountId, siteId, claimNumber, creditRequested, ticketExternalId?}` · `POST /dev/netops/controls {controls:[{key, active,
real?}], unmonitoredSiteIds?}` · `POST /dev/netops/reports {accountId, period, url?}` (default
`https://netops.example.test/r/<accountId>/<period>`) · `GET /dev/netops/customers` and `/dev/netops/customers/:accountId`
(what the simulated client received: newest body, `puts`, `hash`) · `GET /dev/outbox` (admin).

## Outbound: customer snapshot `PUT {NETOPS_API_URL}/api/v1/integrations/customers/{accountId}`
Bearer token, `Idempotency-Key` = sha256 of the canonical snapshot (without `updatedAt`), timeout
`NETOPS_HTTP_TIMEOUT_MS`. Body (built only by `domain/customer.ts customerSnapshot`): `externalId`, `name`, `taxId`
(`<ruc> DV <dv>`), `status` (`activo | suspendido | cancelado`; an `activo` account whose contracts all ended →
`cancelado`), `services {support, conecta}`, `sites [{externalId, name, address, conecta}]`, `noticeContacts`,
`updatedAt`. "In force" is clientes' `inForceAt`, ported verbatim. `noticeContacts` (Ley 81 de 2019): the account
WhatsApp first, then contacts with a non-empty role and a phone or e-mail, max 10, only `name, role, phone, email`.
2xx → `enviado`; 408/425/429/5xx/timeout/network → retry 1, 2, 5, 10, 30, then 60 min; other 4xx → `error` (retried
hourly). Simulated: dev/test store the body in `sim_netops_customers`; staging/prod only log `{accountId, hash}`.

Controls poll (real mode only): `GET {NETOPS_API_URL}/api/v1/integrations/controls` every
`NETOPS_CONTROLS_POLL_MIN`, same body as `monitoring.status.data`; a failing poll changes nothing.

## Events
Publishes (`packages/events/src/integraciones.ts`): `integraciones.ticket.solicitado`, `.ticket.actualizado`,
`.uso.mensual`, `.acceso.registrado`, `.informe_tecnico.publicado`, `.consulta.registrada` (all v1).
Consumers: mesa (`mesa-on-integraciones`), clientes (`clientes-on-integraciones`), reportes (`reportes-on-integraciones`).
Consumes (durable `integraciones-on-clientes`, replays up to 30 days of `VIJOR_CLIENTES`): `clientes.cuenta.creada`,
`.cuenta.actualizada`, `.contrato.activado`, `.contrato.cancelado`, `.contrato.renovado` (new term end, renewal
publishes no `cuenta.actualizada`), `.contrato.por_vencer` (no-op upsert). Contacts are copied field by field (never
`temporaryPassword`, `keycloakUserIds`, `portalAccess`). A contract event for an account not known yet is skipped:
after the first boot run clientes `POST /api/v1/admin/republish`.

## Loops (in-process, no BullMQ/Redis; not started with `ENV_NAME=test`)
push (`NETOPS_PUSH_INTERVAL_SEC` + a kick after a consumer change; 20 rows, `FOR UPDATE SKIP LOCKED`, 2-min lease,
the HTTP call outside any transaction) · deliveries (60 s; `pendiente` re-applied with the same code; 90-day
retention) · controls (real only) · recompute (`NETOPS_RECOMPUTE_INTERVAL_MIN`: snapshots whose `recompute_at` — the
earliest future effective end of a contract cancelled outside the guarantee — arrived are rebuilt).

## Metrics (`GET /metrics`)
`vijor_integraciones_webhooks_total{event,status}`, `vijor_integraciones_signature_failures_total{reason}`,
`vijor_integraciones_deliveries_pending`, `vijor_integraciones_customers_unsynced`,
`vijor_integraciones_controls_age_seconds`, `vijor_integraciones_last_sweep_timestamp_seconds{loop}`.

## Addendum for Vijor NetOps (CONTRACT §3.5; the owner forwards it)
The ERP fixes, beyond the NetOps spec §2: the signed string and header format, the body envelope, the duplicate
answer (stored outcome replayed), `ticket.updated` **requires `at` and `note`** and has an optional `status`, the split
between `ticket.updated` (notes, optional `status:"resolved"`) and `incident.resolved` (`durationMin`, `cause`,
`rfoUrl`), `access.recorded.id` (recommended), `carrier.claim.updated.ticketId`, the `report.published` event, the
kind vocabulary (`link_down|link.down|enlace_caido`, `device_alert|alert`, `backup_failed`, `config_backup_failed`,
`security_alert|security`, else `other`), the `noticeContacts` field (contacts with a role only), and:
- **Billing count rule:** `usage.monthly.devicesCounted` = managed **end-user devices**, servers excluded unless NetOps
  flags them billable; the ERP bills extra users on it (clientes `counted = devicesCounted`, signed contract "según el
  conteo de equipos del sistema de monitoreo"). `usersCounted` and `servers` are informative.
- **Carrier data:** carrier, circuit, account reference and speed per site are **not sent** by the customer PUT;
  NetOps loads them once from `monitoreo-handover-*.csv` (retire script) and owns them from then on.
- **Control keys** (English, stable): `endpoint.antivirus`, `backup.cloud`, `backup.restore_test`, `link.monitoring`,
  `link.carrier_claims`, `customer.notices`, `audit.remote_access`, `usage.monthly_count`, `report.technical_monthly`.

## Real-mode checklist (executed when NetOps exists; placeholders)
- [ ] `NETOPS_API_URL`, `NETOPS_API_TOKEN`, `NETOPS_WEBHOOK_SECRET` (≥ 32, shared with NetOps) set; `NETOPS_MODE=real`; boot shows no guard error.
- [ ] Edge route `https://api.<apex>/integraciones/v1/webhooks/netops` reachable from NetOps (POST only).
- [ ] NetOps sends a signed `monitoring.status`: `GET /controls` shows `source webhook`, `stale false`, controls `real: true`.
- [ ] `POST /admin/resync`: `GET /customers` all `enviado`; NetOps shows every customer with its sites and notice contacts.
- [ ] A test `ticket.requested` creates a mesa ticket (channel monitor); `incident.resolved` resolves it.
- [ ] `usage.monthly` for one account → clientes user count `source netops` (counted = devices).
- [ ] Owner decides which flags to switch on (each lock reads `/controls`; never before the control is `real`).

## Run
```
cp .env.example .env            # dev: DATABASE_URL on 127.0.0.1:5433, ENV_NAME=dev, AUTH_DISABLED=true; chmod 600 .env
pnpm --filter @vijor/integraciones build && node services/integraciones/dist/main.js
pnpm --filter @vijor/integraciones exec vitest run src/domain --coverage   # gate ≥ 90/85
pnpm --filter @vijor/integraciones exec vitest run src --exclude '**/*.int.test.ts'   # unit, no Docker
set -a; . services/integraciones/.env; set +a; pnpm --filter @vijor/integraciones test   # + int tests (dev DB, service stopped)
```
`db:generate` is offline (`drizzle-kit generate`); the single migration in `drizzle/` was generated once with the
final schema and is never regenerated after being applied.
