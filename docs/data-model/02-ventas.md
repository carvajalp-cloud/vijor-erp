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

