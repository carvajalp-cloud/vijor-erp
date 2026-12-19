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
