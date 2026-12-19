## contabilidad *(Phase 6)*

Producer `services/contabilidad` (3017, stream `VIJOR_CONTABILIDAD`); consumer `notificaciones-on-contabilidad` (cutover `contabilidad_events_since`). Journal entries are not published (no consumer needs them in Phase 6).

| Subject | Payload (key fields) | Consumers | When |
|---|---|---|---|
| `contabilidad.asiento.pendiente` | sourceDocumentId, businessKey, kind (factura/pago/nota_credito/reembolso), documentNumber?, documentDate, code (rol_sin_cuenta/datos_invalidos/descuadre/documento_simulado/factura_desconocida), missingRoles?, detail, at | notificaciones (`contabilidad_asiento_pendiente`: internal WhatsApp + e-mail and the accountant's e-mail `NOTIF_ACCOUNTANT_EMAIL`) | a billing document could not be posted; once per document (`alerted_at`); `factura_desconocida` only after `ACCOUNTING_ALERT_DELAY_MS` (600 000) |
| `contabilidad.periodo.cerrado` | period (YYYY-MM), closedAt, closedBy {sub, name?}, entries, debit, credit, closeCount | notificaciones (`contabilidad_periodo_cerrado`, e-mail to the accountant and the internal mailbox) | a Panamá month was closed (ended, no pending document, `contabilidad-on-facturacion` lag 0) |
| `contabilidad.periodo.reabierto` | period, reopenedAt, reopenedBy {sub, name?}, reason (≥ 10) | notificaciones (`contabilidad_periodo_reabierto`, internal + accountant) | an administrator reopened a closed month (exception) |

