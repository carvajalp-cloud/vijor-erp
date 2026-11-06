# Data model per module (proposal)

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

Notes: this is the only module that may say "X is a customer with plan Y". `CONTRACT_USER_COUNT` is fed by `monitoreo.conteo_equipos.mensual`; if `counted > users` of the plan it publishes `clientes.usuarios.actualizados` (billing follows). A 60-day job emits `clientes.contrato.por_vencer`; `auto_renew` emits `clientes.contrato.renovado` at `end_at`.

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

Notes: the SLA clock is pure code (`domain/sla`) over `BUSINESS_CALENDAR` + `HOLIDAY`, paused in `esperando_cliente`; escalations are BullMQ delayed jobs re-planned on every state change; breach writes `TICKET.sla_state.breached` and publishes `mesa.sla.incumplido`. WhatsApp threads map to tickets via `external_ref`.

## monitoreo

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

Notes: everything inbound goes through `webhook_inbox` keyed by the RMM id. The monthly count job runs on day 1 and publishes `monitoreo.conteo_equipos.mensual` per account.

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

## facturacion

```mermaid
erDiagram
  SUBSCRIPTION ||--o{ INVOICE : bills
  INVOICE ||--o{ INVOICE_LINE : lines
  INVOICE ||--o{ PAYMENT : payments
  INVOICE ||--o{ DUNNING_STEP : reminders
  INVOICE ||--o| PAC_DOCUMENT : "e-invoice"
  INVOICE ||--o{ CREDIT_NOTE : credits
  ACCOUNT_RM ||--o{ SUBSCRIPTION : has
  ACCOUNT_RM ||--o{ PAYMENT_METHOD : methods
  SUBSCRIPTION { uuid id PK  uuid account_id FK  uuid contract_id  text plan_code  numeric base_price "snapshot"  int plan_users  int extra_users  numeric extra_user_price  bool combo_discount  numeric combo_percent  int billing_day  timestamptz start_at  timestamptz end_at  text status "activa|suspendida|cancelada"  bool guarantee_eligible  text promo_code }
  INVOICE { uuid id PK  text number UK  uuid subscription_id FK  uuid account_id  text period  numeric subtotal  numeric itbms  numeric total  numeric balance  timestamptz issued_at  timestamptz due_at  text status "emitida|pagada|parcial|vencida|anulada|credito"  text pdf_key  bool first_invoice  bool guarantee_flag  jsonb proration }
  INVOICE_LINE { uuid id PK  uuid invoice_id FK  text code  text description  int qty  numeric unit_price  numeric discount  numeric total  text source "plan|addon|combo|promo|sla_credit|prorrateo" }
  PAYMENT_METHOD { uuid id PK  uuid account_id FK  text gateway "yappy|ach|card"  text token_ref  text label  bool default_method  text status }
  PAYMENT { uuid id PK  uuid invoice_id FK  uuid method_id  text gateway  text gateway_ref UK  numeric amount  text status "pendiente|aprobado|fallido|reembolsado"  int attempt  timestamptz next_retry_at  text error  timestamptz at }
  DUNNING_STEP { uuid id PK  uuid invoice_id FK  int day "3|7|15"  timestamptz due_at  timestamptz sent_at  text channel }
  PAC_DOCUMENT { uuid id PK  uuid invoice_id FK  text pac "adapter name"  text cufe UK  text status  text xml_key  text pdf_key  jsonb response  timestamptz at }
  CREDIT_NOTE { uuid id PK  text number UK  uuid invoice_id FK  numeric amount  text reason "garantia|sla|ajuste"  text pdf_key  text pac_cufe  timestamptz at }
  ACCOUNT_RM { uuid account_id PK  text company  text ruc  text dv  text billing_email  text whatsapp  bool internet_active  text status }
  CATALOG_RM { text code PK  text kind  numeric price  jsonb rule }
```

Notes: proration, combo, promo, SLA credit and guarantee are pure functions in `domain/pricing` with cent-level tests. `ACCOUNT_RM.internet_active` comes from `clientes.contrato.*` and drives the 10 % combo line. Gateway and PAC are **adapters** behind interfaces (`PaymentGateway`, `ElectronicInvoiceProvider`) with a simulated implementation first.

## contabilidad

```mermaid
erDiagram
  ACCOUNT_CHART ||--o{ JOURNAL_LINE : posts
  JOURNAL_ENTRY ||--o{ JOURNAL_LINE : lines
  ACCOUNT_CHART { uuid id PK  text code UK  text name  text kind "activo|pasivo|ingreso|gasto|impuesto"  bool active }
  JOURNAL_ENTRY { uuid id PK  text number UK  date entry_date  text source_type "factura|pago|nota_credito"  text source_event_id UK  text memo  text status "borrador|contabilizado" }
  JOURNAL_LINE { uuid id PK  uuid entry_id FK  uuid account_id FK  numeric debit  numeric credit  text description }
  EXPORT { uuid id PK  text period  text format "csv|xlsx"  text file_key  timestamptz generated_at  timestamptz sent_at }
```

Notes: every billing event becomes exactly one entry (`source_event_id` unique → idempotent). Full general ledger (manual entries, closing) is a later phase; Phase 6 ships automatic entries + accountant export.

## mercadeo

```mermaid
erDiagram
  CAMPAIGN ||--o{ SEQUENCE : runs
  SEQUENCE ||--o{ SEQUENCE_STEP : steps
  SEQUENCE ||--o{ ENROLLMENT : enrolls
  CAMPAIGN { uuid id PK  text code UK  text name  text channel  text status  timestamptz starts_at  timestamptz ends_at  jsonb utm }
  SEQUENCE { uuid id PK  uuid campaign_id FK  text name  text trigger "lead.creado|visita.hecha|contrato.vencido"  bool active }
  SEQUENCE_STEP { uuid id PK  uuid sequence_id FK  int ordinal  text channel "whatsapp|email"  text template_code  int delay_hours }
  ENROLLMENT { uuid id PK  uuid sequence_id FK  uuid lead_id  int current_step  timestamptz next_at  text status "activa|completada|detenida"  text stop_reason }
  ATTRIBUTION { uuid id PK  uuid lead_id UK  uuid campaign_id  text source  text medium  text referrer  timestamptz first_touch_at }
  CONSENT { uuid id PK  text phone_or_email UK  bool marketing_opt_in  timestamptz changed_at  text evidence }
```

## reportes

```mermaid
erDiagram
  ACCOUNT_RM ||--o{ MONTHLY_REPORT : receives
  MONTHLY_REPORT { uuid id PK  uuid account_id FK  text period UK  jsonb metrics "tickets, sla, backups, devices, visits, invoices"  text pdf_key  timestamptz generated_at  timestamptz sent_at }
  FACT_TICKET { uuid ticket_id PK  uuid account_id  text period  text kind  int response_min  bool sla_ok  bool breached  timestamptz created_at  timestamptz resolved_at }
  FACT_VISIT { uuid visit_id PK  uuid account_id  text period  text kind  bool extra  int duration_min }
  FACT_BACKUP { uuid id PK  uuid account_id  text period  text hostname  bool ok  timestamptz last_ok_at }
  FACT_DEVICE { uuid id PK  uuid account_id  text period  int count }
  FACT_INVOICE { uuid invoice_id PK  uuid account_id  text period  numeric total  text status  int days_to_pay }
  FACT_ACCESS { uuid id PK  uuid account_id  timestamptz at  text technician  text action }
  ACCOUNT_RM { uuid account_id PK  text company  text owner_email  text owner_whatsapp  text status }
```

Notes: pure read models (`FACT_*`) filled from events all month; the day-1 job renders the PDF through Gotenberg and publishes `reportes.mensual.generado`. Dashboards in `apps/erp` query these tables through the `reportes` API only.
