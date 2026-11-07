# Events catalogue (v1)

The shared vocabulary of the system. Implemented as Zod schemas in `packages/events`; every event is wrapped in the envelope below. Subjects are `<module>.<entity>.<event>.v1`; a breaking payload change bumps the version (`.v2`) and the old subject keeps being published for one release (ADR-0003).

Status (amendment A1, 2026-11-07; ADR-0011): 55 events are implemented in `packages/events/src/{catalogo,ventas,clientes,mesa,monitoreo,notificaciones,common}.ts` and validated by `events.test.ts` (one sample payload per new or changed subject, the Phase-2/Phase-3 payloads, and `A1_SAMPLES` for the 13 subjects A1 adds or changes). A1 added `mesa.incidente_seguridad.aviso`, `mesa.visita_extra.anulada` and `ventas.visita_extra.rechazada`, optional fields on ten existing events and the ticket kind `incidente_seguridad`; rows marked *(A1)* say what changed. Rows marked *(planned)* belong to later phases and are not in the package yet. `?` marks an optional field.

## Envelope

```ts
{
  id: string;            // uuid v7 — also the NATS Nats-Msg-Id (dedup) and the inbox key
  type: string;          // "ventas.lead.creado"
  version: 1;
  occurredAt: string;    // ISO-8601, UTC
  tenantId: "vijor";
  producer: string;      // "ventas"
  correlationId: string; // follows one business flow end to end (lead → contract → invoice; one ticket)
  causationId?: string;  // the event that caused this one
  actor?: { kind: "user" | "system" | "webhook"; id?: string };
  payload: T;            // the schema below
}
```

Money is `{ amount: string (decimal, 2 dp), currency: "USD" }`. Dates are ISO strings. IDs are UUIDs. Every payload carries the ids needed to act **without calling another module**.

## Rules (Phase 3)

- **Additive optional fields only** inside a version: `mesa.visita.confirmada` gained 7 optional fields and `clientes.contrato.activado` 3; Phase-2 payloads still parse (tested). Anything else is a new subject or a `.v2`.
- **Pre-allocated ticket ids (N1).** monitoreo generates (uuid v7) the id of the mesa ticket and sends it as `ticketId` in `monitoreo.alerta.critica` / `alerta.resuelta`, `monitoreo.respaldo.fallido` (the same id while a failure episode lasts) and `monitoreo.enlace.caido` / `recuperado`. mesa inserts the ticket with that id (`onConflictDoNothing` on the primary key), so a redelivery creates nothing; notificaciones puts `correlation.ticketId` on the customer notice and the carrier claim without waiting for mesa.
- **Replay cutovers, never age filters (N2).** mesa `mesa_settings.whatsapp_tickets_since` and `monitoreo_events_since`, notificaciones `settings.monitoreo_events_since`, written once at the first boot. mesa skips `notificaciones.whatsapp.recibido` whose `receivedAt` is older than its cutover and monitoreo events whose envelope `occurredAt` is older; notificaciones does the same for monitoreo events. A late but post-cutover message is always processed.
- **Correlation (C3).** Consumers delegate to a public application method with `EventMeta {correlationId, causationId, occurredAt}`; events caused by an event pass `{correlationId, causationId}` to the outbox; every event about an existing ticket uses the ticket's `correlation_id`. notificaciones `correlation` values are UUIDs only (`ticketId` is the ticket uuid, never `TK-…`, REQ-21).
- **`simulated` (N13)** on `mesa.sla.escalado`, `mesa.sla.incumplido`, `mesa.visita.sin_checkin`, `monitoreo.alerta.critica`, `monitoreo.alerta.resuelta`: true when a dev endpoint or the RMM simulator produced it; the ERP shows a "simulado" badge and Phase-4 billing ignores simulated breaches.
- **Durables** are `<consumer>-on-<producer>`, one consumer class per producer module per service (C14). New Phase-3 durables replay ≤ 30 days on their first start: `mesa-on-clientes`, `monitoreo-on-clientes` (idempotent upserts guarded by `last_event_at`), `mesa-on-notificaciones`, `mesa-on-monitoreo`, `notificaciones-on-monitoreo` (cutover N2), `clientes-on-monitoreo` (idempotent upsert). `notificaciones-on-mesa` and `notificaciones-on-clientes` only extend their `filter_subjects` and never replay older messages. Deploy consumers before producers.
- **Dead letters**: after the maximum deliveries a message goes to `dlq.<service>` on `VIJOR_DLQ`; `pnpm demo:phase3` fails when `dlq.mesa`, `dlq.monitoreo`, `dlq.notificaciones` or `dlq.clientes` grows during the run (N29); `pnpm demo:a1` checks the six services.

## Rules added by amendment A1 (consumer first)

- **A v1 payload only gains optional fields.** Phase-2/Phase-3 payloads of every changed subject still parse and round-trip unchanged (tested).
- **An added enum value, or an optional field whose presence changes what a consumer does, is deployed consumer first.** A consumer on the old build dead-letters an unknown enum value (`packages/service-kit/src/events/consumer.ts`), so the widened ticket kind `incidente_seguridad` reaches notificaciones (and the apps) before mesa emits it, and mesa consumes `ventas.cotizacion.enviada/aceptada {kind "visita_extra"}` and `ventas.visita_extra.rechazada` before ventas emits them (deploy order D38: events → catalogo (no seed) → notificaciones + clientes → mesa → ventas → catalogo seed → mesa extra-visit republish → monitoreo → apps).
- **A new subject reaches a consumer only after its durable filter includes it, and a growing filter never replays.** Every new chain has a back-fill path: extra visits flagged before ventas A1 is up are re-emitted by mesa `POST /api/v1/admin/extra-visits/republish`.
- `ventas.contrato.firmado` never carries the signer's ID number (data minimization, Ley 81); the number stays in ventas' `signature_events`.

## catalogo

| Subject | Payload (key fields) | Consumers | When |
|---|---|---|---|
| `catalogo.plan.actualizado` | planCode, type (soporte/internet), name, price, maxUsers, visitsIncluded, recommended, active, effectiveFrom | ventas, facturacion, web (revalidate) | plan or price saved |
| `catalogo.addon.actualizado` *(A1)* | addonCode (usuario_adicional, visita_adicional), name, price, active; A1 optional: billing? (mensual/unico; absent = mensual), effectiveFrom? (price history in `addon_prices`) | ventas (ADDON_RM with billing), facturacion, web | add-on or its price saved |
| `catalogo.promocion.actualizada` | promoCode, kind (instalacion_gratis), cap, used, startsAt, endsAt, active | web, ventas | promo saved or counter moved |
| `catalogo.promocion.agotada` | promoCode, exhaustedAt | web, ventas | used ≥ cap or endsAt passed |
| `catalogo.regla_descuento.actualizada` | ruleCode (combo_internet, sla_credit), kind, percent, conditions | facturacion | rule saved |
| `catalogo.flag.cambiado` | flagKey, implemented, module | web (revalidate) | content flag toggled |
| `catalogo.producto.actualizado` | slug, category, name, active | web (revalidate /catalogo) | equipment catalogue item saved (Phase 1) |

## ventas

| Subject | Payload | Consumers | When |
|---|---|---|---|
| `ventas.lead.creado` | leadId, source (web/whatsapp/email/manual), channel, contact {name, phone, email}, company, need (internet/soporte/combo/otros), attribution {utm*, referrer, campaignId?}, consent | mercadeo, notificaciones, reportes | lead stored |
| `ventas.lead.actualizado` | leadId, stage, ownerId?, lostReason? | notificaciones (LEAD_RM), mercadeo, reportes | pipeline move (Phase 2) |
| `ventas.visita.solicitada` | visitRequestId, leadId, wantedAt?, address, kind (preventa) | mesa | web/ERP asks for the free visit |
| `ventas.visita.cancelada` | visitRequestId, visitId?, reason | mesa, notificaciones | lead cancels |
| `ventas.cotizacion.enviada` *(A1)* | quoteId, number, leadId, contact, company?, lines[{code, description, qty, unitPrice, lineTotal}], subtotal, discount, itbms, total, monthlyTotal, validUntil, pdfKey, link {url}; A1 optional: kind? (plan/visita_extra), extraVisit? {accountId, ticketId, ticketNumber?, visitId, scheduledAt, visitsIncluded} (validUntil = the acceptance deadline of an extra visit) | notificaciones (`cotizacion_enviada`, or `cotizacion_visita_extra` for kind visita_extra), **mesa** (`mesa-on-ventas`: records the quote on the visit), reportes | quote sent (Phase 2); extra-visit quote created automatically from `mesa.visita_extra.requerida` (A1) |
| `ventas.cotizacion.aceptada` *(A1)* | quoteId, leadId, acceptedAt; A1 optional: kind?, accountId?, extraVisit?, total? | **mesa** (marks the extra visit accepted), reportes; facturacion (Phase 4) bills an accepted extra visit once it is checked out and not voided | customer accepted on the public page (Phase 2); "Aceptar la visita adicional" (A1) |
| `ventas.visita_extra.rechazada` *(A1, new)* | quoteId, number, accountId, ticketId, visitId, rejectedAt, reason? | mesa (cancels the visit; the on-site due counts as deferred by the customer) | the customer answered "No la necesito" to an extra-visit quote |
| `ventas.contrato.enviado` | contractId, number, leadId, quoteId, contact, company, pdfKey, link {url} | notificaciones | contract ready for signature (Phase 2) |
| `ventas.firma.otp_generado` | contractId, leadId, channel (whatsapp/email), to, code, expiresAt | notificaciones | one-time code to deliver (Phase 2) |
| `ventas.contrato.firmado` | contractId, number, leadId, quoteId, account {company, ruc, dv, legalRepresentative, billingEmail, whatsapp, contacts[], sites[]}, planCode, planName, users, visitsIncluded, monthlyTotal, termMonths (12), startAt, promoCode?, internet {planCode, sites[]}?, pdfKey, ndaKey, signature {method, signerName, at, ip?, pdfSha256; A1 optional: signerRole?, authorityDeclared?, remoteAccessAuthorized?, phoneVerified?, userAgent?, signedPdfSha256?} (never the signer's ID number); A1 optional: link? {url} (signing page that serves the signed copy), templateVersion? ("2026-11-A1"), priceTerms? (the quote's price snapshot) | clientes, notificaciones (**since A1 it really consumes it**: `contrato_firmado` with the link and the hash), reportes | digital signature completed |
| `ventas.promocion.consumida` | promoCode, contractId | catalogo | contract signed with a promo (exactly once per contract since A1's atomic code claim) |

## clientes (source of truth)

| Subject | Payload | Consumers | When |
|---|---|---|---|
| `clientes.cuenta.creada` | accountId, company, ruc, dv, leadId?, billingEmail, whatsapp, contacts[{contactId, name, role?, phone?, email?, portalAccess, keycloakUserId?, temporaryPassword? (once)}], sites[{siteId, name, address, onsiteCoverage}], keycloakUserIds[] | ventas (lead ganado), notificaciones (welcome + portal access), mesa (`mesa-on-clientes`, ACCOUNT_RM without credentials), monitoreo (`monitoreo-on-clientes`); later facturacion, reportes | first contract signed (Phase 2); never re-emitted |
| `clientes.cuenta.actualizada` *(Phase 3)* | snapshot: accountId, company, ruc, dv, leadId?, billingEmail, whatsapp, status (activo/suspendido/cancelado), contacts[{contactId, name, role?, phone?, email?, portalAccess}] (never keycloakUserId or a password), sites[{siteId, name, address, onsiteCoverage}], contracts[{contractId, salesContractId, number, kind, planCode, planName, users, visitsIncluded, slaPolicy, sites[], startAt, endAt, status, effectiveEndAt?}], reason (republish/estado/contrato_nuevo) | mesa, monitoreo, notificaciones (`notificaciones-on-clientes`, upsert only, never a welcome); later facturacion | `POST /api/v1/admin/republish` (one per account), a new contract for an existing account, and an account status change: a cancellation that leaves no contract in force (inside the 30-day guarantee), or the daily lifecycle pass (`contracts-daily`, `POST /api/v1/jobs/lifecycle`) when the last contract in force reaches its effective end; a cancellation outside the guarantee keeps the account `activo` until then |
| `clientes.contrato.activado` *(additive)* | accountId, contractId, salesContractId, kind (soporte/internet), planCode, users, visitsIncluded, slaPolicy {responseMin, onsiteNextBusinessDay}, startAt, endAt, autoRenew, promoCode?; Phase 3 optional: number?, planName?, sites? (site names of an internet contract; `[]` on a soporte contract) | mesa (CONTRACT_RM: SLA, included visits), monitoreo (CONTRACT_RM: internet sites, N21); later facturacion, reportes | contract starts (Phase 2) |
| `clientes.contrato.por_vencer` *(A1)* | accountId, contractId, endAt, daysLeft (60); A1 optional: number?, kind?, termMonths?, autoRenew? | notificaciones (`contrato_por_vencer`, one notice per contract number even with a soporte and an internet row), mesa; later facturacion | 60 days before end (daily lifecycle; dev `POST /api/v1/dev/jobs/lifecycle {at, contractId}`) |
| `clientes.contrato.renovado` | accountId, contractId, newEndAt | notificaciones, mesa; later facturacion | auto-renewal |
| `clientes.contrato.cancelado` | accountId, contractId, kind, cancelledAt, effectiveAt, withinGuarantee (bool), reason? | notificaciones, mesa, monitoreo (probes stop after effectiveAt, N36); later facturacion, reportes | cancellation recorded |
| `clientes.usuarios.actualizados` *(Phase 3)* | accountId, contractId, period (YYYY-MM), users (counted), contractedUsers, billedUsers (= max), source (rmm_count/manual; the device count sends rmm_count) | — (facturacion in Phase 4) | the monthly device count exceeds the contracted users and changed; the only subject clientes shows on `GET /api/v1/dev/outbox` (dev/test) |
| `clientes.cuenta.suspendida` / `reactivada` *(planned)* | accountId, reason | mesa, monitoreo, notificaciones | mirrors billing status (until then `cuenta.actualizada {reason estado}` carries the status) |

## mesa

| Subject | Payload (key fields) | Consumers | When |
|---|---|---|---|
| `mesa.visita.confirmada` *(additive)* | visitId, visitRequestId?, ticketId?, accountId?, leadId?, at, durationMin, technicianId, technicianName, address; Phase 3 optional: kind (preventa/soporte/preventiva), ticketNumber, siteId, siteName, customerWhatsapp, contactName, billableExtra | ventas (`ventas-on-mesa`, ignores events without visitRequestId), notificaciones (lead → `visita_confirmada`; account → `visita_soporte_confirmada` / `visita_preventiva_agendada`), reportes | slot reserved: pre-sale saga, support visit of a ticket, preventive booking |
| `mesa.visita.rechazada` | visitRequestId, reason (sin_cupo/fuera_de_cobertura/cancelada), nextAvailableAt? | ventas, notificaciones | a pre-sale request found no slot (only events with a visitRequestId) |
| `mesa.agenda.cupos` | kind (preventa), from, to, generatedAt, slots[{startAt, durationMin, technicianId}] | ventas (SLOT_RM for the public booking calendar) | free pre-sale slots changed or periodic snapshot (Phase 1) |
| `mesa.ticket.creado` | ticketId, number (TK-YYYY-NNNN), accountId?, contractId?, leadId?, siteId?, company?, channel (whatsapp/email/portal/rmm/manual/monitor), kind (incidente/solicitud/mantenimiento/alerta_rmm/enlace/incidente_seguridad — the last added by A1, consumer first), priority (baja/media/alta/critica), status, subject, description?, requester? {name?, phone?, email?, contactId?}, conversationId?, customerWhatsapp?, externalRef?, assigneeId?, openedAt, slaExempt, slaPolicyCode?, slaClockStartsAt?, slaResponseDueAt?, slaOnsiteDueAt? (renamed from slaResolutionDueAt), classification? {rule, auto, suspectedSecurity? (A1: the phrase of the internal security hint; never changes kind or priority)}, notifyCustomer | notificaciones (binds the WhatsApp thread; `ticket_abierto` when notifyCustomer; `incidente_seguridad_posible` internal alert when suspectedSecurity is set); later reportes | a ticket entered the single queue (any channel) |
| `mesa.ticket.actualizado` | ticketId, number, accountId?, conversationId?, customerWhatsapp?, notifyCustomer, change (estado/asignacion/clasificacion/respuesta/mensaje_cliente/reapertura), status, previousStatus?, kind, priority, assigneeId?, assigneeName?, eventRef?, replyText?, replyAuthor?, ackCustomer? (N17), withinBusinessHours?, slaPaused, slaResponseDueAt?, firstResponseAt?, at; A1 optional: suspectedSecurity? (change mensaje_cliente, first hint on this ticket) | notificaciones (`ticket_respuesta`; `ticket_mensaje_agregado` when ackCustomer; `incidente_seguridad_posible` once per ticket); later reportes | status, assignment or classification change, staff reply, customer follow-up, reopening (internal notes emit nothing) |
| `mesa.ticket.resuelto` | ticketId, number, accountId?, contractId?, leadId?, company?, conversationId?, customerWhatsapp?, requesterName?, channel, kind, priority, openedAt, resolvedAt, resolvedBy, resolutionCode, customerSummary? (the only text the customer sees, N33), firstResponseAt?, responseBusinessMin?, slaExempt, slaOk, breached {respuesta, sitio}, notifyCustomer | notificaciones (frees the thread; `ticket_resuelto`); later reportes | resolved by staff, check-out or monitoring |
| `mesa.ticket.cerrado` | ticketId, number, accountId?, conversationId?, closedAt, closedBy, resolutionCode?, resolvedAt?, firstResponseAt? | notificaciones (frees the thread); later reportes | closed after resolution |
| `mesa.sla.escalado` | ticketId, number, accountId?, company?, level (business minutes: 60/90), escalatedTo (coordinador/admin), assigneeId?, assigneeName?, priority, subject, dueAt, elapsedBusinessMin, firedAt, simulated | notificaciones (`ticket_escalado`: level 60 internal WhatsApp; 90 WhatsApp + email) | an escalation level of the first-response clock fired without a response |
| `mesa.sla.incumplido` | ticketId, number, accountId, contractId, company?, kind (respuesta/sitio), dueAt, breachedAt, period, channel, ticketKind, priority, subject, assigneeId?, simulated | notificaciones (`sla_incumplido`, internal WhatsApp + email); later facturacion (Phase-4 credit), reportes | a promise was missed; once per ticket and kind; only with an account and a resolvable contract (else local, N11) |
| `mesa.visita.checkin` | visitId, ticketId?, ticketNumber?, accountId?, leadId?, kind, technicianId, technicianName, at (device time corrected, N4), deviceAt, receivedAt, geo? {lat, lng, accuracyM?}, scheduledAt, address, late, early, onsiteDueAt?, onsiteOk? | — (reportes later) | the technician arrived (PWA, possibly replayed) |
| `mesa.visita.checkout` | visitId, ticketId?, accountId?, contractId?, leadId?, kind, technicianId, at, deviceAt, receivedAt, geo?, checkinAt, durationMin, summary?, photos, billableExtra, period?, quota? {included, used} | — (reportes, facturacion later) | the technician finished; quota recomputed |
| `mesa.visita.sin_checkin` | visitId, ticketId?, ticketNumber?, accountId?, company?, kind (soporte/preventiva), technicianId, technicianName, expectedAt, detectedAt, graceMin, address, simulated | notificaciones (`visita_sin_checkin`, internal WhatsApp + email) | no check-in `graceMin` (15) minutes after the scheduled start |
| `mesa.visita_extra.requerida` *(A1)* | accountId, contractId, period, visitsUsed, visitsIncluded, ticketId, visitId, scheduledAt; A1 optional: ticketNumber? | **ventas** since A1 (`ventas-on-mesa`: automatic one-time extra-visit quote, idempotent by visit id); billing in Phase 4 | a support visit was booked beyond the month's included visits; re-emitted by `POST /api/v1/admin/extra-visits/republish` for visits never quoted |
| `mesa.visita_extra.anulada` *(A1, new)* | visitId, ticketId?, ticketNumber?, accountId, quoteId?, scheduledAt, reason (cancelada/no_show/rechazada/sin_aceptar), at | ventas (voids the quote), notificaciones (`visita_extra_no_aceptada` for sin_aceptar only); billing never charges it | a billable extra visit ended without being done: cancelled by staff, customer absent, declined, or not accepted before the deadline |
| `mesa.incidente_seguridad.aviso` *(A1, new)* | ticketId, number, accountId, company?, stage (confirmado/recordatorio_24h/recordatorio_48h/alerta_66h/vencido), knownAt, deadlineAt, hoursLeft, personalData (si/no/por_determinar), summary?, measures?, contactName?, customerWhatsapp?, confirmedBy, simulated | notificaciones (confirmado: customer WhatsApp + billing e-mail + security contact, and internal; reminders 24/48 h to the customer; 66/72 h internal; a definitive delivery failure raises `incidente_seguridad_aviso_fallido`) | a stage of the 72-hour clock of a confirmed security incident (DE 285/2021 arts. 37–38), driven by mesa's 60-s sweep; never an SLA breach, never a credit |
| `mesa.equipo.inventariado` | accountId, syncedAt, source (manual/rmm), equipment[{equipmentId, assetId?, type, hostname, serial?, os?, status (activo/retirado/desconocido), source, siteId?, lastSeenAt?}] (changed items only) | — (reportes later) | manual register (ERP/PWA) or RMM sync changed the inventory |

## monitoreo

| Subject | Payload (key fields) | Consumers | When |
|---|---|---|---|
| `monitoreo.alerta.critica` | alertId (RMM id), ticketId (pre-allocated, N1), accountId, agentId, rmmAgentId, hostname, siteName?, kind, severity (critical), message, at, simulated | mesa (`mesa-on-monitoreo`: ticket `rmm` / `alerta_rmm` with that id) | critical RMM alert of an `activo` account (webhook or simulator, idempotent by alert id); warning/info only stored |
| `monitoreo.alerta.resuelta` | alertId, ticketId, accountId, agentId, hostname, resolvedAt, resolvedBy (rmm/tecnico), simulated | mesa (auto-resolves unless a person is working on it) | the RMM resolved the alert |
| `monitoreo.conteo_equipos.mensual` | accountId, period (YYYY-MM), count, computedAt, windowEnd, agents[{agentId, rmmAgentId, hostname, lastSeenAt?, countedForBilling}] | clientes (`clientes-on-monitoreo`: CONTRACT_USER_COUNT); later reportes | day-1 job (previous Panamá month) or `POST /jobs/device-count`; only when the row is new or changed (N15) |
| `monitoreo.respaldo.fallido` | ticketId (same while the failure lasts), checkId, accountId, agentId, rmmAgentId, hostname, lastOkAt (nullable), lastCheckAt, detail?, consecutiveFailures, maxAgeHours | mesa (one ticket `alerta_rmm` / `alta`, one `sistema` event per further check; reopen from resuelto, new ticket after cerrado) | daily backup check finds a failed or stale (> 36 h) backup |
| `monitoreo.respaldo.estado` | accountId, period, generatedAt, devices[{agentId, hostname, ok, lastOkAt, detail?}] | — (reportes: monthly report) | every backup check, per account |
| `monitoreo.enlace.caido` | ticketId (pre-allocated), incidentId, monitorId, accountId, siteId, siteName, siteAddress?, company?, target, method (http/tcp), downAt (first failed probe), detectedAt, consecutiveFailures, reopened, carrier? {name?, email?, phone?, circuitId?, accountRef? (A1: the customer's account with the carrier)} | mesa (ticket `monitor` / `enlace` / `critica`; reopen on a flap; a flap after the ticket was closed opens a new ticket with the same `link:<incidentId>` ref, and the recovery resolves the incident's open ticket), notificaciones (`notificaciones-on-monitoreo`: `enlace_caido` to the customer + `reclamo_operador` to the carrier, both with `correlation.ticketId`; nothing when `reopened`); later reportes | `failureThreshold` (3) consecutive failed probes while the control target answers |
| `monitoreo.enlace.recuperado` *(A1)* | ticketId, incidentId, monitorId, accountId, siteId, siteName, target, downAt, upAt, downtimeMin; A1 optional: siteAddress?, company?, carrier? (with accountRef?), carrierClaimNumber?, creditClaim? {thresholdMin} (outage strictly over `LINK_CREDIT_CLAIM_MIN_DOWNTIME_MIN`, 360; at most once per incident) | mesa (resolves the ticket, `recuperado`), notificaciones (`enlace_recuperado`; with creditClaim: `reclamo_operador_credito` to the carrier citing DE 73 art. 244 + `enlace_recuperado_credito` to the customer); later reportes | `recoveryThreshold` (2) consecutive good probes |
| `monitoreo.sondeo.estado` *(Phase 3, N20)* | ok, since, controlTarget, failedRuns, blindMinutes? | notificaciones (`monitoreo_sin_control` / `monitoreo_control_restablecido`, internal) | the control target failed `LINK_CONTROL_BLIND_RUNS` (5) runs in a row (ok=false), or answers again (ok=true) |
| `monitoreo.inventario.actualizado` | accountId, syncedAt, source (rmm/simulado), equipment[{agentId, rmmAgentId, hostname, os?, type?, serial?, status (online/offline/retirado), lastSeenAt?}] | mesa (equipment `source rmm`, matched by asset id → serial → hostname); later reportes | the agent set of an account changed (RMM sync or simulator; snapshot hash) |
| `monitoreo.parche.aplicado` | accountId, agentId, rmmAgentId, hostname, at, status (ok/parcial/fallido), patches[{name, kb?, severity?}] | — (reportes later) | real RMM adapter only; not produced in simulated mode |
| `monitoreo.acceso.registrado` | accountId, agentId, hostname, technicianId, technicianName?, action, at, rmmSessionId | — (reportes, portal access log in Phase 5) | real RMM adapter only; not produced in simulated mode |

## notificaciones

| Subject | Payload | Consumers | When |
|---|---|---|---|
| `notificaciones.whatsapp.recibido` | messageId (Meta id), conversationId, from, profileName?, text?, mediaType?, receivedAt, matchedAccountId?, matchedLeadId? | mesa (`mesa-on-notificaciones`: known customer → new ticket or follow-up of the open one, cutover N2), ventas (lead timeline or new lead, Phase 2) | inbound webhook (idempotent) |
| `notificaciones.mensaje.enviado` | messageId, channel, to, templateCode?, correlation {ticketId?, leadId?, accountId?, invoiceId?, visitId?, quoteId?, contractId?} (UUIDs only) | — (reportes later) | provider accepted |
| `notificaciones.mensaje.fallido` | messageId, channel, to, error, correlation | — (planned: mesa opens a ticket when a customer-facing message fails) | provider rejected after retries |

## facturacion *(planned, Phase 4)*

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

## contabilidad · mercadeo · reportes *(planned)*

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
