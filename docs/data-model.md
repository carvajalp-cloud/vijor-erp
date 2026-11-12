# Data model per module

The diagrams are the Phase-0 proposal; the "Phase N refinements" paragraphs under a module record what was actually built (the authority is each service's `src/infrastructure/db/schema.ts` and its generated migrations in `services/<svc>/drizzle/`).

Phase 8 (ERP puro, 2026-11-10; ADR-0016): the **monitoring service and its database `vijor_monitoreo` are retired** (dropped by `infra/deploy/retire-monitoreo.sh` after a dump and the carrier/agent hand-over CSVs; its section below is kept as history); **new module `integraciones`** (database `vijor_integraciones`, migration `0000_*`); **mesa** gets one migration (RMM equipment rows → `retirado`, `equipment_serial_uq` ignores `retirado`, `asset_id`/`last_seen_at`/`equipment_asset_uq` dropped); **reportes** gets one migration (the four RMM read models dropped, `technical_report_rm` added); clientes, notificaciones and catalogo change data only (TS enum `netops`, retired template rows, flag `module`), no migration. Migrations were generated offline (`drizzle-kit generate` needs no database).

Phase 7 (production preparation, 2026-11-08; ADR-0015): **no schema change and no migration in any service**; notificaciones' two operation-alert templates are seed rows, and `tools/ops` has no database (backups are `pg_dump -Fc` per database, restored into temporary `drill_*` databases by the drill).

One Postgres 16 instance, **one database and one role per module** (`vijor_catalogo` / role `catalogo`, …); a role can only connect to its own database. No module ever reads another module's tables — what it needs from others arrives as events and is stored locally as a *read model* (marked `RM` below).

Columns every business table has (omitted from the diagrams): `tenant_id text not null default 'vijor'`, `created_at`, `updated_at` (timestamptz), and on mutable records `created_by`, `updated_by` (Keycloak subject or `system`). Every database also has:

- `outbox` — `id, type, version, occurred_at, correlation_id, causation_id, payload jsonb, published_at` (ADR-0004)
- `inbox` — `event_id PK, type, received_at, processed_at` (idempotent consumption)
- `webhook_inbox` — `source, external_id, received_at, processed_at, payload` (idempotent webhooks)
- `audit_log` — `actor, action, entity, entity_id, before jsonb, after jsonb, at, ip`

Money: `numeric(12,2)` + `currency` (`USD`). Prices and tax are **snapshotted** into quotes, contracts and invoices; a later price change never rewrites history.

---

## catalogo

```mermaid
erDiagram
  PLAN ||--o{ PLAN_PRICE : "price history"
  PLAN { uuid id PK  text code UK  text type "soporte|internet"  text name  int max_users  int visits_included  bool recommended  bool active  numeric itbms_rate }
  PLAN_PRICE { uuid id PK  uuid plan_id FK  numeric price  text currency  timestamptz effective_from  timestamptz effective_to }
  ADDON { uuid id PK  text code UK "usuario_adicional"  text name  numeric price }
  PROMOTION { uuid id PK  text code UK "instalacion_gratis"  text kind  int cap  int used  timestamptz starts_at  timestamptz ends_at  bool active  numeric fallback_price "200" }
  DISCOUNT_RULE { uuid id PK  text code UK "combo_internet|sla_credit"  text kind  numeric percent  jsonb conditions  numeric cap_percent  bool active }
  CONTENT_FLAG { uuid id PK  text key UK  text module  bool implemented  text note }
```

Notes: `PROMOTION.used` only moves through `ventas.promocion.consumida`; when `used >= cap` the service publishes `catalogo.promocion.agotada`. `CONTENT_FLAG` keys are the promise rows of the brief (`visita_gratis_2h`, `respuesta_remota_2h`, …).

`PLAN.visits_included` is catalogue data: Básico 1, Negocio 1, Empresa 2 on-site visits per month (owner amendment 2026-11-07, `src/seed.ts` and the live catalogue). It travels in `catalogo.plan.actualizado` to ventas, is snapshotted into each signed contract (`clientes` `CONTRACT.visits_included`, `ventas.contrato.firmado.visitsIncluded`) and from there into mesa's `CONTRACT_RM`, so a change never rewrites a signed contract; no code depends on the number.

Amendment A1 (migration `0002_*`, ADR-0011): `PLAN.description` (text, nullable; Conecta's "gestión de enlace por sede" description, shown in the ERP and returned by `GET /plans`); `ADDON.billing` (`mensual|unico`, default `mensual`: `usuario_adicional` is monthly, `visita_adicional` one-time); new `ADDON_PRICE { uuid id PK  uuid addon_id FK  numeric price  text currency  timestamptz effective_from  timestamptz effective_to }` — the add-on price history, versioned exactly like `PLAN_PRICE` (the seed back-fills the first version, so `usuario_adicional` reads 15.00 → 20.00); `PUT /addons/:code` opens a new version only when the price changes and refuses `effectiveFrom`. Prices v2 are new versions (Negocio 375.00, Empresa 550.00, extra user 20.00, extra visit 40.00); old versions are closed, never edited. Six new `CONTENT_FLAG` rows, all off: `precio_congelado_12m`, `salida_por_sla`, `respaldo_probado_mensual`, `aviso_incidentes_seguridad`, `visita_adicional_cotizada`, `mfa_cuentas`.

## ventas

```mermaid
erDiagram
  LEAD ||--o{ LEAD_EVENT : timeline
  LEAD ||--o{ VISIT_REQUEST : requests
  LEAD ||--o{ QUOTE : quotes
  QUOTE ||--o{ QUOTE_LINE : lines
  QUOTE ||--o| CONTRACT : "becomes"
  CONTRACT ||--o{ SIGNATURE_EVENT : signatures
  LEAD { uuid id PK  text source  text channel  text stage "nuevo|visita|cotizado|contrato|ganado|perdido"  text company  text contact_name  text phone  text email  text need  jsonb attribution  bool consent  uuid owner_id  text lost_reason }
  LEAD_EVENT { uuid id PK  uuid lead_id FK  text kind  jsonb data  timestamptz at }
  VISIT_REQUEST { uuid id PK  uuid lead_id FK  timestamptz wanted_at  text address  text status "solicitada|confirmada|rechazada|cancelada"  uuid visit_id "from mesa"  timestamptz confirmed_at }
  QUOTE { uuid id PK  uuid lead_id FK  text number UK  text status  numeric subtotal  numeric itbms  numeric total  timestamptz valid_until  text pdf_key }
  QUOTE_LINE { uuid id PK  uuid quote_id FK  text code  text description  int qty  numeric unit_price "snapshot"  numeric line_total }
  CONTRACT { uuid id PK  uuid quote_id FK  text number UK  text status "borrador|enviado|firmado|anulado"  int term_months  timestamptz start_at  text plan_code "snapshot"  int users  text promo_code  jsonb internet "plan + sites"  text pdf_key  text nda_key  jsonb account_draft "company, ruc, contacts, sites" }
  SIGNATURE_EVENT { uuid id PK  uuid contract_id FK  text method "otp_whatsapp|otp_email"  text signer_name  text signer_phone  text ip  timestamptz at  text evidence_key }
  PLAN_RM { text code PK  text name  numeric price  int max_users  bool active }
  PROMO_RM { text code PK  bool available  int remaining }
```

Notes: `PLAN_RM`/`PROMO_RM` are read models from `catalogo.*`. The visit saga: `VISIT_REQUEST.status` moves on `mesa.visita.confirmada|rechazada`. On signature the service publishes `ventas.contrato.firmado` with everything `clientes` needs (`account_draft`).

Phase 1 additions: `LEAD.details` (jsonb: users, zone, planCode, productSlug, ip, userAgent), `VISIT_REQUEST.token` (capability token for the public status/cancel endpoints), `VISIT_REQUEST.technician_name`, `reject_reason`, `next_available_at`, and `SLOT_RM { uuid id PK  timestamptz start_at UK  int duration_min  uuid technician_id  timestamptz snapshot_at }` — the free pre-sale slots as last published by `mesa.agenda.cupos`, served to the public booking calendar.

Phase 2 additions: read models `PLAN_RM` (full: type, name, price, max_users, visits_included, recommended, active, itbms_rate), `ADDON_RM`, `PROMO_RM`, `DISCOUNT_RM` (fed by `catalogo.*`); `COUNTERS { text kind PK  int year PK  int value }` for COT/CON numbering; `QUOTE` gains `request` (jsonb input), `lines` (jsonb snapshot), `discount`, `monthly_total`, `promo_applied`, `token`, `sent_at`, `accepted_at`, `accepted_from`; `CONTRACT` gains `lead_id`, `plan_name`, `visits_included`, `monthly_total`, `quote_lines` (snapshot), `signed_pdf_key`, `token`, `sent_at`, `signed_at` (`account_draft` carries company, ruc, dv, legalRepresentative, billingEmail, whatsapp, contacts[], sites[]); `SIGNATURE_EVENT` stores `signer_contact`, `user_agent`, `pdf_sha256`, `evidence`; new `OTP_CODE { uuid id PK  uuid contract_id FK  text channel  text to  text code_hash  timestamptz expires_at  int attempts  timestamptz consumed_at }`. `LEAD.owner_id` is the Keycloak subject (text) and `LEAD.account_id` links the won lead to its customer.

Amendment A1 (migration `0002_*`): `ADDON_RM.billing` (`mensual|unico`, default `mensual`; the extra-visit path refuses an add-on that is not `unico`). `QUOTE` gains `kind` (`plan|visita_extra`, default `plan`), `visit_id` (the mesa visit of an extra-visit quote; partial unique index `quotes_visit_uq … WHERE visit_id is not null`, the business idempotency key), `price_terms` (jsonb `PriceTerms`: pricedAt, currency, itbmsRate, supportPlan, internetPlan, extraUserPrice, extraVisitPrice, installationValue, installationWaived, comboPercent, slaCreditPercent, slaCreditCapPercent — null = created before A1, not acceptable any more), `rejected_at`, `rejected_from`, `voided_at`, `void_reason`; statuses `borrador|enviada|aceptada|vencida|rechazada|anulada`. `CONTRACT` gains `template_version` (`2026-11-A1`; null before A1), `price_terms` (copied from the quote: the contract keeps the prices it was signed with), `pdf_sha256` (the presented PDF, computed at issue and re-checked before signing), `allow_email_otp`, `email_otp_allowed_by`, `email_otp_allowed_at`, `email_otp_reason`. `SIGNATURE_EVENT` gains `signer_id_type` (`cedula|pasaporte|ruc`), `signer_id_number` (normalized), `signer_role`, `authority_declared`, `remote_access_authorized`, `verified_phone` (E.164; null for an e-mail code), `otp_code` (the consumed code), `signed_pdf_sha256` (the final file = presented bytes + evidence page), `declarations` (jsonb, the three texts signed); `pdf_sha256` now always means the **presented** document, `ip` and `user_agent` are the client's (trust proxy). Rows signed before A1 keep the new columns null/false.

## clientes

```mermaid
erDiagram
  ACCOUNT ||--o{ CONTACT : contacts
  ACCOUNT ||--o{ SITE : sites
  ACCOUNT ||--o{ CONTRACT : contracts
  CONTRACT ||--o{ CONTRACT_USER_COUNT : "monthly count"
  ACCOUNT { uuid id PK  text company  text ruc  text dv  text status "activo|suspendido|cancelado"  text billing_email  text whatsapp  jsonb keycloak_user_ids }
  CONTACT { uuid id PK  uuid account_id FK  text name  text role  text phone  text email  bool portal_access  text keycloak_user_id }
  SITE { uuid id PK  uuid account_id FK  text name  text address  numeric lat  numeric lng  bool onsite_coverage "ciudad de panama" }
  CONTRACT { uuid id PK  uuid account_id FK  text sales_contract_id "ventas id"  text kind "soporte|internet"  text plan_code  int users  int visits_included  jsonb sla_policy  timestamptz start_at  timestamptz end_at  bool auto_renew  text status "activo|por_vencer|renovado|cancelado"  timestamptz cancelled_at  timestamptz effective_end_at  bool within_guarantee }
  CONTRACT_USER_COUNT { uuid id PK  uuid contract_id FK  text period "YYYY-MM"  int counted  int billed  text source "rmm|manual"  bool approved }
```

Phase 2 implementation notes: `ACCOUNT` also stores `dv`, `legal_representative`, `lead_id`; `CONTRACT` stores `sales_contract_id` (unique per kind, the onboarding idempotency key), `number`, `plan_name`, `sites` (internet), `monthly_total`, `promo_code`, `term_months`, `notice_sent_at`, `renewed_count`, `cancel_reason`, `pdf_key`; one row per kind (`soporte`, `internet`) per signed contract.

Notes: this is the only module that may say "X is a customer with plan Y". `CONTRACT_USER_COUNT` is fed by the monthly device count (Phase 3–7: the RMM count of the retired monitoring service, rows `source rmm`; **Phase 8: `integraciones.uso.mensual.devicesCounted`, rows `source netops`** — the TS enum of the text column adds `netops`, no migration); if `counted > users` of the plan it publishes `clientes.usuarios.actualizados` (billing follows). A 60-day job emits `clientes.contrato.por_vencer`; `auto_renew` emits `clientes.contrato.renovado` at `end_at`.

Phase 3 refinements (no schema change): `CONTRACT_USER_COUNT` (unique `(contract_id, period)`, id generated app-side with uuid v7) is written by `applyDeviceCount` for the newest soporte contract active at the time of the count, with `billed = max(users, counted)` and `source rmm`; `clientes.usuarios.actualizados` is emitted only when `counted > users` and the count changed. `ContratoActivado` now carries `number`, `planName` and `sites`; `clientes.cuenta.actualizada` (a snapshot without credentials) is emitted on `POST /api/v1/admin/republish`, on an account status change (the account becomes `cancelado` only when no contract is in force: outside the 30-day guarantee a cancellation keeps it `activo` until the end of the term, when the daily lifecycle pass closes it) and when a second contract arrives for an existing RUC.

Phase 4 refinements (no migration): `ContratoActivado` passes through the signed snapshot (`priceTerms`, `termMonths`, `templateVersion`) and the whole contract's `signedMonthlyTotal`; nothing new is stored. `POST /contracts/:id/cancel` takes `exit` (`no_renovacion` | `anticipada` | `salida_sla` | `incumplimiento_proveedor`, admin only for the last) and the customer's `effectiveDate` (effective at 00:00 Panamá of the next day; inside the 30-day guarantee the exit is `garantia`, effective at once) — rules in `src/domain/lifecycle.ts` `cancellationPlan`; `ContratoCancelado` adds `exit`, `renewedCount`, `number`. `ACCOUNT.status` becomes `suspendido` / `activo` from `facturacion.cuenta.suspendida` / `reactivada` (`clientes-on-facturacion`, domain `billingStatusChange`; `cancelado` never changes) and is published as `clientes.cuenta.actualizada {reason "estado"}`. `shouldPublishUserCount` also publishes a recount that falls back to the plan.

Phase 5 refinements (next migration, **4 new tables**; ADR-0013): Microsoft 365 behind the `GraphDirectory` interface (`GRAPH_MODE=simulated` by default).
- `M365_TENANTS { uuid account_id PK FK  uuid ms_tenant_id UK "Microsoft directory id"  text domain  uuid default_sku_id  text default_sku_name  bool portal_changes_enabled  jsonb protected_upns "staff list, lower case"  int licensed_users  int enabled_users  int licences_total  int licences_consumed  timestamptz last_sync_at  text last_sync_error }` — one linked directory per account; counts updated after every change and by the reconciliation (`M365_SYNC_MS`); they never change billing (billed users stay the RMM device count).
- `M365_USERS { uuid id PK  uuid account_id FK  text graph_user_id  text user_principal_name  text upn_norm  text display_name  bool enabled  bool licensed  jsonb sku_ids  bool privileged "directory role"  text source "portal|erp|sync" }` — the mirror; unique `(account_id, upn_norm)` and `(account_id, graph_user_id)`.
- `M365_CHANGES { uuid id PK  uuid account_id FK  uuid client_request_id  text action "alta|baja"  text status "pendiente|aplicado|fallido"  text user_principal_name  text display_name  uuid m365_user_id  text graph_user_id  text requested_by_kind "cliente|staff"  text requested_by_sub  text requested_by_name  text app "portal|erp"  uuid ticket_id "pre-allocated mesa ticket"  text error_code  text error_detail  int attempts  timestamptz lease_until  timestamptz applied_at  bool simulated }` — unique `(account_id, client_request_id)` (idempotent portal/ERP requests), indexes `(status, lease_until)` for the M365 sweep and `(account_id, created_at)`. The temporary password is never stored here (nor in `audit_log`: `@AuditRedact("temporaryPassword")`).
- `M365_SIM_DIRECTORY { uuid ms_tenant_id PK  text user_id PK  text user_principal_name  text display_name  bool account_enabled  jsonb sku_ids  jsonb directory_roles }` — the simulated directory (dev/test only; schema owned by `src/infrastructure/graph/sim-directory.schema.ts`), unique `(ms_tenant_id, user_principal_name)`.
- `CONTACT` (no column change): onboarding uses `KeycloakAdminClient.ensureCustomerUser`; a contact whose e-mail already belongs to a staff user or to another account's user is stored with `portal_access false` and no `keycloak_user_id`.

## mesa

```mermaid
erDiagram
  TICKET ||--o{ TICKET_EVENT : timeline
  TICKET ||--o{ VISIT : visits
  TICKET }o--|| SLA_POLICY : "governed by"
  TECHNICIAN ||--o{ TECH_SLOT : capacity
  TECH_SLOT ||--o| VISIT : "reserved by"
  ACCOUNT_RM ||--o{ EQUIPMENT : inventory
  ACCOUNT_RM ||--o{ VISIT_QUOTA : "per month"
  TICKET { uuid id PK  text number UK "sequence: single queue"  uuid account_id "nullable for leads"  uuid lead_id  text channel  text kind "incidente|solicitud|mantenimiento|alerta_rmm|enlace"  text priority  text status "nuevo|asignado|en_proceso|esperando_cliente|en_sitio|resuelto|cerrado"  uuid assignee_id  timestamptz first_response_due_at  timestamptz onsite_due_at  timestamptz first_response_at  timestamptz resolved_at  timestamptz closed_at  int paused_minutes  jsonb sla_state  text resolution_code  text external_ref "rmm alert id / wa conversation" }
  TICKET_EVENT { uuid id PK  uuid ticket_id FK  text kind "mensaje|nota|estado|escalado|sla"  text body  jsonb data  text author_kind  text author_id  timestamptz at }
  SLA_POLICY { uuid id PK  text code  int response_minutes "120"  bool onsite_next_business_day  int escalate_at_minutes_1 "60"  int escalate_at_minutes_2 "90" }
  BUSINESS_CALENDAR { uuid id PK  jsonb weekly "mon-fri 08-18; sat 08-12 remote-only"  text timezone "America/Panama" }
  HOLIDAY { date day PK  text name }
  TECHNICIAN { uuid id PK  text keycloak_user_id UK  text name  bool active  jsonb skills }
  TECH_SLOT { uuid id PK  uuid technician_id FK  timestamptz start_at  int duration_min "120"  text kind "preventa|soporte|preventiva"  text status "libre|reservado|hecho" }
  VISIT { uuid id PK  uuid ticket_id FK  uuid slot_id FK  uuid account_id  uuid lead_id  text kind  text status "confirmada|en_camino|en_sitio|hecha|no_show"  timestamptz checkin_at  jsonb checkin_geo  timestamptz checkout_at  text report_key  bool billable_extra }
  VISIT_QUOTA { uuid id PK  uuid account_id FK  text period  int included  int used }
  EQUIPMENT { uuid id PK  uuid account_id FK  text asset_id "rmm agent id"  text type  text hostname  text serial  text status  timestamptz last_seen_at }
  ACCOUNT_RM { uuid account_id PK  text company  jsonb contacts  jsonb sla_policy  int visits_included  text status }
```

Phase 1 (agenda slice) refinements: `TECH_SLOT` rows exist only for occupied capacity (`reservado|hecho|bloqueado`; kind `bloqueo` for admin blocks) and free slots are computed from `BUSINESS_CALENDAR.weekly` (opening hours, `visitStarts`, duration, notice, horizon) minus `HOLIDAY`; `VISIT.slot_id` is nullable with `ON DELETE SET NULL` and `VISIT.scheduled_at` keeps the date after a cancellation frees the slot; `VISIT.visit_request_id` (unique) links the ventas saga; status gains `cancelada`.

Notes: the SLA clock is pure code (`domain/sla`) over `BUSINESS_CALENDAR` + `HOLIDAY`, paused in `esperando_cliente`; breach writes `TICKET.sla_state.breached` and publishes `mesa.sla.incumplido`. WhatsApp threads map to tickets via `external_ref`. Phase 3: an in-process sweep every 60 s (always on, reads `next_sla_check_at <= now()`) takes the decisions; BullMQ delayed jobs (`sla-<ticketId>-<60|90|120>-p<plan>`, `sla-<ticketId>-sitio-p<plan>`, `checkin-watch-<visitId>`) only add precision, so a Redis outage never stops breach detection.

Phase 3 refinements (help desk, `services/mesa/src/infrastructure/db/schema.ts`, migration `0002_*`):

- `COUNTERS { text kind PK  int year PK  int value }` — `TK-YYYY-NNNN` numbering (kind `TK`, year = Panamá local year), a copy of the ventas counter; one sequence for every channel.
- `MESA_SETTINGS { text key PK  jsonb value }` — replay cutovers `whatsapp_tickets_since` and `monitoreo_events_since`, written once at the first boot (events older than the cutover are skipped, never filtered by age).
- `SLA_POLICY` (`sla_policies { uuid id PK  text code  int response_minutes  bool onsite_next_business_day }`, unique `(tenant_id, code)`) — the row `estandar` (response 120 min, on-site next business day) is self-seeded at every boot (`onConflictDoNothing`); the escalation levels (60 and 90 business minutes) are code (`STANDARD_POLICY.escalateAt` in `src/domain/sla.ts`), not columns; the response time and on-site rule of the customer's contract override the row per ticket.
- `ACCOUNT_RM` is split in two read models fed by `clientes.*`: `ACCOUNT_RM { uuid account_id PK  text company  text ruc  text whatsapp  text billing_email  jsonb contacts "contactId, name, role?, phone?, email? (never credentials)"  jsonb sites "siteId, name, address, onsiteCoverage"  text status  timestamptz last_event_at }` and `CONTRACT_RM { uuid contract_id PK  uuid account_id  text kind "soporte|internet"  text number  text plan_code  text plan_name  int users  int visits_included  jsonb sla_policy  jsonb sites  timestamptz start_at  timestamptz end_at  text status  timestamptz effective_end_at  timestamptz last_event_at }` — one row per contract; SLA, included visits and the contract id are resolved at read time (active contract at `t` = activo|por_vencer|renovado, started, not ended); upserts are guarded by `last_event_at` and a cancelled contract is never revived.
- `TICKET` (the table, like `TICKET_EVENT`, `EQUIPMENT` and `VISIT_QUOTA`, is created by `0002`; the Phase-1 slice only had the agenda) extra columns: `subject`, `correlation_id`, `contract_id`, `site_id`, `description`, `requester_name|phone|email`, `contact_id`, `customer_whatsapp`, `conversation_id`, `notify_customer` (customer-facing ticket messages only when true), `classification jsonb {rule, auto, overriddenBy?}`, `link jsonb {monitorId, incidentId, target, siteName?, downAt, upAt?, downtimeMin?}`, `opened_at` (SLA base instant: `min(receivedAt, now)` for WhatsApp), `sla_policy_code`, `sla_exempt` (preventive and dev-seeded tickets), `sla_clock_starts_at`, `resolved_by`, `paused_since`, `next_sla_check_at`, `resolution_note` (internal), `customer_summary` (the only text the customer gets); `sla_state jsonb {plan, escalated{level: at}, breached{respuesta?, sitio?}, lastAckAt?, simulated?, unpublished?, …}`. `external_ref` is prefixed — `conversation:<id>`, `rmm:<alertId>`, `backup:<agentId>`, `link:<incidentId>`, `preventiva:<accountId>:<YYYY-MM>` — and unique among open tickets (partial index `tickets_open_ref_uq` + advisory lock 7301). Monitoring tickets are inserted with the id pre-allocated by monitoreo.
- `TICKET_EVENT` kinds `mensaje|nota|estado|escalado|sla|visita|sistema|adjunto`, `direction in|out|internal`, `author_kind cliente|staff|sistema`, `author_name`, and `dedupe_key` (unique): `wa:<messageId>`, `pwa:<clientEventId>`, `sla:<ticketId>:e<level>`, `sla:<ticketId>:breach:<kind>`, `backup:<agentId>:<checkId>`, `watch:<visitId>` — the business audit trail of the ticket.
- `VISIT` new columns (`ticket_id`, there since Phase 1, gains its foreign key to `tickets`): `technician_id` (kept after a cancellation deletes the slot; back-filled from `tech_slots`), `site_id`, `period` (Panamá `YYYY-MM` of `scheduled_at`, the quota bucket; null for preventa), `checkin_device_at`, `checkin_received_at`, `checkout_geo`, `checkout_device_at`, `checkout_received_at`, `summary`, `notes`, `sin_checkin_alerted_at`, `cancel_reason`. Stored check-in/out instants are the device time corrected with the send offset and clamped (`clamp(at + (receivedAt − sentAt), created_at, receivedAt)`); an early check-out deletes the future slot row so demos and tests never consume public capacity.
- `VISIT_PHOTO { uuid id PK  uuid visit_id FK  uuid client_event_id UK  text key "visits/<visitId>/<clientEventId>.<jpg|png|webp>"  text content_type  int bytes  timestamptz taken_at }` — the bytes live in the Garage bucket `fotos` (≤ 5 MiB per photo).
- `VISIT_QUOTA` (`visit_quotas`, unique `(account_id, period)`, plus `contract_id` and `extra_used`): `included` is the soporte contract's `visits_included` at scheduling; `used`/`extra_used` are **recomputed from `visits` at every check-out**, never incremented. "Committed" (non-extra soporte/preventiva visits of the Panamá month that are not cancelada/no_show) is computed from `visits`; a new support visit is `billable_extra` when committed ≥ included; no rollover, preventa never counts, the preventive visit counts.
- `EQUIPMENT` normalized columns `hostname_norm`, `serial_norm`, plus `site_id`, `os`, `source manual|rmm`, `note`; status `activo|retirado|desconocido` (an RMM row absent from a snapshot becomes `desconocido`, never deleted); partial unique `(account_id, asset_id)` and `(account_id, serial_norm)` + advisory lock 7302; RMM items match by asset id, then serial, then hostname.
- `CLIENT_COMMAND` (`client_commands { uuid client_event_id PK  text op "checkin|checkout|no_show|visit_note|photo|ticket_status|ticket_resolve|ticket_event|equipment_create|equipment_update|portal_ticket|portal_message"  uuid target_id  uuid technician_id  text actor_sub  timestamptz device_at  timestamptz received_at  int status_code  jsonb response }`) — claim-first idempotency ledger of every command carrying a `clientEventId` (PWA offline queue, ERP); a replay returns the stored status and body with `Idempotent-Replayed: true`, the same id with another op or target is a 409. Phase 5 adds the ops `portal_ticket` and `portal_message` (portal create and reply; text column, no migration).
- `TECHNICIAN.email` (unique, lowercase) is the anchor that links a Keycloak user (`keycloak_user_id` back-filled); the default technician carries `MESA_DEFAULT_TECHNICIAN_EMAIL`. Single technician capacity in Phase 3 (multi-technician scheduling deferred).
- Preventive visits (F7) are a `VISIT` of kind `preventiva` plus a `TICKET` with `external_ref preventiva:<accountId>:<YYYY-MM>` (`sla_exempt`), booked once per account and Panamá month for accounts whose support contract started before that month. The automatic runs (cron on day 1 and the hourly catch-up on Panamá days 1–7) skip accounts whose company starts with `TEST ` (test fixtures); `POST /api/v1/jobs/preventive-visits {period, accountId}` always runs. An account created during a month (for example each `pnpm demo:phase3` account) is booked from the next month on.

Amendment A1 (migration `0003_*`):

- `TICKET.kind` gains `incidente_seguridad` (text column, TS enum; no SQL change for the value); `classification` jsonb gains `suspectedSecurity?` (the internal hint phrase, never changes kind or priority).
- `SECURITY_INCIDENT { uuid ticket_id PK FK  uuid account_id  timestamptz known_at  timestamptz deadline_at "known_at + 72 h"  text status "abierto|cerrado"  text detected_by "cliente|personal|pista|monitoreo"  text personal_data "si|no|por_determinar"  text summary  text measures  jsonb data_categories  int affected_estimate  text confirmed_by  timestamptz confirmed_at  jsonb state "sent{stage: at}, skipped[], simulated?"  timestamptz next_check_at  timestamptz customer_reported_at  text closed_reason "notificado_por_cliente|no_aplica"  text close_note  timestamptz closed_at  text closed_by }` — the incident register; the 60-s sweep evaluates rows whose `next_check_at <= now` (24 h / 48 h customer reminders, 66 h / 72 h internal alerts, each exactly once); a ticket with an open record cannot be closed.
- `KPI_SNAPSHOT { text period PK "YYYY-MM"  timestamptz computed_at  jsonb report "KpiReport" }` — the frozen KPIs of a closed Panamá month, written once on days 1–7 by the hourly maintenance, which also runs once at boot (`GET /stats/kpis` answers `source snapshot`; dev holds `2026-10`, written when mesa A1 first started on 2026-11-07).
- `VISIT` gains `extra_quote_status` (`pendiente|enviada|aceptada|rechazada|anulada`; null = never quoted, shown as `pendiente`), `extra_quote_id`, `extra_quote_number`, `extra_quote_valid_until` (the acceptance deadline; the sweep cancels a visit still `enviada` at that instant) and the index `visits_extra_quote_idx (extra_quote_status, extra_quote_valid_until)`.
- The breach record (`GET /sla-breaches`) and the KPI report are computed from existing columns (`sla_state.breached`, `first_response_due_at`, `onsite_due_at`, visits, equipment, technicians); no other table.

Phase 4 refinements (no migration): while `ACCOUNT_RM.status = 'suspendido'` a new ticket is still numbered but gets `sla_exempt = true` and the internal note "Cuenta suspendida por falta de pago: el ticket no tiene tiempo de atención hasta que se reactive." (the note is the exemption reason; there is no column), a breach is recorded on the ticket and never published, and support/extra visits answer 409 `cuenta_suspendida`; security incidents keep their 72-h notices. On `suspendido → activo` (`read-model.service.ts`) every open ticket with that note gets `sla_exempt = false`, `sla_clock_starts_at` = the reactivation instant, its SLA plan recomputed and the note "Cuenta reactivada: el tiempo de atención corre desde la reactivación.". Ticket views carry `accountStatus`.

Phase 8 refinements (ADR-0016, one migration `drizzle/0004_peaceful_young_avengers.sql`, generated offline; the SQL is hand-ordered: data statement first, then the index change, then the generated drops, each separated by `--> statement-breakpoint`):
- `UPDATE equipment SET status = 'retirado', note = … 'Inventario técnico trasladado a Vijor NetOps (Fase 8).', updated_by = 'fase8' WHERE source = 'rmm' AND status <> 'retirado'` — the technical inventory is Vijor NetOps's; mesa's register stays the commercial asset record (manual rows, comodato).
- `equipment_serial_uq` recreated as `(account_id, serial_norm) WHERE serial_norm IS NOT NULL AND status <> 'retirado'`; `EquipmentService.bySerial` ignores `retirado` rows, so a retired RMM row never blocks the manual registration of the same device (reactivating a retired row whose serial is in use answers 409 `duplicate_serial`).
- Dropped: `equipment.asset_id`, `equipment.last_seen_at`, index `equipment_asset_uq`. `source` keeps `manual|rmm` (history); new rows are always `manual`.
- Tickets requested by Vijor NetOps (`integraciones.ticket.solicitado`) use the existing columns: channel `monitor`, kind `enlace|alerta_rmm`, `external_ref = netops:<NetOps id>`, `notify_customer = false`, id pre-allocated by integraciones; the NetOps data (kind, severity, site, links) lives in the `data` of the first `sistema` row of `ticket_events`. No enum value added. `mesa_settings.monitoreo_events_since` stays in place, unused.
- Updates from Vijor NetOps (`integraciones.ticket.actualizado`: `nota`, `resuelto`, `reclamo_operador`) are `sistema` rows of `ticket_events` with `dedupe_key = netops:<externalId>:<action>:<at>`, so a redelivered update adds nothing. Both NetOps events reach mesa through the durable `mesa-on-integraciones` (stream `VIJOR_INTEGRACIONES`, subjects `integraciones.ticket.solicitado.v1` and `integraciones.ticket.actualizado.v1`), which replaces `mesa-on-monitoreo`.

## monitoreo — retired in Phase 8 (history)

Phase 8 (ADR-0016) deleted this module; `vijor_monitoreo` is dropped by the retire procedure after a dump (`.p8-retire/` in dev, `/srv/vijor/backups/p8-retire/` on a host) and the hand-over CSVs for Vijor NetOps (`monitoreo-handover-<stamp>.csv` from `link_monitors`: account_id, site_id, site_name, target, method, active, carrier_name, carrier_email, carrier_phone, circuit_id, account_ref; `agents-<stamp>.csv`: account_id, hostname, os, serial, last_seen_at, counted_for_billing). The Phase 3–7 model follows unchanged as history.

```mermaid
erDiagram
  AGENT ||--o{ ALERT : raises
  AGENT ||--o{ BACKUP_STATUS : reports
  AGENT ||--o{ ACCESS_LOG : sessions
  ACCOUNT_RM ||--o{ AGENT : owns
  ACCOUNT_RM ||--o{ LINK_MONITOR : links
  LINK_MONITOR ||--o{ LINK_INCIDENT : incidents
  AGENT { uuid id PK  text rmm_agent_id UK  uuid account_id FK  text hostname  text os  text client_rmm_id  timestamptz last_seen_at  bool counted_for_billing }
  ALERT { uuid id PK  text rmm_alert_id UK  uuid agent_id FK  text severity  text kind  text message  timestamptz at  timestamptz resolved_at  uuid ticket_ref }
  DEVICE_COUNT { uuid id PK  uuid account_id FK  text period  int count  jsonb agents  timestamptz computed_at }
  BACKUP_STATUS { uuid id PK  uuid agent_id FK  timestamptz last_ok_at  timestamptz last_check_at  bool ok  text detail }
  PATCH_RUN { uuid id PK  uuid agent_id FK  jsonb patches  timestamptz at  text status }
  LINK_MONITOR { uuid id PK  uuid account_id FK  uuid site_id  text target "ip/host"  text method "icmp|http"  int interval_sec  text status "up|down"  timestamptz last_change_at }
  LINK_INCIDENT { uuid id PK  uuid monitor_id FK  timestamptz down_at  timestamptz up_at  int downtime_min  uuid ticket_ref  bool carrier_claim_sent }
  ACCESS_LOG { uuid id PK  uuid agent_id FK  text technician_id  text action  timestamptz at  text rmm_session_id UK }
  ACCOUNT_RM { uuid account_id PK  text company  text rmm_client_id  text status }
```

Amendment A1 (migration `0001_*`, four nullable columns): `LINK_MONITOR.carrier_account_ref` (the customer's account or service number with the carrier, printed in the carrier e-mails and carried as `carrier.accountRef`); `LINK_INCIDENT.carrier_claim_number` and `carrier_claim_number_at` (typed by staff from the carrier's reply, `PATCH /link-incidents/:id`), `credit_claim_requested_at` (set once, at the recovery whose downtime is strictly over `LINK_CREDIT_CLAIM_MIN_DOWNTIME_MIN`, 360; a flap keeps it, so at most one automatic credit request per incident). The outage duration is the existing `downtime_min` counted from the original `down_at`; the carrier's own measurement prevails.

Notes: everything inbound goes through `webhook_inbox` keyed by the RMM id. The monthly count job runs on day 1 and publishes `monitoreo.conteo_equipos.mensual` per account.

Phase 3 refinements (new service, `services/monitoreo/src/infrastructure/db/schema.ts`, migration `0000_*`):

- `ACCOUNT_RM { uuid account_id PK  text company  text whatsapp  jsonb sites  text status  text rmm_client_id UK  text inventory_hash  timestamptz last_event_at }` — fed by `clientes.cuenta.creada|actualizada`; `inventory_hash` (sha256 of the sorted agent snapshot) gates `monitoreo.inventario.actualizado`.
- `CONTRACT_RM { uuid contract_id PK  uuid account_id  text kind "soporte|internet"  jsonb sites "site names"  text status  timestamptz effective_end_at  timestamptz last_event_at }` — the internet sites of each account (sites without an active link monitor are listed as `unmonitoredInternetSites`) and the end of service (probes stop for accounts that are not `activo` or whose internet contract ended).
- `AGENT` adds `monitoring_type server|workstation`, `serial`, `site_name`, `simulated`, `retired_at`; `counted_for_billing` defaults on insert to `monitoring_type !== 'server'` (ERP override); an agent without `account_id` is unmapped and never counted.
- `ALERT.ticket_ref` — the mesa ticket id pre-allocated when `monitoreo.alerta.critica` is emitted (null = no ticket: warning/info or an account that is not activo); plus `account_id`, `resolved_emitted_at`, `simulated`, `raw`.
- `DEVICE_COUNT` (`device_counts`, unique `(account_id, period)`) adds `window_end` and `payload_hash`: an event is emitted only when the row is new or the hash changed.
- `BACKUP_STATUS` (one row per agent) adds `account_id`, `consecutive_failures`, `simulated` and `failure_ticket_ref` — the ticket id of the current failure episode (kept while it fails, cleared when the backup is healthy again).
- `LINK_MONITOR` adds `site_name`, `site_address`, `method http|tcp`, the thresholds `failure_threshold` (3) and `recovery_threshold` (2), `consecutive_failures`, `consecutive_successes`, `first_failure_at`, `status up|down|unknown`, `last_probe_at`, `last_error`, `last_latency_ms`, the carrier columns `carrier_name`, `carrier_email`, `carrier_phone`, `circuit_id`, and `active` (soft delete); one active monitor per (site, target).
- `LINK_INCIDENT` adds `account_id`, `site_id`, `detected_at`, `ticket_ref` (pre-allocated mesa ticket id), `carrier_claim_sent` (the claim was requested, to the carrier or to `NOTIF_INTERNAL_EMAIL` when the monitor has no carrier e-mail) and `reopened_count` (a down within `LINK_FLAP_WINDOW_MIN` of a recovery reopens the incident: no new notice or claim); one open incident per monitor (`up_at is null`).
- `JOB_RUN { text job PK  text run_key PK  timestamptz started_at  timestamptz finished_at  jsonb result }` — once-per-key markers of the catch-up runs (backup check per Panamá day).
- `MONITOREO_SETTINGS { text key PK  jsonb value }` — `probe_control`: the control-target state of the probe loop (failed runs, blind since), behind `monitoreo.sondeo.estado`.
- **Deferred**: the `PATCH_RUN` table (its event is defined, produced only by the real RMM adapter) and the `icmp` probe method (needs `CAP_NET_RAW`; probes are `http|tcp` from the monitoreo host).
- Phase 5 (migration `0002_panoramic_tiger_shark`, **1 new table**, replaces the deferred `ACCESS_LOG`; retired with the module in Phase 8): `REMOTE_ACCESS_LOG { uuid id PK  text rmm_session_id UK  uuid account_id "null = agent of no active customer"  uuid agent_id  text rmm_agent_id  text hostname  text technician_id  text technician_name  text action "sesion_remota|comando|script"  timestamptz at  text source "rmm|simulado"  bool published }` — remote sessions from the Tactical RMM audit log (real pull inside the hourly `rmm-sync`, cursor `monitoreo_settings.rmm_audit_cursor`; dev `POST /dev/rmm/sessions`), idempotent by `rmm_session_id` and `webhook_inbox (source "rmm_audit")`; a row of a customer's agent publishes `monitoreo.acceso.registrado` once. Index `(account_id, at)`.

## integraciones *(Phase 8, ADR-0016)*

Database `vijor_integraciones`, role `integraciones`, migration `0000_*` (generated offline), port 3014, stream `VIJOR_INTEGRACIONES`. The only module that talks to Vijor NetOps. Every table has the `common` columns; kit tables `outbox`, `inbox` (+ `webhook_inbox`, `audit_log` of the kit) as in the other services. Authority: `services/integraciones/src/infrastructure/db/schema.ts`.

```mermaid
erDiagram
  ACCOUNT_RM ||--|| CUSTOMER_SYNC : "snapshot pushed to NetOps"
  ACCOUNT_RM ||--o{ NETOPS_TICKETS : ""
  ACCOUNT_RM ||--o{ USAGE_REPORTS : ""
  ACCOUNT_RM ||--o{ ACCESS_RECORDS : ""
  ACCOUNT_RM ||--o{ CARRIER_CLAIMS : ""
  ACCOUNT_RM ||--o{ TECHNICAL_REPORTS : ""
  ACCOUNT_RM { uuid account_id PK  text company  text ruc  text dv  text status "activo|suspendido|cancelado"  text whatsapp  jsonb contacts "{name, role?, phone?, email?} only"  jsonb sites "{siteId, name, address}"  jsonb contracts "{contractId, kind, status, sites[], startAt, endAt, effectiveEndAt, withinGuarantee}"  timestamptz last_event_at }
  CUSTOMER_SYNC { uuid account_id PK  jsonb snapshot "NetopsCustomer"  text hash "sha256 without updatedAt"  text pushed_hash  text status "pendiente|enviado|error"  int attempts  timestamptz next_attempt_at  timestamptz pushed_at  text last_error  int last_http_status  timestamptz recompute_at }
  WEBHOOK_DELIVERIES { uuid id PK  text delivery_id "UK with tenant"  text event  text status "procesado|pendiente|descartado|ignorado|rechazado"  text outcome  jsonb payload  timestamptz received_at  timestamptz signed_at  int attempts  timestamptz next_attempt_at  timestamptz processed_at  text last_error  bool simulated }
  NETOPS_TICKETS { text external_id PK  uuid ticket_id UK "pre-allocated mesa id"  uuid account_id  uuid site_id  text kind  text severity  text title  timestamptz started_at  text status "abierto|resuelto"  timestamptz resolved_at  timestamptz last_update_at  bool simulated }
  USAGE_REPORTS { uuid id PK  uuid account_id  text period "UK with account"  int users_counted  int devices_counted  int servers  text detail_url  int revision  text last_delivery_id  timestamptz received_at }
  ACCESS_RECORDS { text access_id PK "netops:<id> | netops-delivery:<delivery>"  uuid account_id  timestamptz at  text technician_id  text technician_name  text device  text action  text action_raw }
  CARRIER_CLAIMS { uuid id PK  uuid account_id  uuid site_id  text claim_number  bool credit_requested  text netops_ticket_id  bool noted  timestamptz received_at }
  TECHNICAL_REPORTS { uuid account_id PK  text period PK  text url  timestamptz published_at }
  NETOPS_STATUS { text id PK "netops"  text source "webhook|poll|simulador"  jsonb controls "{key, active, real, since}"  jsonb sources  jsonb unmonitored_site_ids  timestamptz reported_at }
  SIM_NETOPS_CUSTOMERS { uuid account_id PK  jsonb body  text hash  int puts  timestamptz last_put_at }
```

- Indexes: `customer_sync (status, next_attempt_at)` and `(recompute_at)`; unique `webhook_deliveries (tenant_id, delivery_id)` plus `(status, next_attempt_at)` and `(received_at)`; unique `netops_tickets (ticket_id)`, `(account_id, status)`; unique `usage_reports (account_id, period)`; `access_records (account_id, at)`; unique `carrier_claims (account_id, site_id, claim_number, credit_requested)`.
- `ACCOUNT_RM` is fed by `integraciones-on-clientes` (`cuenta.creada|actualizada`, `contrato.activado|cancelado|renovado|por_vencer`) with a `last_event_at` guard and a per-contract merge (a cancellation stores `withinGuarantee`/`effectiveEndAt`, a renewal `endAt`); contacts are built field by field, so `temporaryPassword`, `keycloakUserIds` and `portalAccess` are never stored.
- `CUSTOMER_SYNC` is written inside the consumer transaction (status `pendiente`, due now, only when the hash changed); the HTTP `PUT` happens in the push loop, never inside a transaction. `recompute_at` = the earliest future `effectiveEndAt` of a contract cancelled outside the guarantee: the recompute loop rebuilds the snapshot then (time-driven ends without a clientes event).
- `WEBHOOK_DELIVERIES` keeps every signed delivery (not the 401s), its outcome for duplicate replays (`rechazado` keeps its issues in `last_error`), and is purged after 90 days (payloads may contain names). `pendiente` rows are retried every minute (10 attempts), then every 10 minutes, and become `descartado` after `NETOPS_DELIVERY_RETRY_HOURS` (24).
- `NETOPS_STATUS` (one row) backs `GET /api/v1/controls` and the content-flag locks; stale after `NETOPS_CONTROLS_STALE_HOURS` (24); the simulator always stores `real: false`.
- `SIM_NETOPS_CUSTOMERS` is written only by the simulated client in dev/test (what "NetOps received"); in staging/prod the simulated client only logs `{accountId, hash}`.
- Not stored: carrier data (NetOps owns it since the hand-over), credentials, money.

## notificaciones

```mermaid
erDiagram
  TEMPLATE ||--o{ MESSAGE : renders
  CONVERSATION ||--o{ MESSAGE : holds
  TEMPLATE { uuid id PK  text code UK  text channel "whatsapp|email"  text locale "es-PA"  text subject  text body  text wa_template_name "Meta-approved"  int version  bool active }
  MESSAGE { uuid id PK  text direction "in|out"  text channel  text to_addr  text from_addr  uuid template_id  jsonb variables  text body  text status "queued|sent|delivered|read|failed"  text provider_id UK  text error  jsonb correlation "ticketId, leadId, invoiceId, visitId"  timestamptz at }
  CONVERSATION { uuid id PK  text channel  text wa_id "phone"  uuid account_id  uuid lead_id  uuid open_ticket_id  timestamptz last_in_at  timestamptz last_out_at }
  SENDER_CONFIG { uuid id PK  text channel  text label  jsonb config_ref "secret names only, values in env"  bool active }
  ACCOUNT_RM { uuid account_id PK  text company  jsonb contacts  text status }
  LEAD_RM { uuid lead_id PK  text phone  text email  text stage }
```

Notes: an inbound WhatsApp message finds its `CONVERSATION` by phone; known customer → `mesa` ticket (new or the open one); unknown → `ventas` lead. Outbound respects Meta's 24-hour window (template vs free text). Grafana alerts arrive as a webhook and go out to the administrator.

Phase 3 refinements (migration `0001_*`): `MESSAGE.dedupe_key` (unique, nullable; null for Phase-2 messages) — the business idempotency key of every help-desk, visit and link message (`ticket_abierto:<ticketId>`, `ticket_escalado:<ticketId>:<level>:<channel>`, `enlace_caido:<incidentId>`, …), so a redelivered or replayed event never sends twice; `queue()` validates `correlation` (UUIDs only) before inserting. New `SETTINGS { text key PK  jsonb value }` with the replay cutover `monitoreo_events_since`. `TEMPLATE.wa_template_name` is seeded for the proactive customer templates (Meta-approved templates are needed before real mode; sending them outside the 24-hour window is not built yet). `CONVERSATION.open_ticket_id` is set on `mesa.ticket.creado` (and when mesa adopts the conversation of a manual ticket) and cleared on resuelto/cerrado; `ACCOUNT_RM` also takes `status` from `clientes.cuenta.actualizada`.

Phase 6 refinements (migration `0002_*`, **1 new table**): `MARKETING_SUPPRESSIONS { text tenant_id PK  text channel PK "whatsapp|email"  text address PK  text source "whatsapp_palabra|enlace_correo|staff"  timestamptz at  timestamptz last_event_at }` — addresses that opted out of mercadeo messages; applied **only** to `template_code = 'mercadeo_mensaje'` (checked when queued and again when dispatched), never to transactional messages. `mercadeo.consentimiento.cambiado {baja}` upserts it (guarded by `last_event_at`), `{aceptado}` deletes it; the WhatsApp keyword BAJA/STOP inserts it directly in the inbound transaction. `MESSAGE.correlation` gains `sendId`; mercadeo messages keep `variables.headers` (`List-Unsubscribe`, `List-Unsubscribe-Post`, `Reply-To`) and `variables.waTemplate` beside the rendered text. `SETTINGS` gains the cutovers `contabilidad_events_since` and `mercadeo_events_since`. Templates `mercadeo_mensaje`, `baja_confirmada`, `contabilidad_asiento_pendiente`, `contabilidad_periodo_cerrado`, `contabilidad_periodo_reabierto` (seed `version: 1`).

## facturacion

Built in Phase 4 (ADR-0012). Database `vijor_facturacion`, migration `0000_*`: **25 tables** = 21 of facturacion + the 4 kit tables (`outbox`, `inbox`, `webhook_inbox`, `audit_log`). Money `numeric(12,2)`, percents `numeric(5,2)`, rates `numeric(5,4)`. There is **no plan or add-on price read model**: every price comes from the signed snapshot stored on the subscription (`price_terms`) or from the price the customer accepted on an extra-visit quote.

```mermaid
erDiagram
  SUBSCRIPTION ||--|{ SUBSCRIPTION_COMPONENT : "one per clientes contract row"
  SUBSCRIPTION_COMPONENT ||--o{ USAGE_USER_COUNT : "counted users per period"
  INVOICE ||--|{ INVOICE_LINE : lines
  INVOICE ||--o{ PAYMENT : payments
  INVOICE ||--o{ DUNNING_STEP : "3 / 7 / 15 days"
  INVOICE ||--o{ CREDIT_NOTE : credits
  CREDIT_NOTE ||--|{ CREDIT_NOTE_LINE : lines
  CREDIT_NOTE ||--o{ REFUND : refunds
  PAYMENT ||--o{ REFUND : "refunded through"
  ACCOUNT_RM ||--o{ SUBSCRIPTION : has
  ACCOUNT_RM ||--o{ PAYMENT_METHOD : "card / ACH on file"
  ACCOUNT_RM ||--o{ PAYMENT_SETUP : "tokenized registration link"
  ACCOUNT_RM ||--o{ SUSPENSION : "for non-payment"
  SUBSCRIPTION { uuid id PK  uuid account_id  uuid sales_contract_id UK  text contract_number  text template_version  jsonb price_terms "signed snapshot, verbatim"  numeric itbms_rate  numeric combo_percent "snapshot only"  numeric signed_monthly_total  text warning "terminos_incompletos|tasa_itbms_distinta"  numeric sla_credit_percent  numeric sla_credit_cap_percent  numeric installation_value  bool installation_waived  int term_months  timestamptz start_at  timestamptz initial_end_at  timestamptz end_at  int renewed_count  text status "activa|sin_terminos|terminada"  jsonb termination }
  SUBSCRIPTION_COMPONENT { uuid id PK  uuid subscription_id FK  uuid contract_id UK  text kind "soporte|internet"  text plan_code  int contract_users  jsonb sites  timestamptz start_at  timestamptz effective_end_at  text status "activo|terminado"  text exit }
  USAGE_USER_COUNT { uuid id PK  uuid component_id FK  text period  int counted  int contracted_users  numeric billed_amount  int version  bool waived }
  EXTRA_VISIT { uuid visit_id PK  uuid account_id  uuid contract_id  uuid quote_id  timestamptz accepted_at  timestamptz checked_out_at  bool billable_extra  timestamptz voided_at  text period  numeric unit_price "accepted price"  uuid invoice_line_id }
  SLA_BREACH { uuid ticket_id PK  text number  uuid contract_id  jsonb kinds  text period  timestamptz breached_at  text ignored_reason "conecta|sin_credito|suspendida|sin_contrato"  numeric credit_amount  numeric credit_applied }
  SLA_BREACH_KIND { uuid ticket_id PK  text kind PK  uuid contract_id  timestamptz breached_at  text ignored_reason }
  INVOICE { uuid id PK  text number UK "FAC-YYYY-NNNNNN"  uuid account_id  text kind "mensual|alta|cierre"  text period  text status "borrador|rechazada|emitida|pagada|acreditada"  numeric subtotal  numeric discount  numeric taxable  numeric itbms  numeric total  numeric balance  timestamptz issued_at  timestamptz due_at  bool first_invoice  timestamptz guarantee_until  text pac_status  text cufe UK  text fiscal_number  bool pac_simulated  text pdf_key  text public_token  timestamptz next_charge_at  bool dunning_paused  timestamptz lease_until }
  INVOICE_LINE { uuid id PK  uuid invoice_id FK  text ref UK "business key"  text code  text description  numeric qty  numeric unit_price  numeric amount  text source "plan|usuarios_contratados|usuarios_conteo|conecta|combo|instalacion|visita_extra|credito_sla|terminacion"  text period  numeric credited_amount }
  CREDIT_NOTE { uuid id PK  text number UK "NC-YYYY-NNNNNN"  uuid invoice_id FK  text reason "garantia|terminacion|ajuste|credito_sla"  text status "borrador|rechazada|emitida"  numeric subtotal  numeric itbms  numeric total  text cufe UK }
  CREDIT_NOTE_LINE { uuid id PK  uuid credit_note_id FK  uuid invoice_line_id "null only for credito_sla"  text ref UK  numeric amount "negative = combo share reversed" }
  PAYMENT_METHOD { uuid id PK  uuid account_id  text gateway "tarjeta|ach (pull only)"  text token_ref "never a card number"  text label  text status "activo|inactivo|fallido"  bool is_default  bool simulated  jsonb consent "text version, time, IP, user agent" }
  PAYMENT_SETUP { uuid id PK  uuid account_id  text public_token  text reason "alta|fallo|manual"  text status "pendiente|completado|expirado"  timestamptz expires_at }
  PAYMENT { uuid id PK  uuid invoice_id FK  text channel "tarjeta|ach|yappy|manual"  text kind "automatico|pagina|manual|retencion"  int attempt  text idempotency_key UK  text status "pendiente|aprobado|rechazado"  numeric amount  numeric fee_estimated  numeric itbms_withheld  timestamptz requested_at  timestamptz settled_at }
  REFUND { uuid id PK  uuid credit_note_id FK  uuid payment_id FK  text idempotency_key UK  numeric amount  text status "pendiente|aprobado|rechazado|manual" }
  DUNNING_STEP { uuid id PK  uuid invoice_id FK  text step "recordatorio_3|recordatorio_7|aviso_15"  timestamptz done_at  jsonb notice_channels  timestamptz notice_sent_at }
  SUSPENSION { uuid id PK  uuid account_id  jsonb invoice_ids  timestamptz suspended_at  timestamptz lifted_at  text lifted_reason "pago|manual" }
  ACCOUNT_RM { uuid account_id PK  text company  text ruc  text dv  text billing_email  text whatsapp  text status }
```

Other tables: `settings` (`events_since` cutover; dev/test `dev_holds`), `discount_rule_rm` (informational `/status.comboRule`, never used to price), `fiscal_counters` (gap-free `FAC-<year>` / `NC-<year>` numbers by Panamá year and the issuer's fiscal series `FE-01-<pos>` / `FE-04-<pos>`), `pac_attempts` (every PAC submission and its outcome).

Key indexes and rules:
- One subscription per signed ventas contract (`subscriptions_sales_uq`), one component per clientes contract row (`components_contract_uq`), one `mensual` invoice per account and period (partial unique `invoices_mensual_uq`), and a unique business `ref` per invoice line (`plan:<componentId>:<period>`, `combo:…`, `conteo:<componentId>:<period>:v<n>`, `visita:<visitId>`, `sla:<ticketId>`, `instalacion:<subscriptionId>`, `terminacion:<subscriptionId>`), so a repeated sweep never bills twice.
- `payments_idem_uq` (`charge:<invoiceId>:<attempt>`, `pay:<invoiceId>:<sessionId>`, `manual:<invoiceId>:<uuid>`), `payments_gateway_ref_uq`, `refunds_idem_uq` (`refund:<creditNoteId>:<paymentId>`), `dunning_steps_uq (invoice_id, step)` (each reminder once), `suspensions_open_uq` (one open suspension per account), `payment_methods_default_uq` (one active default per account).
- Credit notes credit **net** amounts: a negative credit-note line reverses the combo share, Σ credit notes ≤ the invoice (taxable and ITBMS). Fiscal documents are never deleted or voided.
- Pure rules in `src/domain` (money, time, proration, terms, recurring, usage, totals, sla, termination, guarantee, dunning, fees, numbering), coverage gate ≥ 90 % lines / 85 % branches. Gateways and the PAC are adapters behind `PaymentGateway` and `ElectronicInvoiceProvider`, simulated by default (refused in prod).

## contabilidad

Built in Phase 6 (ADR-0014). Database `vijor_contabilidad`, migration `0000_*`: **13 tables** = 9 of contabilidad + the 4 kit tables. Every table carries `tenant_id`, `created_at`, `updated_at` (mutable rows also `created_by/updated_by`) and every query filters `tenant_id = env.TENANT_ID`. Entries are fed **only** by facturacion events through `source_documents`; no endpoint creates an entry from free input (the only HTTP-created entries are the mirror reversal and the repost of an existing source document).

```mermaid
erDiagram
  CHART_ACCOUNTS ||--o{ ACCOUNT_ROLES : "role → account (data)"
  CHART_ACCOUNTS ||--o{ JOURNAL_LINES : "posted to"
  SOURCE_DOCUMENTS ||--o| JOURNAL_ENTRIES : "posted as (+ reversal / repost)"
  JOURNAL_ENTRIES ||--|{ JOURNAL_LINES : "balanced lines"
  PERIODS ||--o{ JOURNAL_ENTRIES : "Panamá month"
  CUSTOMER_RM ||--o{ SOURCE_DOCUMENTS : "RUC / DV"
  CHART_ACCOUNTS { uuid id PK  text code UK "per tenant"  text name  text kind "activo|pasivo|patrimonio|ingreso|gasto"  text normal_side "debito|credito"  bool active  bool seeded }
  ACCOUNT_ROLES { text tenant_id PK  text role PK "22 roles"  uuid account_id FK "null = pending documents" }
  CUSTOMER_RM { uuid account_id PK  text company  text ruc  text dv  timestamptz last_event_at }
  SOURCE_DOCUMENTS { uuid id PK  text business_key UK "factura:|pago:|nota_credito:|reembolso:<id>"  text kind  uuid source_id  uuid customer_account_id  text customer_name  text customer_ruc  text customer_dv  bool third_party_pending  text document_number  text fiscal_number  text cufe  timestamptz document_at  date document_date  text period  bool simulated  jsonb data "normalized SourceDoc"  text status "pendiente|contabilizado|ignorado"  text error_code  text error_detail  jsonb missing_roles  uuid event_id  int attempts  timestamptz alerted_at  timestamptz first_attempt_at  uuid entry_id  int revision  text dismissed_by  timestamptz dismissed_at  text dismiss_reason }
  JOURNAL_ENTRIES { uuid id PK  text number UK "AS-YYYY-NNNNNN"  text business_key UK "asiento:<docKey>#n | reverso:<entryId>"  uuid source_document_id FK  text kind "automatico|reverso"  date entry_date  text period  date document_date  bool late  bool simulated  text memo  text reason  uuid reverses_entry_id UK  uuid reversed_by_entry_id  numeric total_debit  numeric total_credit "CHECK debit = credit"  text currency }
  JOURNAL_LINES { uuid id PK  uuid entry_id FK  int line_no  uuid account_id FK  text account_code "snapshot"  text account_name "snapshot"  text role  numeric debit  numeric credit "CHECK one side, >= 0"  text currency  uuid third_party_account_id  text third_party_name  text third_party_ruc  text third_party_dv  text description }
  PERIODS { text tenant_id PK  text period PK "YYYY-MM"  text status "abierto|cerrado"  timestamptz closed_at  text closed_by  text closed_by_name  int close_count  timestamptz reopened_at  text reopened_by  text reopen_reason }
  ENTRY_COUNTERS { text tenant_id PK  int year PK  int next }
  EXPORT_LOG { uuid id PK  text kind "diario|balance|mayor|itbms|itbms_detalle|cxc"  jsonb params  text from_period  text to_period  bool provisional  int rows  text sha256  text file_name }
```

- **Two CHECK constraints** (generated by `db:generate`, drizzle `check()`): `journal_entries_balanced` (`total_debit = total_credit`) and `journal_lines_one_side` (`debit >= 0 and credit >= 0 and (debit = 0 or credit = 0)`); the domain `assertBalanced` runs first.
- **Idempotency per business key**, never per event id: `source_documents_key_uq (tenant_id, business_key)` (a redelivery or a replay with a new event id inserts nothing), `journal_entries_key_uq (tenant_id, business_key)`, `journal_entries_reverses_uq (reverses_entry_id)` (an entry is reversed at most once), `journal_entries_number_uq` (numbers from `entry_counters … FOR UPDATE`, consecutive per Panamá year).
- **Immutability**: no `update`/`delete` of `journal_lines`; on `journal_entries` only `reversed_by_entry_id` is ever set (a grep test over `src/` proves it). Corrections are reversal entries (into the original period while it is open) and an optional repost `asiento:<docKey>#<n+1>` with the current mapping; `source_documents.revision` counts reposts.
- **Snapshots for reproducible exports (D13)**: every exported cell comes from `journal_lines.account_code/account_name/third_party_*` and `source_documents.cufe/fiscal_number/document_number`; the only mutable cells are RUC/DV of documents posted with `third_party_pending` (resolved through `customer_rm` at export). `export_log` keeps the sha256 of the exact bytes; `GET /exports` flags `changedSinceLast`. Indexes `export_log (tenant_id, created_at)` and `(tenant_id, kind, sha256)`.
- **Periods**: Panamá calendar months created lazily `abierto`; posting takes the target row `FOR SHARE`, closing `FOR UPDATE`; a document dated in a closed month posts in the first open month after it (`late = true`, entry date = that month's first day).
- **Seed** (`src/application/chart.seed.ts`, boot, one transaction, only when `chart_accounts` is empty): the `pyme_pa_v1` chart — **24 accounts, 22 role rows** — marked "pendiente revisión del contador" (CONTRACT §9). No account number appears in a posting rule (`src/domain/rules.ts` speaks in roles).
- Not stored: contacts and the Keycloak temporary passwords of `clientes.cuenta.creada` (the consumer parses an account-level pick), export files (generated on demand and streamed, no bucket).

## mercadeo

Built in Phase 6 (ADR-0014). Database `vijor_mercadeo`, migration `0000_*`: **17 tables** = 13 of mercadeo + the 4 kit tables. Read models are fed by events only (ventas, clientes, facturacion, notificaciones) with `last_event_at` guards; mercadeo never calls another module and never talks to a provider.

```mermaid
erDiagram
  LEAD_RM ||--o{ CONTACT_POINTS : "phone (WhatsApp-capable) / e-mail"
  ACCOUNT_RM ||--o{ CONTACT_POINTS : "account WhatsApp / billing e-mail"
  LEAD_RM ||--o{ CONTRACT_RM : "signed contracts"
  ACCOUNT_RM ||--o{ REVENUE_RM : "invoiced / collected"
  CONTACT_POINTS ||--o{ CONSENT_EVENTS : "append-only evidence"
  SEQUENCES ||--o{ ENROLLMENTS : enrols
  CAMPAIGNS ||--|{ CAMPAIGN_MESSAGES : "one per channel"
  CAMPAIGNS ||--o{ CAMPAIGN_RECIPIENTS : "audience snapshot"
  CONTACT_POINTS ||--o{ SENDS : "messages requested"
  LEAD_RM { uuid lead_id PK  text source  text channel  text need  text stage  text contact_name  text company  text phone  text email  bool consent "informative only"  bool initiated_by_contact "seguimiento basis"  timestamptz lead_created_at  jsonb first_touch  jsonb last_touch  text first_channel  text last_channel  text first_campaign  text last_campaign  timestamptz visit_requested_at  timestamptz quote_sent_at  uuid account_id  timestamptz last_event_at }
  ACCOUNT_RM { uuid account_id PK  uuid lead_id "originating lead"  text company  text status  text whatsapp  text billing_email  jsonb contracts  timestamptz last_event_at }
  CONTRACT_RM { uuid sales_contract_id PK  uuid lead_id  text number  numeric monthly_total  timestamptz signed_at "signature.at" }
  REVENUE_RM { text doc_key PK "factura:|nota_credito:|pago:|reembolso:<id>"  uuid account_id  text kind  numeric net  numeric collected  timestamptz at }
  CONTACT_POINTS { uuid id PK  text channel "whatsapp|email"  text address UK "per tenant + channel"  uuid lead_id  uuid account_id  text name  text company  text status "sin_respuesta|aceptado|baja"  timestamptz status_changed_at  text public_token UK "48 hex"  timestamptz last_inbound_at }
  CONSENT_EVENTS { uuid id PK  uuid contact_point_id FK  text status "aceptado|baja"  text source "staff|whatsapp_palabra|enlace_correo"  text evidence  text actor_sub  text actor_name  timestamptz at }
  CAMPAIGNS { uuid id PK  text code UK  text name  text status "borrador|aprobada|programada|enviando|terminada|cancelada"  jsonb channels  jsonb segment "SegmentDef"  timestamptz scheduled_at  text approved_by  timestamptz approved_at  timestamptz started_at  timestamptz finished_at }
  CAMPAIGN_MESSAGES { uuid id PK  uuid campaign_id FK  text channel UK "per campaign"  text subject  text body  text wa_template_name  text wa_template_language }
  CAMPAIGN_RECIPIENTS { uuid id PK  uuid campaign_id FK  uuid contact_point_id FK  text channel  text person_key  bool eligible  text exclusion "sin_consentimiento|baja|sin_direccion|limite_frecuencia|otro_canal|duplicado"  uuid send_id }
  SEQUENCES { uuid id PK  text code UK  text name  text trigger "lead_nuevo|cotizacion_enviada"  bool active "false when seeded"  int max_days  jsonb steps }
  ENROLLMENTS { uuid id PK  text enroll_key UK  uuid sequence_id FK  uuid lead_id  uuid quote_id  jsonb variables  text status "activa|completada|detenida"  text stop_reason  int current_step  timestamptz next_at  timestamptz enrolled_at  timestamptz ends_at }
  SENDS { uuid id PK  text dedupe_key UK "secuencia:<enrollmentId>:<n> | campana:<campaignId>:<contactPointId>"  text kind "campana|secuencia"  text purpose "seguimiento|promocional"  uuid campaign_id  uuid enrollment_id  int step_ordinal  uuid contact_point_id FK  text channel  text person_key  text to_addr  text status "solicitado|enviado|fallido|omitido"  text skip_reason  text error  timestamptz logical_at "caps count on it"  timestamptz sent_at }
  SETTINGS { text key PK "events_since (enrolment cutover)"  jsonb value }
```

- Indexes: `lead_rm (tenant_id, lead_created_at)` and `(account_id)`, `account_rm (lead_id)`, `contract_rm (lead_id)`, `revenue_rm (tenant_id, account_id)`, `contact_points (lead_id)`, `(account_id)`, **unique** `(tenant_id, channel, address)` and `(public_token)`, `consent_events (contact_point_id, at)`, `campaigns (tenant_id, status, scheduled_at)`, `enrollments (status, next_at)` and `(lead_id)`, `sends (contact_point_id, logical_at)` and `(tenant_id, person_key, logical_at)`.
- **Caps per person** (`person_key`: the lead, else the account's originating lead, else the account, else the address) over sends whose `logical_at ∈ (now − window, now]`: a future `logical_at` (a dev run with a simulated `at`) never counts. One campaign reaches a person through one channel (`otro_canal`).
- A WhatsApp contact point exists only for a WhatsApp-capable number (Panamá mobile `5076…` or a foreign E.164 number); landlines get none.
- Seed (`src/application/sequences.seed.ts`, boot, `onConflictDoNothing` on code): `seguimiento_lead_nuevo` and `recordatorio_cotizacion`, **inactive**, texts of CONTRACT §12.1 (no price, no brief promise, no free visit). `settings.events_since` is written once at the first boot (D20: replays never enrol).
- Not stored: contacts and passwords of `clientes.cuenta.creada`, click-id values (kind only), the full referrer (origin + path only).

## reportes

Built in Phase 5 (ADR-0013). Database `vijor_reportes`, migration `0000_*`: **19 tables** = 15 of reportes + the 4 kit tables (`outbox`, `inbox`, `webhook_inbox`, `audit_log`). Every table carries `tenant_id` (`stamps` = `tenant_id`, `created_at`, `updated_at`; `monthly_reports` the full `common` with `created_by/updated_by`; `access_log` its own `tenant_id`), and every query — consumers, sweep, portal and staff endpoints — filters `tenant_id = env.TENANT_ID`. Read models are fed by events only and upsert with a `last_event_at` guard (`meta.occurredAt`); balances come only from facturacion events, never derived.

```mermaid
erDiagram
  ACCOUNT_RM ||--o{ CONTRACT_RM : "eligibility (D19)"
  ACCOUNT_RM ||--o{ MONTHLY_REPORTS : "one per period"
  ACCOUNT_RM ||--o{ ACCESS_LOG : "bitácora"
  ACCOUNT_RM ||--o{ TICKET_RM : ""
  ACCOUNT_RM ||--o{ VISIT_RM : ""
  ACCOUNT_RM ||--o{ ALERT_RM : ""
  ACCOUNT_RM ||--o{ LINK_INCIDENT_RM : ""
  ACCOUNT_RM ||--o{ BACKUP_DAY_RM : ""
  ACCOUNT_RM ||--o{ DEVICE_COUNT_RM : ""
  ACCOUNT_RM ||--o{ EQUIPMENT_RM : ""
  ACCOUNT_RM ||--o{ INVOICE_RM : ""
  INVOICE_RM ||--o{ CREDIT_NOTE_RM : credits
  ACCOUNT_RM ||--o{ M365_CHANGE_RM : ""
  SETTINGS { text key PK  jsonb value "last_purge_day | last_sweep_at | dev_holds" }
  ACCOUNT_RM { uuid account_id PK  text company  text ruc  text dv  text whatsapp  text billing_email  text status "activo|suspendido|cancelado"  timestamptz last_event_at }
  CONTRACT_RM { uuid contract_id PK  uuid account_id  text number  text kind "soporte|internet"  text plan_name  int users  int visits_included  timestamptz start_at  timestamptz end_at  timestamptz effective_end_at  text status  timestamptz last_event_at }
  TICKET_RM { uuid ticket_id PK  uuid account_id  text number  text channel  text kind  text priority  text subject  text status  timestamptz opened_at  timestamptz first_response_at  timestamptz resolved_at  timestamptz closed_at  bool sla_exempt  int response_business_min  timestamptz breached_respuesta_at  timestamptz breached_sitio_at  timestamptz last_event_at }
  VISIT_RM { uuid visit_id PK  uuid account_id  uuid ticket_id  text kind "preventa|soporte|preventiva"  timestamptz checkin_at  timestamptz checkout_at  int duration_min  timestamptz onsite_due_at  bool onsite_ok  bool billable_extra }
  ALERT_RM { text alert_id PK  uuid account_id  text hostname  text kind  timestamptz at  timestamptz resolved_at  text resolved_by "rmm|tecnico"  bool simulated }
  LINK_INCIDENT_RM { uuid incident_id PK  uuid account_id  text site_name  timestamptz down_at  timestamptz up_at  int downtime_min }
  BACKUP_DAY_RM { uuid account_id PK  date day PK  uuid agent_id PK  text hostname  bool ok  timestamptz last_ok_at }
  DEVICE_COUNT_RM { uuid account_id PK  text period PK  int count  timestamptz computed_at }
  EQUIPMENT_RM { uuid equipment_id PK  uuid account_id  text type  text hostname  text status "activo|retirado|desconocido"  text source "manual|rmm"  timestamptz last_event_at }
  INVOICE_RM { uuid invoice_id PK  uuid account_id  text number  text kind  text period  timestamptz issued_at  date due_date  text currency  numeric total  numeric balance  text status "emitida|pagada|vencida|acreditada"  bool pac_simulated  timestamptz last_event_at }
  CREDIT_NOTE_RM { uuid credit_note_id PK  uuid account_id  uuid invoice_id  text number  timestamptz issued_at  numeric total  text currency }
  M365_CHANGE_RM { uuid change_id PK  uuid account_id  text action "alta|baja"  text status "aplicado|fallido"  text user_principal_name  int licensed_users  timestamptz at }
  ACCESS_LOG { text id PK "accessId | rmm:<session> | m365:<change> | uuidv7"  text tenant_id  uuid account_id  timestamptz at  text source "consulta|sesion_remota|m365|portal_login"  text producer  text actor_kind "staff|cliente|sistema"  text actor_sub  text actor_name  text actor_email  text app "erp|portal|tecnico|api"  text resource  text resource_id  text resource_label  text action "consulta|descarga|cambio"  jsonb detail }
  MONTHLY_REPORTS { uuid id PK  uuid account_id  text period  text status "pendiente|reintento|generado|fallido"  timestamptz due_at  bool late  int attempts  timestamptz next_attempt_at  timestamptz lease_until  text last_error  timestamptz generated_at  text pdf_key  text sha256  int bytes  jsonb summary  jsonb data  text public_token  timestamptz token_expires_at  timestamptz delivered_whatsapp_at  timestamptz delivered_email_at  jsonb delivery_errors  uuid correlation_id }
```

- Indexes: `contract_rm (account_id)`, `ticket_rm (account_id, opened_at)` and `(account_id, resolved_at)`, `visit_rm (account_id, checkout_at)` and `(account_id, checkin_at)`, `alert_rm (account_id, at)`, `link_incident_rm (account_id, down_at)`, `equipment_rm (account_id, status)`, `invoice_rm (account_id, issued_at)`, `credit_note_rm (account_id, issued_at)`, `m365_change_rm (account_id, at)`, `access_log (tenant_id, account_id, at)` and `(at)`, **unique** `monthly_reports (tenant_id, account_id, period)` (idempotency per account and month, D20) and `monthly_reports (status, next_attempt_at)`.
- `MONTHLY_REPORTS`: created by the sweep with `onConflictDoNothing`, claimed one at a time with `SELECT … FOR UPDATE SKIP LOCKED` and a 5-minute lease (no session advisory lock); the PDF lives in Garage `reportes/<accountId>/<period>/<reportId>.pdf` with its sha256; `public_token` (48 hex) backs the tokenized link (valid `REPORT_LINK_DAYS`, 45); `delivered_*_at` / `delivery_errors` come from `notificaciones.mensaje.enviado` / `.fallido` with `correlation.reportId`. Backoff 5/15/30/60 min, `fallido` after `REPORT_MAX_ATTEMPTS` (5).
- `ACCESS_LOG`: idempotent by `id`; purged once a Panamá day (`at < now − ACCESS_LOG_RETENTION_DAYS`, 730) under `pg_advisory_xact_lock(hashtext('reportes-purge'))` re-checking `settings.last_purge_day`. `detail`: `sesion_remota` `{hostname, action}`, `m365` `{action, status, errorCode?}` — never a secret.
- `SETTINGS.dev_holds` (`{ accounts: uuid[], prefixes: string[] }`, dev/test only; seeded `["TEST "]` at the first boot): accounts the interval sweep never reports in real time (`/dev/reports/hold|release`).
- Not stored: contacts (and the Keycloak temporary passwords of `clientes.cuenta.creada`), prices, any money computation beyond sums.

Phase 8 refinements (ADR-0016, one migration generated offline): `ALERT_RM`, `LINK_INCIDENT_RM`, `BACKUP_DAY_RM` and `DEVICE_COUNT_RM` (and their indexes) are **dropped** — alerts, link availability, backups and device counts are in the Vijor NetOps technical report. New `TECHNICAL_REPORT_RM { uuid account_id PK  text period PK  text url  timestamptz published_at  timestamptz last_event_at }` fed by `integraciones.informe_tecnico.publicado` (last one wins). `ACCESS_LOG.producer` adds `integraciones` (old `monitoreo` rows and `rmm:<session>` ids stay); remote sessions from NetOps use `id = netops:<id>` (or `netops-delivery:<id>`) with `detail.hostname` = the device. `EQUIPMENT_RM` keeps `source` but the report counts only active `manual` rows (`devicesManaged`). The report model is version 2 (commercial: tickets with "Avisos técnicos atendidos", SLA, visits, invoices, balance, Microsoft 365, bitácora; a technical section that links the NetOps report or says it is not available yet); a stored v1 model is never re-rendered.
