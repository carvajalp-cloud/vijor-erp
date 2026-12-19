## Inbound webhooks (not events, but the same idempotency rule)

| Source | Endpoint | Idempotency key | Becomes |
|---|---|---|---|
| Vijor NetOps *(P8; replaced the Tactical RMM webhook of the retired monitoring service)* | `integraciones` `POST /api/v1/webhooks/netops` (public `https://api.<apex>/integraciones/v1/webhooks/netops`; `X-NetOps-Signature: t=<unix>,v1=<HMAC-SHA256(secret, "<t>.<raw body>")>`, 300-s tolerance; 401 not stored, 422 stored `rechazado`, unknown type `ignorado`) | `webhook_deliveries (tenant, delivery_id)` from `X-NetOps-Delivery`; a duplicate replays the stored HTTP outcome | `integraciones.*` (tickets, usage, access, technical report) or stored only (`monitoring.status` controls) |
| WhatsApp Cloud API | `notificaciones` `/api/v1/webhooks/whatsapp` | Meta message id | `notificaciones.whatsapp.recibido` |
| Payment gateway (Phase 4) | `facturacion` `GET\|POST /api/v1/webhooks/pagos/:gateway` (Yappy Botón de Pago notifies with a GET and a query hash; card/ACH with a header HMAC over the raw body; 401 on a bad signature) | `webhook_inbox (source "pagos:<gateway>", external_id)` | the same application methods as the simulators: payment result (`factura.pagada`, `cobro.fallido`, `pago.registrado`), method registration, refund outcome (`reembolso.procesado`) |
| PAC (Phase 4) | `facturacion` `POST /api/v1/webhooks/pac` (signed, raw body) | `webhook_inbox (source "pac", external_id)` | `PacService.applyResult`: authorization → PDF → `facturacion.factura.emitida` / `nota_credito.emitida`; rejection → `documento_fiscal.rechazado` |
| Grafana alerting | `notificaciones` `/api/v1/webhooks/grafana` | alert fingerprint + startsAt | WhatsApp/email to the administrator |
