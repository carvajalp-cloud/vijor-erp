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

