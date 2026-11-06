# Events catalogue (v1)

The shared vocabulary of the system. Implemented as Zod schemas in `packages/events`; every event is wrapped in the envelope below. Subjects are `<module>.<entity>.<event>.v1`; a breaking payload change bumps the version (`.v2`) and the old subject keeps being published for one release (ADR-0003).

## Envelope

```ts
{
  id: string;            // uuid v7 — also the NATS Nats-Msg-Id (dedup) and the inbox key
  type: string;          // "ventas.lead.creado"
  version: 1;
  occurredAt: string;    // ISO-8601, UTC
  tenantId: "vijor";
  producer: string;      // "ventas"
  correlationId: string; // follows one business flow end to end (lead → contract → invoice)
  causationId?: string;  // the event that caused this one
  actor?: { kind: "user" | "system" | "webhook"; id?: string };
  payload: T;            // the schema below
}
```

Money is `{ amount: string (decimal, 2 dp), currency: "USD" }`. Dates are ISO strings. IDs are UUIDs. Every payload carries the ids needed to act **without calling another module**.

## catalogo

| Subject | Payload (key fields) | Consumers | When |
|---|---|---|---|
| `catalogo.plan.actualizado` | planCode, type (soporte/internet), name, price, maxUsers, visitsIncluded, recommended, active, effectiveFrom | ventas, facturacion, web (revalidate) | plan or price saved |
| `catalogo.addon.actualizado` | addonCode (usuario_adicional), price | facturacion, web | add-on saved |
| `catalogo.promocion.actualizada` | promoCode, kind (instalacion_gratis), cap, used, startsAt, endsAt, active | web, ventas | promo saved or counter moved |
| `catalogo.promocion.agotada` | promoCode, exhaustedAt | web, ventas | used ≥ cap or endsAt passed |
| `catalogo.regla_descuento.actualizada` | ruleCode (combo_internet, sla_credit), kind, percent, conditions | facturacion | rule saved |
| `catalogo.flag.cambiado` | flagKey, implemented, module | web (revalidate) | content flag toggled |
| `catalogo.producto.actualizado` | slug, category, name, active | web (revalidate /catalogo) | equipment catalogue item saved (Phase 1) |

## ventas

| Subject | Payload | Consumers | When |
|---|---|---|---|
| `ventas.lead.creado` | leadId, source (web/whatsapp/email/manual), channel, contact {name, phone, email}, company, need (internet/soporte/combo/otros), attribution {utm*, referrer, campaignId?}, consent | mercadeo, notificaciones, reportes | lead stored |
| `ventas.lead.actualizado` | leadId, stage, ownerId | mercadeo, reportes | pipeline move |
| `ventas.visita.solicitada` | visitRequestId, leadId, wantedAt?, address, kind (prevventa) | mesa | web/ERP asks for the free visit |
| `ventas.visita.cancelada` | visitRequestId, visitId?, reason | mesa, notificaciones | lead cancels |
| `ventas.cotizacion.enviada` | quoteId, leadId, lines[{code, qty, unitPrice}], total, validUntil, pdfKey | notificaciones, reportes | quote sent |
| `ventas.contrato.firmado` | contractId, leadId, account {company, ruc, contacts[], sites[]}, planCode, users, termMonths (12), startAt, promoCode?, internet {planCode, sites[]}?, pdfKey, ndaKey, signature {method, at, ip} | clientes, notificaciones, reportes | digital signature completed |
| `ventas.promocion.consumida` | promoCode, contractId | catalogo | contract signed with a promo |
| `ventas.cotizacion_extra.creada` | quoteId, accountId, ticketId, reason (visita_extra) | notificaciones | extra visit quoted automatically |

## clientes (source of truth)

| Subject | Payload | Consumers | When |
|---|---|---|---|
| `clientes.cuenta.creada` | accountId, company, ruc, contacts[], sites[], keycloakUserIds[] | facturacion, mesa, monitoreo, notificaciones, reportes | first contract signed |
| `clientes.contrato.activado` | accountId, contractId, kind (soporte/internet), planCode, users, visitsIncluded, slaPolicy {responseMin, onsiteNextBusinessDay}, startAt, endAt, autoRenew | facturacion, mesa, monitoreo, reportes | contract starts |
| `clientes.usuarios.actualizados` | accountId, contractId, users, source (rmm_count/manual), period | facturacion, reportes | RMM monthly count accepted |
| `clientes.contrato.por_vencer` | accountId, contractId, endAt, daysLeft (60) | notificaciones, facturacion | 60 days before end |
| `clientes.contrato.renovado` | accountId, contractId, newEndAt | facturacion, notificaciones | auto-renewal |
| `clientes.contrato.cancelado` | accountId, contractId, kind, cancelledAt, effectiveAt, withinGuarantee (bool) | facturacion, mesa, monitoreo, notificaciones, reportes | cancellation recorded |
| `clientes.cuenta.suspendida` / `reactivada` | accountId, reason | mesa, monitoreo, notificaciones | mirrors billing status |

## mesa

| Subject | Payload | Consumers | When |
|---|---|---|---|
| `mesa.visita.confirmada` | visitId, visitRequestId?, ticketId?, accountId?, leadId?, at, durationMin, technicianId, address | ventas, notificaciones, reportes | slot reserved |
| `mesa.visita.rechazada` | visitRequestId, reason (sin_cupo) | ventas, notificaciones | no slot available |
| `mesa.agenda.cupos` | kind (preventa), from, to, generatedAt, slots[{startAt, durationMin, technicianId}] | ventas (SLOT_RM for the public booking calendar) | free pre-sale slots changed or periodic snapshot (Phase 1) |
| `mesa.visita.checkin` / `checkout` | visitId, technicianId, at, geo | reportes, facturacion (billable extras) | PWA action |
| `mesa.visita.sin_checkin` | visitId, expectedAt | notificaciones | 15 min after start, no check-in |
| `mesa.visita_extra.requerida` | accountId, contractId, period, visitsUsed, visitsIncluded, ticketId | ventas | quota exceeded |
| `mesa.ticket.creado` | ticketId, number, accountId?, leadId?, channel (whatsapp/email/portal/rmm/manual/monitor), kind, priority, subject, slaResponseDueAt, slaResolutionDueAt | notificaciones, reportes | ticket opened |
| `mesa.ticket.actualizado` | ticketId, status, assigneeId?, note? | notificaciones, reportes | state change |
| `mesa.ticket.resuelto` / `cerrado` | ticketId, resolvedAt, resolutionCode, firstResponseAt | notificaciones, reportes | lifecycle |
| `mesa.sla.escalado` | ticketId, level (60/90), escalatedTo | notificaciones | timer fired |
| `mesa.sla.incumplido` | ticketId, accountId, contractId, kind (respuesta/sitio), dueAt, breachedAt | facturacion, notificaciones, reportes | breach detected |
| `mesa.equipo.inventariado` | accountId, equipment[{assetId, type, hostname, serial}] | reportes | inventory synced |

## monitoreo

| Subject | Payload | Consumers | When |
|---|---|---|---|
| `monitoreo.alerta.critica` | alertId (RMM id), accountId, agentId, hostname, kind, message, at | mesa | RMM webhook (idempotent) |
| `monitoreo.alerta.resuelta` | alertId, resolvedAt | mesa | RMM webhook |
| `monitoreo.conteo_equipos.mensual` | accountId, period (YYYY-MM), count, agents[] | clientes, reportes | day 1 job |
| `monitoreo.respaldo.fallido` | accountId, agentId, hostname, lastOkAt | mesa | backup check |
| `monitoreo.respaldo.estado` | accountId, period, devices[{hostname, lastOkAt, ok}] | reportes | daily |
| `monitoreo.enlace.caido` / `recuperado` | accountId, siteId, target, at, downtimeMin? | mesa, notificaciones, reportes | link monitor |
| `monitoreo.parche.aplicado` | accountId, agentId, patches, at | reportes | RMM |
| `monitoreo.inventario.actualizado` | accountId, equipment[] | mesa, reportes | RMM sync |
| `monitoreo.acceso.registrado` | accountId, agentId, technicianId, at, action | reportes (portal access log) | RMM remote session |

## notificaciones

| Subject | Payload | Consumers | When |
|---|---|---|---|
| `notificaciones.whatsapp.recibido` | messageId (Meta id), from, waId, text/media, conversationId, matchedAccountId?, matchedLeadId? | mesa, ventas | inbound webhook (idempotent) |
| `notificaciones.mensaje.enviado` | messageId, channel, to, templateCode, correlation {ticketId?, invoiceId?, leadId?} | reportes | provider accepted |
| `notificaciones.mensaje.fallido` | messageId, channel, to, error | mesa (open ticket if customer-facing) | provider rejected |

## facturacion

| Subject | Payload | Consumers | When |
|---|---|---|---|
| `facturacion.suscripcion.creada` / `actualizada` | subscriptionId, accountId, contractId, planCode, users, extraUsers, comboDiscount, billingDay, status | reportes | lifecycle |
| `facturacion.factura.emitida` | invoiceId, number, accountId, period, lines[], subtotal, itbms, total, dueAt, pdfKey, guaranteeEligible | contabilidad, notificaciones, reportes | invoice issued |
| `facturacion.factura_electronica.emitida` | invoiceId, cufe, pacStatus, xmlKey | contabilidad, notificaciones | PAC accepted |
| `facturacion.factura.pagada` | invoiceId, paymentId, method, paidAt, amount | contabilidad, notificaciones, reportes | gateway webhook |
| `facturacion.cobro.fallido` | invoiceId, attempt, nextRetryAt, reason | notificaciones | charge failed |
| `facturacion.factura.vencida` | invoiceId, daysOverdue (3/7/15) | notificaciones | dunning step |
| `facturacion.cuenta.suspendida` / `reactivada` | accountId, reason, at | clientes, mesa, monitoreo, notificaciones | dunning end / payment |
| `facturacion.nota_credito.emitida` | creditNoteId, invoiceId, amount, reason (garantia/sla/ajuste) | contabilidad, notificaciones, reportes | credit note |
| `facturacion.garantia.aplicada` | accountId, invoiceId, creditNoteId | reportes | guarantee used |

## contabilidad · mercadeo · reportes

| Subject | Payload | Consumers | When |
|---|---|---|---|
| `contabilidad.asiento.creado` | entryId, sourceEventId, lines[{account, debit, credit}] | reportes | from billing events (idempotent by sourceEventId) |
| `contabilidad.exportacion.generada` | exportId, period, fileKey, format | notificaciones | monthly |
| `mercadeo.secuencia.paso_debido` | enrollmentId, leadId, step, channel, templateCode | notificaciones | scheduler |
| `mercadeo.lead.atribuido` | leadId, campaignId, source | reportes | attribution resolved |
| `reportes.mensual.generado` | reportId, accountId, period, pdfKey | notificaciones | day 1 |

## Inbound webhooks (not events, but the same idempotency rule)

| Source | Endpoint | Idempotency key | Becomes |
|---|---|---|---|
| Tactical RMM | `monitoreo` `/api/v1/webhooks/rmm` | RMM alert/event id | `monitoreo.*` |
| WhatsApp Cloud API | `notificaciones` `/api/v1/webhooks/whatsapp` | Meta message id | `notificaciones.whatsapp.recibido` |
| Payment gateway | `facturacion` `/api/v1/webhooks/pagos/:gateway` | gateway event id | `facturacion.factura.pagada` / `cobro.fallido` |
| PAC | `facturacion` `/api/v1/webhooks/pac` | document id | `facturacion.factura_electronica.emitida` |
| Grafana alerting | `notificaciones` `/api/v1/webhooks/grafana` | alert fingerprint + startsAt | WhatsApp/email to the administrator |
