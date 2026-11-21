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

### Phase 3 (help desk, CONTRACT §8)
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

The Phase-3 link-monitor rows (link down / recovered notices, carrier claim, probe-control alerts) were retired in Phase 8 (section "Phase 8" below).

Other Phase-3 subscriptions: `mesa.ticket.creado` / `mesa.ticket.actualizado` (open status) set `conversations.open_ticket_id`; `mesa.ticket.resuelto` / `mesa.ticket.cerrado` clear it where it still points at the ticket; `clientes.cuenta.actualizada` upserts `account_rm` with contacts and **status** and never sends a welcome (republish, status change, new contract).

Code layout: `src/events/consumers.ts` (`Consumers`: ventas, mesa and clientes producers) delegates to `src/application/helpdesk.notifier.ts` (`HelpdeskNotifier.onTicketCreated|onTicketUpdated|onTicketResolved|onTicketClosed|onEscalated|onBreached|onMissingCheckin|onVisitConfirmedForAccount|onSecurityNotice`, each `(tx, payload, meta)`), so integration tests call them inside a transaction. A missing `account_rm` row or recipient logs a `warn` and returns (never throws: the event would loop to the DLQ).

### Amendment A1 (CONTRACT A1 §5.6)
| Event (consumer) | Template | Channel → recipient | Dedupe key |
|---|---|---|---|
| `ventas.cotizacion.enviada` `kind "visita_extra"` (`Consumers.onQuoteSent`; never `cotizacion_enviada`) | `cotizacion_visita_extra` (price, total, deadline = `validUntil`) | WhatsApp + email → `contact` | `cotizacion_visita_extra:<quoteId>:<channel>` |
| `mesa.visita_extra.anulada` `reason "sin_aceptar"` (`onExtraVisitVoided`; other reasons: nothing) | `visita_extra_no_aceptada` | WhatsApp + email → `account_rm` | `visita_extra_no_aceptada:<visitId>:<channel>` |
| `ventas.contrato.firmado` with `link` (`onContractSigned`) | `contrato_firmado` (link + SHA-256 of the signed PDF) | WhatsApp + email → the event's account draft | `contrato_firmado:<contractId>:<channel>` |
| `clientes.contrato.por_vencer` with `autoRenew !== false` (`onContractExpiring`) | `contrato_por_vencer` (clause b, 60 days) | WhatsApp + email → `account_rm` | `contrato_por_vencer:<number ?? contractId>:<endAt>:<channel>` (one notice per signed contract number, D39) |
| `mesa.incidente_seguridad.aviso` `confirmado` (`HelpdeskNotifier.onSecurityNotice`) | `incidente_seguridad_aviso` + `incidente_seguridad_interno` | customer WhatsApp (`customerWhatsapp ?? account_rm.whatsapp`) and email to the billing address **and** every contact with role `Seguridad y datos personales` (lowercased, deduplicated); internal WhatsApp + email | `incidente_seguridad_aviso:<ticketId>:<channel>:<to>`; `incidente_seguridad_interno:<ticketId>:confirmado:<channel>` |
| … `recordatorio_24h` / `recordatorio_48h` | `incidente_seguridad_recordatorio` | customer, as the notice | `incidente_seguridad_recordatorio:<ticketId>:<stage>:<channel>:<to>` |
| … `alerta_66h` / `vencido` | `incidente_seguridad_interno` | internal | `incidente_seguridad_interno:<ticketId>:<stage>:<channel>` |
| `mesa.ticket.creado` with `classification.suspectedSecurity` (kind not `incidente_seguridad`; before and independent of `notifyCustomer`), `mesa.ticket.actualizado` with `suspectedSecurity` | `incidente_seguridad_posible` (the matched phrase) | internal | `incidente_seguridad_posible:<ticketId>:<channel>` (once per ticket) |
| dispatcher: final failure (5 attempts) of `incidente_seguridad_aviso` / `incidente_seguridad_recordatorio` | `incidente_seguridad_aviso_fallido` (same transaction; its own failure raises nothing) | internal | `incidente_seguridad_aviso_fallido:<messageId>:<channel>` |

Security notices go out at any hour and ignore `notify_customer`; outside Meta's 24-hour window they need the approved templates (`vijor_incidente_seguridad`, `vijor_incidente_seguridad_recordatorio`), so **email is the guaranteed channel**. Every text that states a legal duty is *pendiente revisión de abogado*. New `wa_template_name`s: `vijor_cotizacion_visita_extra`, `vijor_visita_extra_no_aceptada`, `vijor_contrato_firmado`, `vijor_contrato_por_vencer`, `vijor_incidente_seguridad`, `vijor_incidente_seguridad_recordatorio` (A1 also shipped the carrier credit request `reclamo_operador_credito` and `vijor_enlace_recuperado_credito`, both retired in Phase 8). `account_rm.contacts` keeps each contact's `role` (both upsert paths). The lead acknowledgement of `formulario_cobertura` now reads "para Conecta (gestión de tu internet)".

**Template versions (D34)**: `TemplateDef.version` (default 1). The boot seed inserts missing rows and upgrades a stored row only when its `version` is lower **and** `updated_by = 'system'` (nobody edited it in the ERP); a row a person edited is never overwritten — a text change for it needs a new code. Version 2: `bienvenida_cliente` (no internet resale, no "cobro automático", the signed copy comes by link), `contrato_para_firma` (code by WhatsApp only), `reclamo_operador` (account bullet; retired in Phase 8), `reporte_mensual` e-mail (Phase 8, commercial report). Retirement (Phase 8) is the other seed rule: see below.

### Phase 4 (billing, CONTRACT §7.4, §9)
`src/events/facturacion.consumer.ts` (`FacturacionConsumer`, durable `notificaciones-on-facturacion`) delegates every subject to `src/application/billing.notifier.ts` (`BillingNotifier.onInvoiceIssued|onInvoicePaid|onChargeFailed|onInvoiceOverdue|onAccountSuspended|onAccountReactivated|onCreditNoteIssued|onPaymentMethodRequested|onFiscalDocumentRejected|onRefundProcessed`, each `(tx, payload, meta)`). Customer messages go to `account_rm.whatsapp` **and** `account_rm.billing_email`; internal ones to `NOTIF_INTERNAL_*` without `accountId`, linking to `${ERP_URL}/facturacion/<invoiceId>` or `${ERP_URL}/clientes/<accountId>?tab=facturacion`.

| Event | Template(s) | Dedupe key (`:<channel>` appended) | Correlation |
|---|---|---|---|
| `facturacion.factura.emitida` | `factura_emitida` (`periodText`, `chargeText` — none on a 0.00 invoice —, `testNote` when `pacSimulated`) | `factura_emitida:<invoiceId>` | `{accountId, invoiceId}` |
| `facturacion.factura.pagada` | `pago_recibido` | `pago_recibido:<invoiceId>` | `{accountId, invoiceId, paymentId}` |
| `facturacion.cobro.fallido` (only `attempt === 1` or `final`) | `cobro_fallido` (`nextText`: next attempt at 9:00 a. m., or no more attempts) | `cobro_fallido:<paymentId>` | `{accountId, invoiceId, paymentId}` |
| `facturacion.factura.vencida` 3 / 7, or 15 with `serviceInForce false` | `factura_vencida` (the event's Panamá `dueDate`, never `dueAt`) | `factura_vencida:<invoiceId>:<days>` | `{accountId, invoiceId}` |
| … 15 with `serviceInForce false` | + internal `cobro_sin_servicio` (never `aviso_suspension`, §17 H7) | `cobro_sin_servicio:<invoiceId>` | `{invoiceId}` |
| … 15 with `serviceInForce true` and `suspensionAt` | `aviso_suspension` (the contract's prior notice; facturacion counts its `mensaje.enviado` per channel by `correlation.invoiceId`) | `aviso_suspension:<invoiceId>` | `{accountId, invoiceId}` |
| `facturacion.cuenta.suspendida` | `cuenta_suspendida` + internal `cuenta_suspendida_interna` | `cuenta_suspendida:<suspensionId>` / `cuenta_suspendida_interna:<suspensionId>` | `{accountId, suspensionId}` / `{suspensionId}` |
| `facturacion.cuenta.reactivada` | `cuenta_reactivada` | `cuenta_reactivada:<suspensionId>` | `{accountId, suspensionId}` |
| `facturacion.nota_credito.emitida` | `nota_credito_emitida` (`reasonText` never names an SLA credit, `refundText`); a `manual` refund also → internal `reembolso_manual` | `nota_credito_emitida:<creditNoteId>` / `reembolso_manual:<creditNoteId>` | `{accountId, invoiceId, creditNoteId}` / `{invoiceId, creditNoteId}` |
| `facturacion.medio_pago.solicitado` | `medio_pago_solicitud` (card or ACH only; Yappy is never an automatic method, §17 B4) | `medio_pago_solicitud:<setupId>` | `{accountId, setupId}` |
| `facturacion.documento_fiscal.rechazado` | internal `documento_fiscal_rechazado` | `documento_fiscal_rechazado:<docId>:<code>` | `{invoiceId}` or `{creditNoteId}` |
| `facturacion.reembolso.procesado` `status "rechazado"` (other outcomes: nothing) | internal `reembolso_fallido` | `reembolso_fallido:<refundId>` | `{creditNoteId, paymentId}` |
| dispatcher: final failure of an `aviso_suspension` | internal `aviso_suspension_fallido` (the automatic suspension waits for a delivered notice) | `aviso_suspension_fallido:<messageId>` | `{invoiceId}` |
| `mesa.ticket.creado` for an account with `account_rm.status = 'suspendido'` (kind not `incidente_seguridad`) | `ticket_abierto_suspendida` instead of `ticket_abierto` | `ticket_abierto:<ticketId>` | as Phase 3 |

`facturacion.pago.registrado` is not consumed. Amounts are the event money's `.amount` with thousands separators (`1,234.56`). 16 new codes (10 customer, 6 internal), all `version: 1`; `wa_template_name` for the proactive ones (`vijor_medio_pago`, `vijor_factura_emitida`, `vijor_pago_recibido`, `vijor_cobro_fallido`, `vijor_factura_vencida`, `vijor_aviso_suspension`, `vijor_cuenta_suspendida`, `vijor_cuenta_reactivada`, `vijor_nota_credito`; Meta approval pending). The first boot writes `settings("facturacion_events_since")`; older facturacion events are skipped (the new durable replays its stream once). A customer billing event whose account has no `account_rm` row yet (facturacion's first event for a new account can beat `clientes.cuenta.creada`, which runs on another durable) throws the retryable `AccountNotYetKnownError` while the event is younger than `ACCOUNT_RM_GRACE_MS` (180 s): the transaction and its inbox row roll back and the kit naks with backoff (2, 4, 8, 16, 32, 60 s…), so the message goes out once the account lands; past 180 s it is skipped with a `warn` (the 180 s end before the durable's `max_deliver` 10, about 300 s, so nothing reaches the DLQ). A suspended account still matches its inbound WhatsApp (mesa opens the SLA-exempt ticket); only cancelled accounts stop matching.

### Phase 5 (monthly report, CONTRACT D22, D23, §11)
`src/events/reportes.consumer.ts` (`ReportesConsumer`, durable `notificaciones-on-reportes`) delegates both reportes subjects to `src/application/report.notifier.ts` (`ReportNotifier.onReportGenerated|onReportFailed`, each `(tx, payload, meta)`).

| Event | Template | Channel → recipient | Dedupe key | Correlation |
|---|---|---|---|---|
| `reportes.reporte_mensual.generado` | `reporte_mensual` (`wa_template_name` `vijor_reporte_mensual`): tickets, SLA, visits, **overdue** balance only (§19 M11: the not-yet-due day-1 invoice is never shown as owed), tokenized download link (`link.url`) + expiry and the portal reports page (`portalUrl`, already `${PORTAL_URL}/reportes`), both taken from the event as is (never rebuilt here), test note when `testData` | WhatsApp → `account_rm.whatsapp`, e-mail → `account_rm.billing_email` | `reporte_mensual:<reportId>:<channel>` | `{accountId, reportId}` |
| `reportes.reporte_mensual.fallido` (after `REPORT_MAX_ATTEMPTS`) | internal `reporte_mensual_fallido` (period, company, attempts, error, `${ERP_URL}/clientes/<accountId>?tab=reportes`) | `NOTIF_INTERNAL_WHATSAPP` + `NOTIF_INTERNAL_EMAIL` | `reporte_mensual_fallido:<reportId>:<channel>` | `{reportId}` (never `accountId`) |

reportes marks `delivered_whatsapp_at` / `delivered_email_at` from this service's `notificaciones.mensaje.enviado` (and failures from `mensaje.fallido`) by `correlation.reportId`. A missing `account_rm` row or recipient logs a `warn` and skips (reportes shows "Sin destinatario" from its own read model). The first boot writes `settings("reportes_events_since")`; older reportes events are skipped. 2 new codes (4 rows), `version: 1`; no earlier template changed (the template test pins a fingerprint of the 83 Phase-2–4 rows; 74 since Phase 8, re-pinned to the Phase-7 definitions minus the 9 retired rows). Variables: `slaText` = `fmtPercent` ("66.7 %") or "sin tickets con tiempo de respuesta"; `testNote` = "\n(Reporte de prueba: puede contener datos simulados.)"; since Phase 8 `technicalLine` (e-mail v2) instead of `backupText`.

**Access log (§5.6, §19 M3)**: `GET /messages?accountId=` carries `@CustomerData({ resource: "mensajes", account: "query:accountId" })`; the kit's `OutboxAccessSink` publishes `notificaciones.consulta.registrada` (throttled: one per actor, account and 10 minutes), which reportes stores in the customer's access log. Without `accountId` nothing is recorded; `GET /conversations` (cross-customer inbox, no account filter) stays unrecorded — a documented gap (§0.3).

### Phase 6 (mercadeo and contabilidad, CONTRACT D18, D24–D27, §6, §7.3, §12.2)
`src/events/mercadeo.consumer.ts` (`MercadeoConsumer`, durable `notificaciones-on-mercadeo`) delegates to `src/application/marketing.notifier.ts`; `src/events/contabilidad.consumer.ts` (`ContabilidadConsumer`, durable `notificaciones-on-contabilidad`) to `src/application/accounting.notifier.ts`. Both notifiers write their cutover at the first boot (`mercadeo_events_since`, `contabilidad_events_since`).

| Event | Template | Channel → recipient | Dedupe key | Correlation |
|---|---|---|---|---|
| `mercadeo.mensaje.solicitado` (cutover) | `mercadeo_mensaje`: WhatsApp body `{{body}}`, e-mail subject `{{subject}}` (default "Vijor Networks") + body `{{body}}` — mercadeo sends the rendered text with its footer; `variables` = `{ subject?, body, purpose, waTemplate?, unsubscribeUrl?, campaignId?, sequenceCode?, headers? }` | the event's `to` (WhatsApp `waId`, e-mail lower case) | `mercadeo:<sendId>:<channel>` | `{leadId?, accountId?, sendId}` |
| `mercadeo.consentimiento.cambiado` (no cutover) | — (`marketing_suppressions`: `baja` upsert guarded by `last_event_at`; `aceptado` deletes when its `at` ≥ `last_event_at`) | — | — | — |
| inbound WhatsApp "BAJA" / "STOP" alone (`optOutKeyword`) | suppression (`whatsapp_palabra`) + `notificaciones.preferencia.cambiada`; **no customer account** → `baja_confirmada` and **no** `whatsapp.recibido`; **customer account** (active or suspended) → `whatsapp.recibido` as for any message (`forwardedToSupport: true`, mesa opens or updates the ticket), no `baja_confirmada` | WhatsApp → the sender | `baja_confirmada:<inboundMessageId>` | `{leadId?}` |
| `contabilidad.asiento.pendiente` (cutover) | internal `contabilidad_asiento_pendiente` (`kindLabel` Factura / Pago de / Nota de crédito / Reembolso de, the document number, Panamá date, reason text incl. the §9 "Concepto" labels of missing roles, `${ERP_URL}/contabilidad?tab=pendientes`) | `NOTIF_INTERNAL_WHATSAPP` + `NOTIF_INTERNAL_EMAIL` + `NOTIF_ACCOUNTANT_EMAIL` | `contabilidad_asiento_pendiente:<sourceDocumentId>:<whatsapp\|email\|contador>` | `{}` |
| `contabilidad.periodo.cerrado` (cutover) | `contabilidad_periodo_cerrado` (e-mail only; entries, debit and credit with thousands separators, `?tab=exportar&periodo=<period>`) | `NOTIF_ACCOUNTANT_EMAIL` + `NOTIF_INTERNAL_EMAIL` | `contabilidad_periodo_cerrado:<period>:<closeCount>:<contador\|interno>` | `{}` |
| `contabilidad.periodo.reabierto` (cutover) | `contabilidad_periodo_reabierto` (who, period, reason, `?tab=periodos`) | internal WhatsApp + e-mail + accountant | `contabilidad_periodo_reabierto:<period>:<reopenedAt>:<channel\|contador>` | `{}` |

- **Suppression scope (D18)**: `marketing_suppressions` applies **only** to `templateCode = "mercadeo_mensaje"`, when it is queued (a suppressed address gets a `failed` row with error `baja` and `mensaje.fallido` at once, so mercadeo records the outcome) and again right before dispatch (an opt-out that arrived after queueing → `failed baja`, never retried). Invoices, tickets, reports, signature codes and every other transactional message are never suppressed.
- **WhatsApp keyword (D24, B1)**: handled in `inbound()` in the same transaction as the inbound row. "dar de baja a Juan", "baja por favor" and any other text are normal messages. A customer who writes "Baja" may want to cancel a service, so the message still reaches support; staff confirm the opt-out in the ticket. A customer's reply to a promotional WhatsApp opens a mesa ticket like any message (expected under `soporte_whatsapp_ilimitado`).
- **Meta templates (D26)**: **proactive WhatsApp needs a Meta-approved template.** With `WHATSAPP_MODE=real` a mercadeo WhatsApp with `variables.waTemplate` goes out as a template message (`WhatsappAdapter.sendTemplate`, body parameters in order, never logged); without one it is sent as free text only if the person wrote within the last 24 hours (`conversations.last_in_at`), else it fails with `plantilla_meta_requerida` (no retry). Simulated mode records the text. Templates approved by Meta are a go-live prerequisite for WhatsApp sequences and campaigns (mercadeo `MARKETING_WA_TEMPLATES_REQUIRED`).
- **E-mail headers (D25, M5)**: every mercadeo e-mail carries `Reply-To` = `NOTIF_MARKETING_REPLY_TO` (default `NOTIF_INTERNAL_EMAIL`; none when both are empty), and with a preferences link also `List-Unsubscribe: <PORTAL_URL/api/preferencias/<token>>` + `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058). The headers are kept on the row in `variables.headers`; simulated mode sends none. There is no inbound e-mail: replies reach the sales mailbox and staff press "Respondió por correo" in the ERP.
- **Accountant (O8)**: `NOTIF_ACCOUNTANT_EMAIL` (dev `contador@vijor.test`) receives a close, a reopen and every entry left pending; unset → that copy is skipped with a `warn` and the internal copy still goes.
- 5 new codes (8 rows), `version: 1`, no `wa_template_name`; no earlier template changed (the template test pins the count of the 87 earlier rows and the Phase-5 fingerprint of the 83 Phase-2–4 rows; 78 and 74 since the Phase-8 retirement).

### Phase 7 (operation alerts, CONTRACT F5, §5.2, §13.2, §15)
Prometheus rule → Alertmanager (group by `alertname, service`, `repeat_interval 4h`, `send_resolved: true`, `max_alerts: 20`) → `POST /api/v1/ops/alerts` with `Authorization: Bearer <OPS_ALERT_WEBHOOK_SECRET>` → internal messages.

| Alert | Template | To | Dedupe key | Correlation |
|---|---|---|---|---|
| `firing` | `alerta_operacion` | internal WhatsApp + e-mail | `ops:<fingerprint>:firing:<startsAt ISO>:<4-hour bucket since startsAt>:wa\|email` | `{}` |
| `resolved` | `alerta_operacion_resuelta` | internal WhatsApp + e-mail | `ops:<fingerprint>:resolved:<startsAt ISO>:wa\|email` | `{}` |

- Rules in `src/domain/ops-alerts.ts` (`toOpsAlerts`, `opsAlertDedupeKey`, `envLabel`, `severityLabel`, `durationLabel`, `panamaDateTime`, `opsAlertTexts`; tests T-OA1…T-OA11, T-OA11 on `test/fixtures/alertmanager-webhook.json` — the complete Alertmanager 0.28 webhook — and on the payloads captured from a real Alertmanager 0.28.1 by the obs lane (`infra/grafana/prod/fixtures/alertmanager-webhook{,-resolved}.captured.json`: T-OA11b firing, T-OA11c resolved, required files; `test/ops-alerts.int.test.ts` also posts both end to end). Real-payload differences: no `env` label, empty `generatorURL`, child-route `groupKey`, 9 fractional digits in `startsAt`).
- The two codes (4 rows, `version: 1`, internal, no `wa_template_name`) are seeded by `OpsAlertsService` from `OPS_ALERT_TEMPLATES` with the same upgrade rule as the other templates; they are kept out of `TEMPLATES` so the pinned counts and fingerprints of the earlier rows do not move. Optional parts of the text (detail line, "Qué hacer", "Y {n} alertas más en este grupo.") are whole-segment variables, empty when absent.
- At most 20 alerts per request become messages; the rest are answered as `ignored` and mentioned in the last e-mail. An alert counts as `queued` when at least one of its rows is new and `deduplicated` when all existed (Alertmanager retries and re-notifications inside the same 4-hour bucket write nothing). No internal recipient configured → every alert `ignored` with a `warn`.
- WhatsApp in production needs a Meta-approved utility template for these texts; until then e-mail is the reliable channel (outside the 24-hour window the dispatcher refuses them with `fuera_de_ventana_sin_plantilla`, section "Real WhatsApp"; Alertmanager's own `email_configs` receiver covers `severity="critical"` when notificaciones is down).

### Phase 8 (ERP puro: link notices leave for Vijor NetOps, CONTRACT D6, §6.11, §8, ADR-0016)
The monitoreo service and its events were retired. Link-down / recovered notices, carrier claims, credit requests and the
probe-control alerts are Vijor NetOps's (its own WhatsApp number): two senders for one outage would notify twice.

- **Removed code**: `MonitoreoConsumer` (durable `notificaciones-on-monitoreo`, deleted with the stream by the retire
  procedure), `HelpdeskNotifier.onLinkDown|onLinkRecovered|onControlState` and their helpers (`NO_CARRIER_EMAIL_PREFIX`,
  `claimLine`, `accountLine`, `accountItem`, `thresholdText`), the cutover creation of `monitoreo_events_since` (the
  `settings` row stays, unused). No new consumer: NetOps tickets reach the customer through mesa as before
  (`notify_customer = false` for NetOps-requested tickets).
- **Retired templates** (`RETIRED_TEMPLATES`, removed from `TEMPLATES`): at every boot `NotifyService.retireTemplates()`
  sets each row still below its retirement version to `active = false` at that version, **whoever edited it**, touching
  only `active`, `version`, `updated_at` and `updated_by = 'system'` — subject, body, `wa_template_name` and every sent
  `messages` row stay. A retired code can no longer be queued (`template … not found`).

| code | channel | version → |
|---|---|---|
| `enlace_caido` | whatsapp | 1 → 2 |
| `enlace_recuperado` | whatsapp | 1 → 2 |
| `enlace_recuperado_credito` | whatsapp | 1 → 2 |
| `reclamo_operador` | email | 2 → 3 |
| `reclamo_operador_credito` | email | 1 → 2 |
| `monitoreo_sin_control` | whatsapp, email | 1 → 2 |
| `monitoreo_control_restablecido` | whatsapp, email | 1 → 2 |

- **Commercial monthly report**: only the **e-mail** `reporte_mensual` row goes to **v2** ("con tus tickets, visitas y
  facturas"; no "Respaldos al día" line; `{{technicalLine}}` after the overdue balance = "\n- Informe técnico del mes
  (equipos, respaldos y enlaces): <url>" when the event carries the optional `technicalReport.url` published by NetOps
  through integraciones, else empty). The **WhatsApp row stays v1** (`vijor_reporte_mensual`, Meta-approved, same 8
  parameters): a template name Meta has not approved fails outside the 24-hour window. The v2 WhatsApp text is prepared as
  the unused constant `REPORTE_MENSUAL_WA_V2` (`vijor_reporte_mensual_v2`, same 8 parameters); enable it after Meta
  approves it by replacing the v1 WhatsApp row of `PHASE5_TEMPLATES` (go-live checklist row).
- Ops alerts (`alerta_operacion*`) are unchanged: "el monitoreo de Vijor Networks" there is the infrastructure monitoring.
- Tests: `templates.test.ts` (the 9 retired rows, no retired code in `TEMPLATES`, e-mail v2 with and without the URL, the
  WhatsApp row equal to the Phase-5 definition), `whatsapp.test.ts` (30 Meta names, the prepared v2 is valid),
  `test/notificaciones.int.test.ts` N-P8-1 (seed retirement incl. an edited row, `wa_template_name` and sent messages
  kept, second boot no-op), `test/helpdesk.int.test.ts` H6 (no monitoreo subject or handler), `test/reportes.int.test.ts`
  R1/R1b/R4 (e-mail v2, WhatsApp v1).

### Rules
- **Dedupe**: every Phase-3 message carries `messages.dedupe_key` (unique). `queue()` returns the existing message id on a repeat, so a redelivered or replayed event never sends twice (C5).
- **Correlation** (REQ-21): UUIDs only, validated by `queue()` before anything is written (a non-UUID throws inside the consumer transaction, so the failure is visible as a retry/DLQ instead of a re-send loop). Customer messages: `{ticketId, accountId}` (+ `visitId` for visit messages); internal messages: `{ticketId?, visitId?}` **without `accountId`**, so the staff number is never linked to a customer conversation.
- **Internal recipients**: `NOTIF_INTERNAL_WHATSAPP` (a staff-only number, never the public business number; a `warn` at boot when it matches a customer phone) and `NOTIF_INTERNAL_EMAIL`. Unset → that channel is skipped with `warn "internal recipient not configured"`. Links point to `${ERP_URL}/tickets/<ticketId>`.
- **Replay cutover (N2)**: each consumed stream added after Phase 2 has a `settings` row written at the first boot (`facturacion_events_since`, `reportes_events_since`, `mercadeo_events_since`, `contabilidad_events_since`); older events of that stream are skipped (the new durable replays it once). The Phase-3 row `monitoreo_events_since` stays in existing databases, unused since Phase 8.
- **Phone numbers (N24)**: `waId()` keeps digits and prefixes `507` to 7–8 digit Panamá numbers, so outbound and inbound share one conversation. `samePhone()` (inbound account, contact and lead matching; the internal-number warning) compares the `waId()` forms, so a contact stored as the landline `260-1234` matches Meta's `5072601234`; it also matches two numbers typed with at least 8 digits that share the last 8 (with or without `507`, `+`, `00`). The `507` added to a 7-digit number never takes part in that loose rule. mesa keeps an identical copy in `src/domain/phone.ts` (decision 18).
- **Inbound matching** (trap #39, N41): among active (or, since Phase 4, suspended) `account_rm` rows, newest `updated_at` first, the account WhatsApp wins, then a contact phone, then the account of the number's existing conversation (set by an earlier customer-facing outbound of that account); else an open lead.
- **Time texts**: Panamá time through `fmtDay`, `fmtRange`, `fmtTime` ("8:00 a. m."), `fmtWhen` ("el jueves, 12 de noviembre a las 10:30 a. m."), `fmtDuration` ("1 h 5 min"). A value that already ends with a period ("a. m.", "Cliente Demo, S.A.") absorbs the template's period, so a sentence never ends with "..".
- **Meta's 24-hour window**: in real mode a business-initiated WhatsApp outside the 24-hour customer-service window needs an approved template. Every customer-facing Phase-3 template has its `wa_template_name` seeded (`vijor_ticket_abierto`, `vijor_ticket_mensaje_agregado`, `vijor_ticket_respuesta`, `vijor_ticket_resuelto`, `vijor_visita_soporte`, `vijor_visita_preventiva`); since 2026-11-10 the dispatcher sends that template outside the window (section "Real WhatsApp" below). Email is the guaranteed internal channel in real mode.

Consumers queue a `messages` row inside their transaction; the dispatcher (every second, `tick()`) sends through the adapter after commit and publishes `notificaciones.mensaje.enviado|fallido` (5 attempts). Templates are seeded from `src/domain/templates.ts` into `templates` (editable later from the ERP; an edited row always wins, an unedited one is upgraded to a newer `version`, D34). BullMQ calls (`visit-reminder`) go through `safely()` (`src/infrastructure/jobs.ts`): never awaited inside a transaction; a slow or absent Redis only logs.

## Real WhatsApp: the 24-hour window and Meta templates (2026-11-10)
With `WHATSAPP_MODE=real` the dispatcher decides per outbound WhatsApp before the adapter call (`src/domain/whatsapp.ts` `whatsappDelivery`, pure; `NotifyService.whatsappDeliveryOf` brings the data). `mercadeo_mensaje` keeps its own rule (D26 above); simulated mode is unchanged (everything is recorded as sent with the rendered text, so dev, the demos and the e2e suites see the same rows as before).

| Situation | What leaves |
|---|---|
| the number wrote to the business number in the last 24 h (an inbound row in `messages`: `direction in`, `from_addr` = the number, `at ≥ now − 24 h`) | the rendered free text of the row (`sendText`), as always |
| outside the window and the code has a `waTemplateName` | the Meta template (`sendTemplate`): the name, language **`es`** (`WA_TEMPLATE_LANGUAGE`, the only value; register the templates as "Español", never `es_MX`/`es_ES`), positional body parameters in the order the `{{x}}` placeholders appear in the **registered body** = `waTemplateBody ?? body` of the code definition in `TEMPLATES` (never the stored `templates` row, which only renders the free text) |
| outside the window and no `waTemplateName` (internal alerts, `ticket_abierto_suspendida`, `baja_confirmada`, the Phase-7 ops alerts) | nothing: the row goes `failed` with error **`fuera_de_ventana_sin_plantilla`** and `mensaje.fallido` is published at once (no retry, free text is never attempted; e-mail is the reliable internal channel) |
| `firma_otp` | **always** the AUTHENTICATION template `vijor_firma_otp`, inside or outside the window: body parameter = the code, plus the "copy code" button (`type button`, `sub_type url`, `index "0"`, the code as its text parameter — `WhatsappAdapter.sendTemplate(…, buttons)`). Meta fixes the text of that category; the `body` in code is only what simulated mode records |

**Parameters are sanitized for Meta** (`sanitizeTemplateParam`, applied by the decision and again by the adapter, idempotent): one line (a line break becomes " · ", or a plain space after a sentence end such as ".", ":" or "!"), tabs → spaces, runs of spaces collapsed, edge whitespace kept as **one** space (a segment variable glued to the previous word — `{{number}}{{periodText}}`, `{{number}}.{{hoursNote}}`, `{{number}}{{methodText}}`, `solicitud{{what}}` — keeps the space the free text has; a leading line break such as `summaryLine`'s becomes that space), **never empty** (an empty segment variable — `hoursNote`, `summaryLine`, `periodText`, `chargeText`, `methodText`, `nextText`, `refundText`, `what`… — goes as "—"), at most 1024 characters (cut with "…"). Consequence for the registration: **every `{{x}}` of the registered body must exist in Meta with the same count and order**; an empty segment variable reaches the customer as "—". No template has more than 10 parameters (`cotizacion_visita_extra` and `reporte_mensual` have 8, the most; the template test pins the limit).

**Four codes register a body different from the free text** (`TemplateDef.waTemplateBody`, code only, not seeded):
- `factura_emitida` and `reporte_mensual`: the same text **without `{{testNote}}`** (it never has a value in production): `vijor_factura_emitida` has 6 parameters (`company`, `number`, `periodText`, `total`, `link`, `chargeText`), `vijor_reporte_mensual` 8 (`company`, `periodLabel`, `ticketsResolved`, `slaText`, `visitsDone`, `link`, `expires`, `portalUrl`). The free text (simulated mode, the window) keeps the test note.
- `ticket_respuesta` (version 2): inside the window the reply itself goes out (`{{body}}` + signature, unchanged); outside it the fixed notice `Hola, {{name}}: tenemos una respuesta de {{agent}}, de Vijor Networks, a tu ticket {{number}}: «{{excerpt}}». Puedes contestar por este chat.` — `excerpt` = the first 120 characters of the reply on one line (`replyExcerpt`), never the whole reply; `HelpdeskNotifier.onTicketUpdated` now passes `name` (first contact of `account_rm`, else "cliente") and `excerpt` beside `body`/`agent`/`number`.
- `bienvenida_portal` (version 2): the free text (inside the window) and the e-mail keep the temporary password; the Meta template sends the user and the access link instead — `Hola, {{name}}: ya está listo tu acceso al portal del cliente de Vijor Networks. Usuario: {{email}}. Entra aquí: {{portalUrl}} / La contraseña temporal te la enviamos por correo; al entrar por primera vez te pediremos cambiarla. No compartas este mensaje.` The e-mail is always queued first (the WhatsApp copy needs the contact's e-mail), so the password never travels in a template parameter.

**Meta template names** (30 since Phase 8, language `es`, category UTILITY unless stated; bodies, variables and samples in the OneDrive inventory `Proyectos/vijor-erp/whatsapp-plantillas-meta-2026-11-10.md`; `templates.test.ts` pins the list):
- Phase 2: `vijor_lead_recibido`, `vijor_visita_confirmada`, `vijor_visita_recordatorio`, `vijor_cotizacion_enviada`, `vijor_contrato_para_firma`, `vijor_firma_otp` (**AUTHENTICATION**), `vijor_bienvenida_cliente`, `vijor_bienvenida_portal`.
- Phase 3: `vijor_ticket_abierto`, `vijor_ticket_mensaje_agregado`, `vijor_ticket_respuesta`, `vijor_ticket_resuelto`, `vijor_visita_soporte`, `vijor_visita_preventiva`.
- A1: `vijor_cotizacion_visita_extra`, `vijor_visita_extra_no_aceptada`, `vijor_contrato_firmado`, `vijor_contrato_por_vencer`, `vijor_incidente_seguridad`, `vijor_incidente_seguridad_recordatorio`.
- Phase 4: `vijor_medio_pago`, `vijor_factura_emitida`, `vijor_pago_recibido`, `vijor_cobro_fallido`, `vijor_factura_vencida`, `vijor_aviso_suspension`, `vijor_cuenta_suspendida`, `vijor_cuenta_reactivada`, `vijor_nota_credito`.
- Phase 5: `vijor_reporte_mensual` (v1; Phase 8 prepares `vijor_reporte_mensual_v2`, not shipped).
- A2 (2026-11-21, internal alerts of the customer-claim clock, to the team and — overdue — the owner `NOTIF_OWNER_WHATSAPP` / `NOTIF_OWNER_EMAIL`): `vijor_reclamo_por_vencer` (6 parameters: `claimNumber`, `number`, `company`, `stage`, `due`, `link`), `vijor_reclamo_vencido` (`claimNumber`, `number`, `company`, `due`, `link`). **To register and approve in Meta before go-live**; until then they fail outside the 24-hour window and the e-mail copy is the reliable one. Total 32.
- Retired in Phase 8 (they move to Vijor NetOps's own WhatsApp account): `vijor_enlace_caido`, `vijor_enlace_recuperado`, `vijor_enlace_recuperado_credito`.

Versions (D34): the Phase-2 WhatsApp rows moved to 2 (`contrato_para_firma` and `bienvenida_cliente` to 3) so the seed writes `wa_template_name` on an unedited row; `ticket_respuesta` to 2; no `body` or `subject` changed (the template fingerprint was re-pinned). Tests: `src/domain/whatsapp.test.ts` (window, decision, sanitation, parameter order, excerpt, OTP), `templates.test.ts` (names, versions, ≤ 10 parameters), `test/whatsapp-window.int.test.ts` (the window read from `messages`, the real-mode dispatch with stubbed adapters: template, text, `fuera_de_ventana_sin_plantilla`, OTP button).

## Inbound
`GET /api/v1/webhooks/whatsapp` (Meta handshake with `WHATSAPP_VERIFY_TOKEN`), `POST /api/v1/webhooks/whatsapp` (HMAC `X-Hub-Signature-256` with `WHATSAPP_APP_SECRET`, checked in real mode or whenever the secret is set; it fails closed: a missing, wrong or malformed header, anything but `sha256=` and 64 hex digits, is a 403 `bad signature` and never a 500; idempotent by Meta message id through `webhook_inbox`). A message is matched to a customer (`account_rm`, rules above) or an open lead (`lead_rm`), stored in its `conversation`, and published as `notificaciones.whatsapp.recibido` — mesa opens or updates the ticket for customers, ventas creates or updates the lead. Delivery statuses update the log.

## Adapters
`WHATSAPP_MODE` / `EMAIL_MODE` = `real | simulated`. **Simulated** (dev, test, and staging until the credentials arrive, brief §9) logs the message as sent without leaving the server (`sim-wa-*`, `sim-mail-*` provider ids); the ERP shows exactly what would have been sent. Real mode: Graph API text inside the 24-hour window and template messages outside it (section "Real WhatsApp"; `sendTemplate` sanitizes the parameters and sends the button components), SMTP through nodemailer (extra headers for mercadeo e-mails).

## API (Keycloak roles)
- `GET /messages?limit&ticketId&accountId&templateCode&direction` (admin, ventas, coordinador, tecnico): whole-query DTO, unknown parameters → 400; `ticketId` / `accountId` filter `correlation`; rows include `dedupeKey`. `?limit=8` keeps working. With `accountId` the read is recorded in the customer's access log (Phase 5).
- `GET /status` (admin, ventas, coordinador, tecnico) → `{ envName, whatsappMode, emailMode, internalWhatsapp, internalEmail, suppressions, accountantEmail, marketingReplyTo }` (Phase 6 adds the suppression count and two booleans, never an address); the demo and the e2e suites abort unless both modes are `simulated` (N30).
- `GET /conversations?limit`, `POST /dispatch` (admin).
- Dev/test only (`@Public`, 403 `dev_only` elsewhere): `POST /dev/whatsapp/inbound { from, text, name? }`.
- Dev/test only, role `admin` (Phase 6, B2): `GET /dev/outbox?subject=&since=&limit≤200` — newest outbox rows of the allow-list `DEV_OUTBOX_SUBJECTS` (`notificaciones.preferencia.cambiada.v1`, `.whatsapp.recibido.v1`, `.mensaje.enviado.v1`, `.mensaje.fallido.v1`); any other subject answers `[]`; 403 `dev_only` outside dev|test.
- Phase 7: `POST /ops/alerts` (`@Public`, Bearer `OPS_ALERT_WEBHOOK_SECRET` compared in constant time; checked before the body) — secret unset or shorter than 32 characters → 503 `alertas_no_configuradas`; missing or wrong → 401 `no_autorizado`; body not an Alertmanager webhook v4 with 1–100 alerts → 400; else 202 `{ queued, deduplicated, ignored }`. Internal network only: the edge never routes it.
- Phase 7: `GET /metrics` (kit, outside `/api`, public, never routed by the edge).

## Metrics
Besides the kit built-ins: `vijor_messages_failed_24h{channel}` (outbound rows `failed` in the last 24 h, both channels always present), `vijor_messages_queued_oldest_age_seconds` (oldest outbound row still `queued`, 0 when none) — `src/infrastructure/metrics.ts`, cheap queries on `messages_status_idx` — and the counter `vijor_ops_alerts_received_total{status}` (alerts received by the webhook, `firing` / `resolved`). Tested by `test/metrics.int.test.ts`.

## Environment (`.env.example`)
Phase 3 adds `NOTIF_INTERNAL_WHATSAPP` (dev `50769990000`), `NOTIF_INTERNAL_EMAIL` (dev `soporte@vijor.test`) and `ERP_URL` (default `http://localhost:3101`). Phase 6 adds `NOTIF_ACCOUNTANT_EMAIL` (dev `contador@vijor.test`) and `NOTIF_MARKETING_REPLY_TO` (empty = `NOTIF_INTERNAL_EMAIL`). Phase 7 adds `OPS_ALERT_WEBHOOK_SECRET` (empty → the webhook answers 503; ≥ 32 characters; the dev `.env` gets a random 64-hex value; staging/prod: the same value goes into Alertmanager's credentials file). Phase 7 adds no migration. Phase 8 adds no variable.

## Data
Migrations: `0000_*` (Phase 2), `0001_*` (Phase 3: `messages.dedupe_key` + unique index `messages_dedupe_uq`, table `settings`). Phase 4 adds none (templates are seeded rows; the cutover is a `settings` row). Phase 5 adds none either. Phase 6: `0002_*` with table `marketing_suppressions` (primary key tenant + channel + address). Phase 8 adds none (retirement is a seed `UPDATE`).

## Run
```
cp .env.example .env    # set REDIS_URL (reminders) — simulated modes need nothing else
pnpm --filter @vijor/notificaciones db:generate
pnpm --filter @vijor/notificaciones dev    # http://localhost:3015/api/v1/docs
pnpm --filter @vijor/notificaciones test   # stop the running service first (the tests share the dev database)
```
