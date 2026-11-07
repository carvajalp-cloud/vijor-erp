# @vijor/events

The only shared business vocabulary between modules: every event's subject, version and payload as a Zod schema (ADR-0003, `docs/events-catalog.md`).

```ts
import { PlanActualizado, streamNameFor } from "@vijor/events";
PlanActualizado.subject   // "catalogo.plan.actualizado.v1"
PlanActualizado.schema    // full envelope (id, type, version, occurredAt, tenantId, producer, correlationId, actor?, payload)
PlanActualizado.payload   // payload schema only
streamNameFor("catalogo") // "VIJOR_CATALOGO"
```

Rules: subject `<module>.<entity>.<event>.v<N>` (the `type` regex forbids digits and hyphens: carry a level or a count in the payload, never in the subject); a breaking payload change is a new `v<N+1>` kept alongside the old one for one release; money is a decimal string with 2 dp (`moneySchema`), never a float; dates are ISO-8601 with offset.

Files: one per producing module (`catalogo.ts`, `ventas.ts`, `clientes.ts`, `mesa.ts`, `monitoreo.ts`, `notificaciones.ts`); `common.ts` holds vocabulary shared by two producers (`equipmentTypeSchema`, used by `mesa.ts` and `monitoreo.ts`, which never import each other); `index.ts` exposes `ALL_EVENTS` (52 events after Phase 3, 55 after Amendment A1) and `EVENTS_BY_SUBJECT` for tooling and tests. `EventMeta` (correlation and causation of the envelope a consumer handles) is a service-local type, not exported here.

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

## Pre-allocated ticket ids (N1)

monitoreo generates (uuid v7) the id of the mesa ticket that a critical alert (`alerts.ticket_ref`), a backup-failure episode (`backup_status.failure_ticket_ref`) or a link incident (`link_incidents.ticket_ref`) opens, and sends it as `ticketId` in `monitoreo.alerta.critica`, `monitoreo.alerta.resuelta`, `monitoreo.respaldo.fallido`, `monitoreo.enlace.caido` and `monitoreo.enlace.recuperado`. mesa inserts the ticket with exactly that id (`onConflictDoNothing` on the primary key), so redeliveries and replays never open a second ticket, and notificaciones can put `correlation.ticketId` on the customer notice and the carrier claim of a link incident without waiting for mesa.

## Replay cutovers, never age filters (N2)

New durables start with `DeliverPolicy.All` and replay up to 30 days of a stream. Read-model consumers (`mesa-on-clientes`, `monitoreo-on-clientes`, `clientes-on-monitoreo`) simply upsert idempotently. Consumers with side effects use a cutover written once at first boot (`onConflictDoNothing`): mesa `mesa_settings` keys `whatsapp_tickets_since` and `monitoreo_events_since`, notificaciones `settings` key `monitoreo_events_since`. mesa skips `notificaciones.whatsapp.recibido` whose `receivedAt` is before its cutover and monitoreo events whose envelope `occurredAt` is before its cutover; notificaciones does the same for monitoreo events. A late message after the cutover is always processed. Existing durables whose filter grows only update `filter_subjects` and never replay older messages. Deploy consumers before producers.
