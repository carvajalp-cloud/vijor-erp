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

