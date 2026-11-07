# services/notificaciones

Two-way WhatsApp (Cloud API), transactional email, templates in Spanish of Panamá and the message log (data-model.md § notificaciones). Nothing is written by a person: every message is the reaction to an event.

## Outbound (event → template → message)
| Event | Template(s) |
|---|---|
| `ventas.lead.creado` (web form with phone) | `lead_recibido` |
| `mesa.visita.confirmada` | `visita_confirmada` + job `visit-reminder` 24 h before (`visita_recordatorio`); cancelled on `ventas.visita.cancelada` |
| `ventas.cotizacion.enviada` | `cotizacion_enviada` (WhatsApp + email) |
| `ventas.contrato.enviado` | `contrato_para_firma` (WhatsApp + email) |
| `ventas.firma.otp_generado` | `firma_otp` on the requested channel |
| `clientes.cuenta.creada` | `bienvenida_cliente` (everything the customer can do) + `bienvenida_portal` per contact with a new portal user (temporary password) |

Consumers queue a `messages` row inside their transaction; the dispatcher (every second, `tick()`) sends through the adapter after commit and publishes `notificaciones.mensaje.enviado|fallido` (5 attempts). Templates are seeded from `src/domain/templates.ts` into `templates` (editable later from the ERP).

## Inbound
`GET /api/v1/webhooks/whatsapp` (Meta handshake with `WHATSAPP_VERIFY_TOKEN`), `POST /api/v1/webhooks/whatsapp` (HMAC `X-Hub-Signature-256` with `WHATSAPP_APP_SECRET`; idempotent by Meta message id through `webhook_inbox`). A message is matched to a customer (`account_rm`, by phone) or an open lead (`lead_rm`), stored in its `conversation`, and published as `notificaciones.whatsapp.recibido` — mesa (Phase 3) opens/updates the ticket for customers, ventas creates or updates the lead. Delivery statuses update the log.

## Adapters
`WHATSAPP_MODE` / `EMAIL_MODE` = `real | simulated`. **Simulated** (dev, test, and staging until the credentials arrive, brief §9) logs the message as sent without leaving the server; the ERP shows exactly what would have been sent. Real mode: Graph API text messages (Meta-approved templates for messages outside the 24-hour window come with the real account) and SMTP through nodemailer.

## API (Keycloak roles)
`GET /messages?limit`, `GET /conversations?limit`, `POST /dispatch` (admin). Dev/test only: `POST /dev/whatsapp/inbound { from, text, name? }`.

## Run
```
cp .env.example .env    # set REDIS_URL (reminders) — simulated modes need nothing else
pnpm --filter @vijor/notificaciones db:generate
pnpm --filter @vijor/notificaciones dev    # http://localhost:3015/api/v1/docs
pnpm --filter @vijor/notificaciones test
```
