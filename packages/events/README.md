# @vijor/events

The only shared business vocabulary between modules: every event's subject, version and payload as a Zod schema (ADR-0003, `docs/events-catalog.md`).

```ts
import { PlanActualizado, streamNameFor } from "@vijor/events";
PlanActualizado.subject   // "catalogo.plan.actualizado.v1"
PlanActualizado.schema    // full envelope (id, type, version, occurredAt, tenantId, producer, correlationId, actor?, payload)
PlanActualizado.payload   // payload schema only
streamNameFor("catalogo") // "VIJOR_CATALOGO"
```

Rules: subject `<module>.<entity>.<event>.v<N>` (the `type` regex forbids digits and hyphens: carry a level or a count in the payload, never in the subject); a breaking payload change is a new `v<N+1>` kept alongside the old one for one release; money is `moneySchema` = `{ amount: "<decimal string with 2 dp>", currency: "USD" }`, never a float and never a bare string (producers wrap with one `usd(x)` helper, consumers read `.amount`); dates are ISO-8601 with offset.

Files: one per producing module (`catalogo.ts`, `ventas.ts`, `clientes.ts`, `mesa.ts`, `notificaciones.ts`, `facturacion.ts`, `reportes.ts`, `contabilidad.ts`, `mercadeo.ts`, `integraciones.ts`; `monitoreo.ts` was deleted in Phase 8); `common.ts` holds vocabulary shared by several producers (`equipmentTypeSchema`, used by `mesa.ts`; the Phase-5 access-log payload `customerDataAccessSchema`, also used by `integraciones.ts`); `ventas.ts` imports no other module file, and `mercadeo.ts` imports only `channelSchema` from `notificaciones.ts` (which never imports `mercadeo.ts`: no cycle); `integraciones.ts` imports only `common.ts` and `envelope.ts`; `index.ts` exposes `ALL_EVENTS` (52 events after Phase 3, 55 after Amendment A1, 66 after Phase 4, 74 after Phase 5, 80 after Phase 6, **74 after Phase 8**) and `EVENTS_BY_SUBJECT` for tooling and tests.

> **Phase 8 (ADR-0016).** The Phase 3–6 sections below are history: every `monitoreo.*` subject they list was removed in Phase 8 and its consumers were rewritten (see "Phase 8 events"). The `events.test.ts` historic count checks count the catalogue without monitoreo. `EventMeta` (correlation and causation of the envelope a consumer handles) is a service-local type, not exported here.

## Evolving a v1 payload: additive optional fields only

A consumer validates every message with the published schema; a mismatch goes to the DLQ without retry. So a v1 payload only ever gains **optional** fields (`z.object` strips unknown keys, so older consumers ignore them). Renaming a field, removing one, making an optional field required or narrowing an enum is a new version `.v<N+1>`, published beside v1 for one release. Producers spread optional fields (`...(x ? { x } : {})`) and never assign `undefined` (`exactOptionalPropertyTypes`). `events.test.ts` keeps Phase-2 payloads of `mesa.visita.confirmada.v1` and `clientes.contrato.activado.v1` parsing.

## Phase 3 events

| Subject | Producer → Phase-3 consumers | Notes |
|---|---|---|
| `mesa.visita.confirmada.v1` *(additive)* | mesa → ventas, notificaciones | + `kind`, `ticketNumber`, `siteId`, `siteName`, `customerWhatsapp`, `contactName`, `billableExtra`; ventas ignores events without `visitRequestId` |
| `mesa.ticket.creado.v1` | mesa → notificaciones | `number` = `TK-YYYY-NNNN`; `notifyCustomer` gates the customer acknowledgement |
| `mesa.ticket.actualizado.v1` | mesa → notificaciones | `change` ∈ estado, asignacion, clasificacion, respuesta, mensaje_cliente, reapertura; internal notes emit nothing |
| `mesa.ticket.resuelto.v1` | mesa → notificaciones | SLA outcome; only `customerSummary` reaches the customer |
| `mesa.ticket.cerrado.v1` | mesa → notificaciones | final state |
| `mesa.sla.escalado.v1` | mesa → notificaciones | `level` (business minutes) in the payload, `simulated` |
| `mesa.sla.incumplido.v1` | mesa → notificaciones (facturación in Phase 4) | requires `accountId` and `contractId`; once per ticket and kind (`respuesta`, `sitio`) |
| `mesa.visita.checkin.v1`, `mesa.visita.checkout.v1` | mesa → — | device time corrected to the server clock (`at`), raw `deviceAt` and `receivedAt` kept |
| `mesa.visita.sin_checkin.v1` | mesa → notificaciones | support or preventive visit without check-in after `graceMin` |
| `mesa.visita_extra.requerida.v1` | mesa → — (Phase 4) | visit beyond the included visits of the month |
| `mesa.equipo.inventariado.v1` | mesa → — | changed items only |
| `monitoreo.alerta.critica.v1`, `monitoreo.alerta.resuelta.v1` | monitoreo → mesa | critical RMM alerts of active accounts only |
| `monitoreo.respaldo.fallido.v1` | monitoreo → mesa | same `ticketId` while the failure lasts |
| `monitoreo.respaldo.estado.v1` | monitoreo → — | daily, input of the monthly report |
| `monitoreo.enlace.caido.v1`, `monitoreo.enlace.recuperado.v1` | monitoreo → mesa, notificaciones | `reopened` (flap within the window): no new notice, no new carrier claim |
| `monitoreo.inventario.actualizado.v1` | monitoreo → mesa | mesa upserts equipment with source `rmm` |
| `monitoreo.conteo_equipos.mensual.v1` | monitoreo → clientes | billable devices of the month |
| `monitoreo.sondeo.estado.v1` | monitoreo → notificaciones | the probe control target is blind (`ok: false`) or answers again (`ok: true`) |
| `monitoreo.parche.aplicado.v1`, `monitoreo.acceso.registrado.v1` | monitoreo (real RMM adapter only) → — | not produced in simulated mode |
| `clientes.contrato.activado.v1` *(additive)* | clientes → + mesa, + monitoreo | + `number`, `planName`, `sites` (site names of an internet contract) |
| `clientes.cuenta.actualizada.v1` | clientes → mesa, monitoreo, notificaciones | account snapshot (status, contacts without credentials, sites, contracts); on republish, status change or a new contract; nobody sends a welcome on it |
| `clientes.usuarios.actualizados.v1` | clientes → — (Phase 4) | device count above the contracted users |

## Amendment A1 events (market-study corrections, 2026-11-07)

### The three additive rules

1. A v1 payload only gains **optional** fields.
2. An added enum value, or an optional field whose presence changes what a consumer does, is deployed **consumer first**: an added enum value is breaking for consumers on the old build (an old consumer dead-letters an unknown enum value, `packages/service-kit/src/events/consumer.ts`), so deploy consumers first.
3. A new subject reaches a consumer only after its durable filter includes it, and a growing filter never replays — so the consumer is deployed before the producer emits, and every new chain has a back-fill path (the mesa extra-visit republish, `POST /api/v1/admin/extra-visits/republish`).

Deploy order (D38): events → catalogo (migration, no seed) → notificaciones + clientes → mesa → ventas → catalogo seed → mesa extra-visit republish → monitoreo → apps.

### New and widened subjects

Event count 52 → **55** (mesa 14 → 16, ventas 10 → 11). New shared symbols: `SECURITY_CONTACT_ROLE` (`common.ts`, "Seguridad y datos personales", the role of the optional contact that receives security notices), `addonBillingSchema`, `priceTermsSchema` / `PriceTerms`, `quoteKindSchema`, `extraVisitRefSchema`, `extraVisitVoidReasonSchema`, `securityStageSchema`, `personalDataSchema`.

| Subject | Producer → A1 consumers | A1 change |
|---|---|---|
| `mesa.incidente_seguridad.aviso.v1` *(new)* | mesa → notificaciones | stage of the 72-h clock of a confirmed security incident: `confirmado`, `recordatorio_24h`, `recordatorio_48h`, `alerta_66h`, `vencido`; `hoursLeft` never negative; never an SLA breach or credit |
| `mesa.visita_extra.anulada.v1` *(new)* | mesa → ventas, notificaciones | billable extra visit not done: `reason` ∈ cancelada, no_show, rechazada, sin_aceptar; ventas voids its quote, notificaciones tells the customer on `sin_aceptar` |
| `ventas.visita_extra.rechazada.v1` *(new)* | ventas → mesa | the customer declined the extra-visit quote; mesa cancels the visit |
| `mesa.ticket.creado.v1` *(enum + additive)* | mesa → notificaciones | `kind` may be `incidente_seguridad`; + `classification.suspectedSecurity` (internal triage hint) |
| `mesa.ticket.actualizado.v1` *(enum + additive)* | mesa → notificaciones | `kind` may be `incidente_seguridad`; + `suspectedSecurity` on the first matching customer message |
| `mesa.ticket.resuelto.v1`, `mesa.sla.incumplido.v1` *(enum)* | mesa → notificaciones | `kind` / `ticketKind` may be `incidente_seguridad` (Phase 4 treats it like `incidente`) |
| `mesa.visita_extra.requerida.v1` *(additive)* | mesa → + ventas | + `ticketNumber`; ventas quotes the extra visit automatically |
| `ventas.cotizacion.enviada.v1` *(additive)* | ventas → notificaciones, + mesa | + `kind` (`plan` / `visita_extra`), `extraVisit`; for `visita_extra` `validUntil` is the acceptance deadline |
| `ventas.cotizacion.aceptada.v1` *(additive)* | ventas → + mesa | + `kind`, `accountId`, `extraVisit`, `total` |
| `ventas.contrato.firmado.v1` *(additive)* | ventas → clientes, + notificaciones | + `signature.{signerRole, authorityDeclared, remoteAccessAuthorized, phoneVerified, userAgent, signedPdfSha256}`, `link`, `templateVersion`, `priceTerms`; the signer's ID number is never carried (stripped by the schema, Ley 81) |
| `catalogo.addon.actualizado.v1` *(additive)* | catalogo → ventas | + `billing` (`mensual` / `unico`, absent = `mensual`), `effectiveFrom` |
| `clientes.contrato.por_vencer.v1` *(additive)* | clientes → + notificaciones | + `number`, `kind`, `termMonths`, `autoRenew`; renewal notice once per contract number |
| `monitoreo.enlace.caido.v1` *(additive)* | monitoreo → mesa, notificaciones | + `carrier.accountRef` |
| `monitoreo.enlace.recuperado.v1` *(additive)* | monitoreo → mesa, notificaciones | + `siteAddress`, `company`, `carrier`, `carrierClaimNumber`, `creditClaim.thresholdMin` (outage above `LINK_CREDIT_CLAIM_MIN_DOWNTIME_MIN`: notificaciones asks the carrier for the prorated credit) |

`events.test.ts` keeps one `A1_SAMPLES` payload per A1 subject (apart from the Phase-3 `SAMPLES`), the A1 negatives, and the pre-A1 payloads of every widened subject parsing and round-tripping unchanged.

## Phase 4 events (facturación + cobros)

Event count 55 → **66**: catalogo 7 + ventas 11 + clientes 7 + mesa 16 + monitoreo 11 + notificaciones 3 + **facturacion 11** (stream `VIJOR_FACTURACION`). **No enum value is added to an existing enum** in Phase 4: every change to an existing subject is an optional field, and the new enums (`invoiceKindSchema`, `invoiceLineSourceSchema`, `gatewaySchema`, `paymentChannelSchema`, `chargeModeSchema` = `automatico | manual`, `creditNoteReasonSchema` incl. `credito_sla`, `refundStatusSchema`, `contractExitSchema`) are new. There is no line source for a carrier charge: Conecta is IT management of the customer's own link, never internet resale. Yappy is a payment channel on the invoice page, never an automatic method (`chargeModeSchema` has no `solicitud`).

| Subject | Producer → consumers (durable) | Notes |
|---|---|---|
| `facturacion.factura.emitida.v1` | facturacion → notificaciones (`notificaciones-on-facturacion`); later contabilidad, reportes | authorized by the PAC (`cufe`, `pacSimulated`), PDF stored; `number` = `FAC-YYYY-NNNNNN`; `dueDate` = Panamá date shown to people; `charge.mode` `automatico` (card/ACH on file) or `manual`; negative lines = combo / SLA credit |
| `facturacion.factura.pagada.v1` | facturacion → notificaciones | balance reached 0.00; partial payments emit nothing here |
| `facturacion.cobro.fallido.v1` | facturacion → notificaciones | automatic attempt rejected; `final` = no more attempts with that method |
| `facturacion.factura.vencida.v1` | facturacion → notificaciones | `daysOverdue` 3, 7 or 15; at 15 with `serviceInForce` the contract's prior notice (`suspensionAt`), without service a reminder + internal `cobro_sin_servicio`, never a suspension |
| `facturacion.cuenta.suspendida.v1` | facturacion → clientes (`clientes-on-facturacion`), notificaciones | `reason` `mora`; clientes sets `suspendido`, mesa and monitoreo honour the account status |
| `facturacion.cuenta.reactivada.v1` | facturacion → clientes, notificaciones | `reason` `pago` or `manual` |
| `facturacion.nota_credito.emitida.v1` | facturacion → notificaciones | `NC-YYYY-NNNNNN`; `reason` garantia, terminacion, ajuste, credito_sla; optional `refund` |
| `facturacion.medio_pago.solicitado.v1` | facturacion → notificaciones | tokenized site page to register a card or ACH method |
| `facturacion.documento_fiscal.rechazado.v1` | facturacion → notificaciones (internal) | PAC rejection (`retryable` false) or 3 technical failures (`retryable` true) |
| `facturacion.pago.registrado.v1` | facturacion → none now (Phase 6 contabilidad) | every approved payment, partial or total, incl. `retencion`; `feeEstimated`, `itbmsWithheld`, `balanceAfter`; no customer message |
| `facturacion.reembolso.procesado.v1` | facturacion → notificaciones (internal `reembolso_fallido` only when `rechazado`) | final refund outcome: aprobado, rechazado, manual |

Widened subjects (optional fields only, v1 kept):

| Subject | Phase-4 fields | Consumer |
|---|---|---|
| `clientes.contrato.activado.v1` | + `priceTerms` (the signed snapshot, `priceTermsSchema`), `termMonths`, `templateVersion`, `signedMonthlyTotal` (money) | facturacion (`facturacion-on-clientes`) bills only from this snapshot, never from the catalogue |
| `clientes.contrato.cancelado.v1` | + `exit` (`contractExitSchema`), `renewedCount`, `number` | facturacion (guarantee, termination) |
| `ventas.cotizacion.enviada.v1`, `ventas.cotizacion.aceptada.v1` | + `extraVisit.unitPrice` (money, before ITBMS: the accepted extra-visit price) | facturacion (`facturacion-on-ventas`) |
| `notificaciones.*` `correlation` (`correlationRefsSchema`) | + `creditNoteId`, `setupId`, `paymentId`, `suspensionId` (UUIDs) | notificaciones keeps them through `NotifyService.queue` |

facturacion also consumes, unchanged: `clientes.contrato.renovado`, `clientes.cuenta.creada`, `clientes.cuenta.actualizada`, `clientes.usuarios.actualizados` (billed users = max(plan users, counted)), `mesa.sla.incumplido` (simulated ones ignored), `mesa.visita.checkout` (`billableExtra: true` only), `mesa.visita_extra.anulada`, `catalogo.regla_descuento.actualizada` (informational read model) and `notificaciones.mensaje.enviado` (`aviso_suspension` only). `events.test.ts` keeps one `P4_SAMPLES` payload per new subject, the Phase-4 negatives (bare-string money, `chargeMode "solicitud"`, `gateway "efectivo"`, …) and the old payloads of every widened subject round-tripping.

## Phase 5 events (portal del cliente + reportes; ADR-0013)

Event count 66 → **74**: catalogo 7 + ventas 11 + clientes **9** + mesa **17** + monitoreo **12** + notificaciones **4** + facturacion **12** + **reportes 2** (stream `VIJOR_REPORTES`). No enum value is added to an existing enum; the new enums live in `common.ts` (`accessActorKindSchema`, `accessAppSchema`, `customerDataResourceSchema` — 19 resources incl. `mensajes`, `visita`, `sla` — `accessActionSchema`) and `clientes.ts` (`m365ActionSchema` = `alta | baja`, `m365ChangeStatusSchema` = `aplicado | fallido`).

| Subject | Producer → consumers (durable) | Notes |
|---|---|---|
| `clientes.consulta.registrada.v1` | clientes (kit `OutboxAccessSink`) → reportes (`reportes-on-clientes`) | payload `customerDataAccessSchema`: who (`actor` kind staff/cliente/sistema, app erp/portal/tecnico/api), which account, which resource, `consulta`/`descarga`/`cambio`; throttled 10 min per actor+account+resource+id+action |
| `mesa.consulta.registrada.v1` | mesa → reportes (`reportes-on-mesa`) | same payload (tickets, equipment, visits, SLA) |
| `facturacion.consulta.registrada.v1` | facturacion → reportes (`reportes-on-facturacion`) | same payload (invoices, credit notes, payment method) |
| `monitoreo.consulta.registrada.v1` | monitoreo → reportes (`reportes-on-monitoreo`) | same payload (agents, backups, links); remote sessions stay `monitoreo.acceso.registrado` |
| `notificaciones.consulta.registrada.v1` | notificaciones → reportes (`reportes-on-notificaciones`) | staff read the account's messages (`GET /messages?accountId=`) |
| `clientes.microsoft.usuario_cambiado.v1` | clientes → mesa (`mesa-on-clientes`, filter added), reportes | Microsoft 365 alta (create) or baja (block) through the Graph adapter, `aplicado` or `fallido` (+ `errorCode`); `ticketId` pre-allocated by clientes; `licensedUsers`/`enabledUsers` after the change; `simulated`; **never a password** (an extra `password` key is stripped by the schema) |
| `reportes.reporte_mensual.generado.v1` | reportes → notificaciones (`notificaciones-on-reportes`, cutover `REPORTES_EVENTS_SINCE`) | one per account and period (`YYYY-MM`, previous Panamá month); `summary` = `reportSummarySchema` (tickets, `slaMetPercent`, visits, `onsiteOnTimePercent`, alerts, outages, `backupOkPercent`, devices, invoices, `balanceDue` and `overdueBalance` as money, `m365LicensedUsers`, `vijorAccesses`); tokenized `link` + `portalUrl`; `late`, `testData` |
| `reportes.reporte_mensual.fallido.v1` | reportes → notificaciones (internal `reporte_mensual_fallido`) | after `REPORT_MAX_ATTEMPTS` |

Widened (optional fields only, v1 kept): `facturacion.nota_credito.emitida.v1` + `invoiceBalanceAfter` (money; the credited invoice's balance after the note — reportes uses it, never derives a balance); `notificaciones.*` `correlation` + `reportId` (reportes matches the report's delivery by it). `monitoreo.acceso.registrado.v1` keeps its payload; its description now says the dev simulator also produces it and reportes shows it in the portal access log.

Deploy order (consumer first): events → clientes, mesa, facturacion, monitoreo, notificaciones (producers of `consulta.registrada`; mesa also consumes the M365 event) → reportes (new durables replay their streams once; every handler is an idempotent read-model upsert) → notificaciones' `reportes` durable (cutover, never re-sends on replay) → apps. `events.test.ts` checks 74 events and the per-module counts, one shared sample builder for the five `consulta.registrada` events, the negatives (resource `contraseña`, app `web`, missing `accountId`, a 63-char `sha256`, a bare-string `balanceDue`, `slaMetPercent` 101, a missing `overdueBalance`) and that every Phase-3, A1 and Phase-4 sample still parses.

## Phase 6 events (contabilidad + mercadeo; ADR-0014)

Event count 74 → **80**: catalogo 7 + ventas 11 + clientes 9 + mesa 17 + monitoreo 12 + notificaciones **5** + facturacion 12 + reportes 2 + **contabilidad 3** (stream `VIJOR_CONTABILIDAD`) + **mercadeo 2** (stream `VIJOR_MERCADEO`). No enum value is added to an existing enum; the new enums are new schemas: `clickIdKindSchema` (`gclid | fbclid | msclkid`), `accountingSourceKindSchema`, `pendingEntryCodeSchema` (incl. `factura_desconocida`), `marketingPurposeSchema` (`seguimiento | promocional`), `consentStatusSchema` (`aceptado | baja`), `consentSourceSchema` (`staff | whatsapp_palabra | enlace_correo`). Accounting entries themselves are not events.

| Subject | Producer → consumers (durable) | Notes |
|---|---|---|
| `contabilidad.asiento.pendiente.v1` | contabilidad → notificaciones (`notificaciones-on-contabilidad`, cutover `contabilidad_events_since`) | a billing document could not be posted (`code` rol_sin_cuenta, datos_invalidos, descuadre, documento_simulado, factura_desconocida); once per document; staff + accountant alert |
| `contabilidad.periodo.cerrado.v1` | contabilidad → notificaciones | month locked; `entries`, `debit`/`credit` as money, `closeCount`; e-mail to the accountant |
| `contabilidad.periodo.reabierto.v1` | contabilidad → notificaciones | admin exception; `reason` 10–500 characters |
| `mercadeo.mensaje.solicitado.v1` | mercadeo → notificaciones (`notificaciones-on-mercadeo`, cutover `mercadeo_events_since`) | already rendered; `purpose` seguimiento/promocional; optional Meta `waTemplate` (`name` = `[a-z0-9_]`), e-mail `unsubscribeUrl`; the outcome comes back as `mensaje.enviado|fallido` with `correlation.sendId` |
| `mercadeo.consentimiento.cambiado.v1` | mercadeo → notificaciones (always applied, never skipped by the cutover) | opt-in (staff, with evidence) or opt-out (link or staff); notificaciones keeps its suppression list for mercadeo messages only |
| `notificaciones.preferencia.cambiada.v1` | notificaciones → mercadeo (`mercadeo-on-notificaciones`) | inbound WhatsApp whose whole text is BAJA or STOP; `optOut: true`; required `forwardedToSupport` (true = a customer account's number: `whatsapp.recibido` is also published and mesa handles the ticket) |

Widened (optional fields only, v1 kept): `ventas.lead.creado.v1` `attribution` + `clickIdKind` (the kind only, never the click id value), `at`, `firstTouch` (`touchSchema`: the first visit from first-party storage; the flat fields stay the last non-direct touch); `notificaciones.*` `correlation` + `sendId` (mercadeo matches a marketing message's outcome). New exported types: `Touch`, `Attribution`, `AccountingSourceKind`, `PendingEntryCode`, `MarketingPurpose`, `ConsentStatus`, `ConsentSource`.

Deploy order (consumer first): events → notificaciones (consumes `contabilidad.*`, `mercadeo.*`, keyword handling) → ventas (accepts `firstTouch`) → contabilidad (new durables replay facturacion/clientes; idempotent by business key) → mercadeo (new durables replay) → apps. `events.test.ts` checks 80 events and the per-module counts, one `P6_SAMPLES` payload per new subject, Phase-5 `lead.creado` payloads (flat attribution and none) round-tripping, the negatives (`clickIdKind "otro"`, a non-UUID `sendId`, `waTemplate.name "Vijor Seguimiento"`, a 9-character reopen reason, `optOut: false`, a missing `forwardedToSupport`) and the import rules of `ventas.ts` / `mercadeo.ts`.

## Phase 8 events (ERP puro: technical monitoring leaves for Vijor NetOps; ADR-0016)

Event count 80 → **74**: catalogo 7 + ventas 11 + clientes 9 + mesa 17 + notificaciones 5 + facturacion 12 + reportes 2 + contabilidad 3 + mercadeo 2 + **integraciones 6** (stream `VIJOR_INTEGRACIONES`, DLQ subject `dlq.integraciones`).

**Removed, and why.** `monitoreo.ts` and its 12 events (`monitoreo.alerta.critica|resuelta`, `conteo_equipos.mensual`, `respaldo.fallido|estado`, `enlace.caido|recuperado`, `parche.aplicado`, `inventario.actualizado`, `acceso.registrado`, `sondeo.estado`, `consulta.registrada`) and their helper schemas. The owner decided on 2026-11-10 that the ERP is an ERP, not a hybrid tool: telemetry, RMM (Tactical RMM), link probes and backups live in Vijor NetOps, and the ERP only consumes NetOps' normalized facts through `services/integraciones`. Stream `VIJOR_MONITOREO` and the durables `mesa-on-monitoreo`, `clientes-on-monitoreo`, `notificaciones-on-monitoreo`, `reportes-on-monitoreo` and `monitoreo-on-clientes` are deleted by `infra/deploy/retire-monitoreo.sh`.

**Kept on purpose.** The `producer` enum (`MODULES`) **keeps** `"monitoreo"` (comment: historical, Phase ≤ 7) so stored dead letters and DLQ replay of old envelopes still parse; it also adds `"integraciones"`. `customerDataResourceSchema` keeps the value `monitoreo` (the access-log label of integration data). `clientes.usuarios.actualizados.v1` keeps `rmm_count` for history.

| Subject | Producer → consumers (durable) | Notes |
|---|---|---|
| `integraciones.ticket.solicitado.v1` *(new)* | integraciones → mesa (`mesa-on-integraciones`) | NetOps `ticket.requested`; `ticketId` pre-allocated by integraciones (uuid v7); mesa opens it in the single queue, channel `monitor`, `external_ref netops:<externalId>`, idempotent by both |
| `integraciones.ticket.actualizado.v1` *(new)* | integraciones → mesa | `action` nota / resuelto / reclamo_operador (`ticket.updated`, `incident.resolved`, `carrier.claim.updated`); a carrier claim never reaches facturacion |
| `integraciones.uso.mensual.v1` *(new)* | integraciones → clientes (`clientes-on-integraciones`) | `devicesCounted` = counted users of the support contract (billed = max(contracted, counted)); `usersCounted`, `servers` informative; `revision` grows on corrections |
| `integraciones.acceso.registrado.v1` *(new)* | integraciones → reportes (`reportes-on-integraciones`) | remote access audited by NetOps; `accessId` `netops:<id>` or `netops-delivery:<delivery>` |
| `integraciones.informe_tecnico.publicado.v1` *(new)* | integraciones → reportes | link to the NetOps technical report of the period (last one wins) |
| `integraciones.consulta.registrada.v1` *(new)* | integraciones → reportes | `customerDataAccessSchema`, resource `monitoreo` |
| `clientes.usuarios.actualizados.v1` *(enum)* | clientes → facturacion | `source` + `netops_count` (consumer facturacion deploys before clientes produces it) |
| `reportes.reporte_mensual.generado.v1` *(additive)* | reportes → notificaciones | + optional `technicalReport {url, period}`; `summary` keeps its shape with Phase-8 meanings (`criticalAlerts` = NetOps tickets that are not link outages, `linkOutages` = `enlace` tickets opened, `backupOkPercent` always null, `devicesManaged` = active manual equipment) |
| `facturacion.cuenta.suspendida.v1` | — | description only: "mesa, integraciones and notificaciones honour it" |

Deploy order (consumers first): events → clientes, notificaciones, mesa, facturacion, reportes → integraciones (the producer of `integraciones.*`; its durable `integraciones-on-clientes` replays `VIJOR_CLIENTES`, then clientes `POST /api/v1/admin/republish`) → apps; `docs/runbooks/deploy.md` "Phase 8 release note" is authoritative. `events.test.ts` checks 74 events and the per-module table, "no subject starts with `monitoreo.`", `streamNameFor("integraciones")`, one `P8_SAMPLES` payload per new subject, the negatives (`kind "caida"`, `severity "urgent"`, 11 links, a 201-char title, `usersCounted -1`, `revision 0`, period `2026-13`, `action "ssh"`, url `no-url`, `action "cerrado"`, source `rmm`), `technicalReport` present and absent, an envelope with producer `monitoreo` still parsing, and that every surviving older sample still parses.

## Pre-allocated ticket ids (N1)

Since Phase 8 integraciones pre-allocates the id of the mesa ticket a NetOps `ticket.requested` opens (`integraciones.ticket.solicitado.ticketId`); the paragraph below is the Phase-3 history.

monitoreo generated (uuid v7) the id of the mesa ticket that a critical alert (`alerts.ticket_ref`), a backup-failure episode (`backup_status.failure_ticket_ref`) or a link incident (`link_incidents.ticket_ref`) opens, and sends it as `ticketId` in `monitoreo.alerta.critica`, `monitoreo.alerta.resuelta`, `monitoreo.respaldo.fallido`, `monitoreo.enlace.caido` and `monitoreo.enlace.recuperado`. mesa inserts the ticket with exactly that id (`onConflictDoNothing` on the primary key), so redeliveries and replays never open a second ticket, and notificaciones can put `correlation.ticketId` on the customer notice and the carrier claim of a link incident without waiting for mesa.

## Replay cutovers, never age filters (N2)

(The monitoreo cutovers below are Phase ≤ 7 history; the Phase-8 integraciones durables replay their new, empty stream once and need no cutover.) New durables start with `DeliverPolicy.All` and replay up to 30 days of a stream. Read-model consumers (`mesa-on-clientes`, `monitoreo-on-clientes`, `clientes-on-monitoreo`) simply upsert idempotently. Consumers with side effects use a cutover written once at first boot (`onConflictDoNothing`): mesa `mesa_settings` keys `whatsapp_tickets_since` and `monitoreo_events_since`, notificaciones `settings` key `monitoreo_events_since`. mesa skips `notificaciones.whatsapp.recibido` whose `receivedAt` is before its cutover and monitoreo events whose envelope `occurredAt` is before its cutover; notificaciones does the same for monitoreo events. A late message after the cutover is always processed. Existing durables whose filter grows only update `filter_subjects` and never replay older messages. Deploy consumers before producers.
