# services/notificaciones

Two-way WhatsApp (Cloud API), transactional email, templates in Spanish of Panamá and the message log (data-model.md § notificaciones). Nothing is written by a person: every message is the reaction to an event.

## Outbound (event → template → message)

### Phase 2 (sales and onboarding)
| Event | Template(s) |
|---|---|
| `ventas.lead.creado` (web form with phone) | `lead_recibido` |
| `mesa.visita.confirmada` with `leadId` | `visita_confirmada` + job `visit-reminder` 24 h before (`visita_recordatorio`, dedupe `visita_recordatorio:<visitId>`); cancelled on `ventas.visita.cancelada` |
| `ventas.cotizacion.enviada` | `cotizacion_enviada` (WhatsApp + email) |
| `ventas.contrato.enviado` | `contrato_para_firma` (WhatsApp + email) |
| `ventas.firma.otp_generado` | `firma_otp` on the requested channel |
| `clientes.cuenta.creada` | `bienvenida_cliente` (everything the customer can do) + `bienvenida_portal` per contact with a new portal user (temporary password) |

### Phase 3 (help desk and link monitoring, CONTRACT §8)
| Event (consumer) | Template | Channel → recipient | Dedupe key |
|---|---|---|---|
| `mesa.ticket.creado` with `notifyCustomer` | `ticket_abierto` (number; out-of-hours note) | WhatsApp → `customerWhatsapp` | `ticket_abierto:<ticketId>` |
| `mesa.ticket.actualizado` `change "mensaje_cliente"` + `ackCustomer` + `notifyCustomer` | `ticket_mensaje_agregado` | WhatsApp → `customerWhatsapp` | `ticket_mensaje_agregado:<eventRef>` |
| `mesa.ticket.actualizado` `change "respuesta"` (always delivered) | `ticket_respuesta` | WhatsApp → `customerWhatsapp` | `ticket_respuesta:<eventRef>` |
| `mesa.ticket.resuelto` with `notifyCustomer` | `ticket_resuelto` (only `customerSummary`, never the internal note) | WhatsApp → `customerWhatsapp` | `ticket_resuelto:<ticketId>:<resolvedAt>` |
| `mesa.sla.escalado` | `ticket_escalado` | first level (coordinador): internal WhatsApp; later levels (admin): internal WhatsApp + email | `ticket_escalado:<ticketId>:<level>:<channel>` |
| `mesa.sla.incumplido` | `sla_incumplido` | internal WhatsApp + email | `sla_incumplido:<ticketId>:<kind>:<channel>` |
| `mesa.visita.sin_checkin` | `visita_sin_checkin` | internal WhatsApp + email | `visita_sin_checkin:<visitId>:<channel>` |
| `mesa.visita.confirmada` with `accountId` (no `leadId`) | `visita_soporte_confirmada`, or `visita_preventiva_agendada` when `kind "preventiva"` | WhatsApp → `waId(customerWhatsapp ?? account_rm.whatsapp)` | `visita_confirmada:<visitId>` |
| `monitoreo.enlace.caido` not `reopened` | `enlace_caido` | WhatsApp → `account_rm.whatsapp` | `enlace_caido:<incidentId>` |
| `monitoreo.enlace.caido` not `reopened` | `reclamo_operador` (carrier claim) | email → `carrier.email`, else `NOTIF_INTERNAL_EMAIL` with subject prefix `[Sin correo del operador] ` | `reclamo_operador:<incidentId>` |
| `monitoreo.enlace.recuperado` | `enlace_recuperado` | WhatsApp → `account_rm.whatsapp` | `enlace_recuperado:<incidentId>` (a second recovery after a flap deduplicates) |
| `monitoreo.sondeo.estado` `ok=false` / `ok=true` | `monitoreo_sin_control` / `monitoreo_control_restablecido` | internal WhatsApp + email | `<code>:<since>:<channel>` |

Other Phase-3 subscriptions: `mesa.ticket.creado` / `mesa.ticket.actualizado` (open status) set `conversations.open_ticket_id`; `mesa.ticket.resuelto` / `mesa.ticket.cerrado` clear it where it still points at the ticket; `clientes.cuenta.actualizada` upserts `account_rm` with contacts and **status** and never sends a welcome (republish, status change, new contract).

Code layout: `src/events/consumers.ts` (`Consumers`: ventas, mesa and clientes producers) and `src/events/monitoreo.consumer.ts` (`MonitoreoConsumer`, durable `notificaciones-on-monitoreo`) delegate to `src/application/helpdesk.notifier.ts` (`HelpdeskNotifier.onTicketCreated|onTicketUpdated|onTicketResolved|onTicketClosed|onEscalated|onBreached|onMissingCheckin|onVisitConfirmedForAccount|onLinkDown|onLinkRecovered|onControlState`, each `(tx, payload, meta)`), so integration tests call them inside a transaction. A missing `account_rm` row or recipient logs a `warn` and returns (never throws: the event would loop to the DLQ).

### Rules
- **Dedupe**: every Phase-3 message carries `messages.dedupe_key` (unique). `queue()` returns the existing message id on a repeat, so a redelivered or replayed event never sends twice (C5).
- **Correlation** (REQ-21): UUIDs only, validated by `queue()` before anything is written (a non-UUID throws inside the consumer transaction, so the failure is visible as a retry/DLQ instead of a re-send loop). Customer messages: `{ticketId, accountId}` (+ `visitId` for visit messages); carrier claim: `{ticketId, accountId}`; internal messages: `{ticketId?, visitId?}` **without `accountId`**, so the staff number is never linked to a customer conversation; `monitoreo_*`: `{}`.
- **Internal recipients**: `NOTIF_INTERNAL_WHATSAPP` (a staff-only number, never the public business number; a `warn` at boot when it matches a customer phone) and `NOTIF_INTERNAL_EMAIL`. Unset → that channel is skipped with `warn "internal recipient not configured"`. Links point to `${ERP_URL}/tickets/<ticketId>`.
- **Replay cutover (N2)**: the first boot writes `settings("monitoreo_events_since")`; monitoreo events whose envelope `occurredAt` is older are skipped (the new durable replays the stream once).
- **Phone numbers (N24)**: `waId()` keeps digits and prefixes `507` to 7–8 digit Panamá numbers, so outbound and inbound share one conversation. `samePhone()` (inbound account, contact and lead matching; the internal-number warning) compares the `waId()` forms, so a contact stored as the landline `260-1234` matches Meta's `5072601234`; it also matches two numbers typed with at least 8 digits that share the last 8 (with or without `507`, `+`, `00`). The `507` added to a 7-digit number never takes part in that loose rule. mesa keeps an identical copy in `src/domain/phone.ts` (decision 18).
- **Inbound matching** (trap #39, N41): among active `account_rm` rows, newest `updated_at` first, the account WhatsApp wins, then a contact phone, then the account of the number's existing conversation (set by an earlier customer-facing outbound of that account); else an open lead.
- **Time texts**: Panamá time through `fmtDay`, `fmtRange`, `fmtTime` ("8:00 a. m."), `fmtWhen` ("el jueves, 12 de noviembre a las 10:30 a. m."), `fmtDuration` ("1 h 5 min"). A value that already ends with a period ("a. m.", "Cliente Demo, S.A.") absorbs the template's period, so a sentence never ends with "..".
- **Meta's 24-hour window**: in real mode a business-initiated WhatsApp outside the 24-hour customer-service window needs an approved template. Every customer-facing Phase-3 template has its `wa_template_name` seeded (`vijor_ticket_abierto`, `vijor_ticket_mensaje_agregado`, `vijor_ticket_respuesta`, `vijor_ticket_resuelto`, `vijor_visita_soporte`, `vijor_visita_preventiva`, `vijor_enlace_caido`, `vijor_enlace_recuperado`); template sending itself comes with the real account. Email is the guaranteed internal channel in real mode.

Consumers queue a `messages` row inside their transaction; the dispatcher (every second, `tick()`) sends through the adapter after commit and publishes `notificaciones.mensaje.enviado|fallido` (5 attempts). Templates are seeded from `src/domain/templates.ts` into `templates` with `onConflictDoNothing` (editable later from the ERP; existing rows win). BullMQ calls (`visit-reminder`) go through `safely()` (`src/infrastructure/jobs.ts`): never awaited inside a transaction; a slow or absent Redis only logs.

## Inbound
`GET /api/v1/webhooks/whatsapp` (Meta handshake with `WHATSAPP_VERIFY_TOKEN`), `POST /api/v1/webhooks/whatsapp` (HMAC `X-Hub-Signature-256` with `WHATSAPP_APP_SECRET`, checked in real mode or whenever the secret is set; it fails closed: a missing, wrong or malformed header, anything but `sha256=` and 64 hex digits, is a 403 `bad signature` and never a 500; idempotent by Meta message id through `webhook_inbox`). A message is matched to a customer (`account_rm`, rules above) or an open lead (`lead_rm`), stored in its `conversation`, and published as `notificaciones.whatsapp.recibido` — mesa opens or updates the ticket for customers, ventas creates or updates the lead. Delivery statuses update the log.

## Adapters
`WHATSAPP_MODE` / `EMAIL_MODE` = `real | simulated`. **Simulated** (dev, test, and staging until the credentials arrive, brief §9) logs the message as sent without leaving the server (`sim-wa-*`, `sim-mail-*` provider ids); the ERP shows exactly what would have been sent. Real mode: Graph API text messages and SMTP through nodemailer.

## API (Keycloak roles)
- `GET /messages?limit&ticketId&accountId&templateCode&direction` (admin, ventas, coordinador, tecnico): whole-query DTO, unknown parameters → 400; `ticketId` / `accountId` filter `correlation`; rows include `dedupeKey`. `?limit=8` keeps working.
- `GET /status` (admin, ventas, coordinador, tecnico) → `{ envName, whatsappMode, emailMode, internalWhatsapp, internalEmail }`; the demo and the e2e suites abort unless both modes are `simulated` (N30).
- `GET /conversations?limit`, `POST /dispatch` (admin).
- Dev/test only (`@Public`, 403 `dev_only` elsewhere): `POST /dev/whatsapp/inbound { from, text, name? }`.

## Environment (`.env.example`)
Phase 3 adds `NOTIF_INTERNAL_WHATSAPP` (dev `50769990000`), `NOTIF_INTERNAL_EMAIL` (dev `soporte@vijor.test`) and `ERP_URL` (default `http://localhost:3101`).

## Data
Migrations: `0000_*` (Phase 2), `0001_*` (Phase 3: `messages.dedupe_key` + unique index `messages_dedupe_uq`, table `settings`).

## Run
```
cp .env.example .env    # set REDIS_URL (reminders) — simulated modes need nothing else
pnpm --filter @vijor/notificaciones db:generate
pnpm --filter @vijor/notificaciones dev    # http://localhost:3015/api/v1/docs
pnpm --filter @vijor/notificaciones test   # stop the running service first (the tests share the dev database)
```
