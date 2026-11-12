# ADR-0016 — ERP puro: telemetría y operación técnica en Vijor NetOps

**Status:** accepted (2026-11-10, Phase 8; the owner's "aprobado hasta la fase final" covers every remaining phase) ·
**Deciders:** owner, Claude · **Supersedes:** the monitoring parts of ADR-0003/ADR-0004 examples (`VIJOR_MONITOREO`,
`monitoreo.*`), the Phase-3 decision to run Tactical RMM and link probes inside the ERP, and the "absent until
`RMM_MODE=real`" rule of ADR-0015 · **Amends:** ADR-0013 (remote-session entries of the access log now come from
`integraciones.acceso.registrado`; the monthly report is commercial plus a link to the NetOps technical report)

## Context
Owner brief, Phase 8 (verbatim): "FASE 8 — ERP puro (decisión del dueño 2026-11-10): las funciones que chocan con
Vijor NetOps deben estar en NetOps y ser quitadas de Vijor ERP; las funciones relacionadas con la función de NetOps
deben salir del ERP; el ERP debe ser más ERP que una herramienta híbrida; NetOps tendrá una API de integración con Vijor
ERP y con cualquier otra herramienta de un ISP. Decisiones: Tactical RMM pasa a NetOps; se quita YA del ERP (no se espera
a NetOps); NetOps tendrá su propio número de WhatsApp para avisos técnicos."

Since Phase 3 the ERP carried a technical module (`services/monitoreo`): the Tactical RMM adapter (webhook, agent sync,
backups, device count, remote sessions), HTTP/TCP link probes with carrier data, the technical inventory, its own
customer notices (link down/up, carrier claims, control lost) and the RMM locks of six promises. Vijor NetOps is the
owner's network-operations product and does all of that better; two tools doing the same thing double-notify the
customer and split the truth. The inputs of this decision are `plan-separacion-erp-netops-2026-11-10.md` (what leaves,
what stays, the `integraciones` module) and `spec-netops-funciones-recibidas-del-erp-2026-11-10.md` (§2 the NetOps
API/webhook contract, §3 what the ERP builds). NetOps has not built its side yet.

## Decision (condensed from the Phase-8 contract, D1–D19)

### What leaves (D1, D2, D6, D13)
- **`services/monitoreo` is deleted** in this phase — code, database `vijor_monitoreo`, stream `VIJOR_MONITOREO`, the
  durables on it and `monitoreo-on-clientes`, compose/stack service, deploy order, Caddy routes, Prometheus/Kuma
  targets, CI matrix, SDK, docs. No frozen period ("se quita YA").
- **All 12 `monitoreo.*` event schemas are removed** (no one-release compatibility window: producer and every consumer
  leave in the same release, and the retire procedure drains the lag to 0 first). `ALL_EVENTS` 80 → 74. The producer
  value `"monitoreo"` of the envelope enum is **kept** (historical) so stored dead letters and DLQ replay still parse.
- **Customer technical notices are NetOps's** (its own WhatsApp number): notificaciones retires `enlace_caido`,
  `enlace_recuperado`, `enlace_recuperado_credito`, `reclamo_operador`, `reclamo_operador_credito`,
  `monitoreo_sin_control`, `monitoreo_control_restablecido` (9 rows: `active=false`, version + 1; rows and sent messages
  kept).
- **mesa's equipment register stays as the commercial asset record** (manual rows, comodato). RMM rows become
  `retirado` with a note; `asset_id`, `last_seen_at` and `equipment_asset_uq` are dropped; `equipment_serial_uq` now
  ignores `retirado` rows so a retired RMM row never blocks the manual registration of the same device.

### What arrives (D3, D4, D5, D14–D17)
- **`services/integraciones`** (port 3014, freed by monitoreo; DB `vijor_integraciones`; stream `VIJOR_INTEGRACIONES`)
  is the only module that talks to NetOps — and later to any other external tool: HMAC webhook in, REST client out,
  controls store, dev simulator `/dev/netops/*` (dev|test with `NETOPS_MODE=simulated` only).
- **NetOps → ERP only through integraciones**, which re-publishes six normalized events: `integraciones.ticket.solicitado`
  / `ticket.actualizado` (mesa), `uso.mensual` (clientes), `acceso.registrado`, `informe_tecnico.publicado`,
  `consulta.registrada` (reportes). No other module ever sees a NetOps payload.
- **Tickets requested by NetOps reuse the single queue**: channel `monitor`, kind `enlace` (link down) or `alerta_rmm`
  (label "Alerta técnica"), id pre-allocated by integraciones, `external_ref = netops:<id>`, `notify_customer = false`;
  mesa inserts with the Phase-3 pattern (lock on the ref, id exists → no-op, open ref exists → no-op). No enum value is
  added anywhere.
- **Webhook security**: `X-NetOps-Signature: t=<unix>,v1=<HMAC-SHA256(secret, "<t>.<raw body>")>`, 300-s tolerance,
  timing-safe compare, idempotent by `X-NetOps-Delivery`; a duplicate replays the stored HTTP outcome (422 for a
  rejected payload, 200 otherwise), a concurrent twin is answered as a duplicate, never a 500; unknown types are stored
  `ignorado`, invalid payloads `422`, bad signatures `401` and not stored.
- **ERP → NetOps**: the customer snapshot (identity, status, services, sites, notice contacts with a role only — Ley 81
  de 2019 data minimization) is pushed with an idempotent `PUT` on every relevant clientes event through an outbound
  queue table with backoff (never from a consumer), plus a recompute loop for time-driven contract ends. Carrier data
  are **not** in the ERP: they are handed over once as a CSV by the retire procedure and maintained in NetOps.
- **integraciones runs in every environment from its first deploy**; with `NETOPS_MODE=simulated` it sends nothing,
  records pushes locally and keeps every NetOps lock closed outside dev/test. No new third-party dependency (node
  `crypto` + `fetch`); in-process loops (push, delivery retry, controls poll, recompute), no BullMQ.

### Billing, report and promises (D7–D12)
- **Counted users keep their Phase 3–4 path and base**: `integraciones.uso.mensual` → clientes `applyUsage` with
  **`counted = devicesCounted`** (managed end-user devices, servers excluded unless NetOps flags them billable — the
  signed contract text "según el conteo de equipos del sistema de monitoreo") → `clientes.usuarios.actualizados
  {source "netops_count"}` → facturacion (unchanged). `usersCounted` and `servers` are informative. facturacion does
  **not** consume the integration event directly (deviation from the task note: clientes owns the contract floor and
  the money path stays untouched). `usuario_adicional_automatico` stays OFF; `BILLING_COUNTED_USERS` stays false outside
  dev/test.
- **The monthly report becomes commercial** (tickets, SLA de atención, visitas, facturas, saldo, Microsoft 365, bitácora)
  plus a link to the NetOps technical report of the month when NetOps published one. `reportes.reporte_mensual.generado`
  stays v1 with an optional `technicalReport`. Only the **e-mail** template goes to v2; the WhatsApp row stays the
  Meta-approved v1 until `vijor_reporte_mensual_v2` is approved.
- **Content-flag locks** of `monitoreo_antivirus`, `respaldo_nube`, `respaldo_probado_mensual`,
  `internet_lo_resolvemos`, `confidencialidad_bitacora`, `usuario_adicional_automatico` and the technical part of
  `reporte_mensual` read integraciones `GET /api/v1/controls` (NetOps reporting each control key as active **and real**,
  fresh within 24 h). `internet_lo_resolvemos` joins the NetOps-locked group; in the dev database demo:phase3 switches
  it OFF when it finds it ON (the only flag write of the phase, towards OFF). **No flag is switched ON in Phase 8.**

### Deferred (D19)
Ticket status back to NetOps, NetOps portal link in the customer portal, automatic alert on a failing push, OIDC/token
rotation with NetOps, other ISP connectors, billing extra users on NetOps `usersCounted` (needs a new
`CONTRACT_TEMPLATE_VERSION` and the lawyer), Meta approval of the WhatsApp report v2, production deploy and retirement.

## Consequences
- **No link-outage or RMM-alert detection in the ERP until NetOps delivers — in dev/staging only.** Production never ran
  monitoreo (`infra/compose/production.yml` kept it absent until `RMM_MODE=real`), so **production loses no detection
  it has today**.
- **Conecta clause caveat.** The signed Conecta clauses (`contract.html.ts`: outage notice to the customer, carrier
  claims) are delivered by no running component in dev/staging until NetOps reports `link.monitoring`,
  `link.carrier_claims` and `customer.notices` as real (production never had them running either). **Advice to the
  owner: do not sell new Conecta contracts on that clause before NetOps `link.*` + `customer.notices` are real.** The
  contract template, the public copy and the catalogue are unchanged (D18): Vijor still monitors through its own tool
  (NetOps keeps using Tactical RMM on Vijor's servers), so the subprocessor list and the promises remain true.
- Carrier claims never touch billing: `carrier.claim.updated` produces only `integraciones.ticket.actualizado`; the
  credit is the carrier's to the customer and Vijor never invoices the carrier's service.
- The ERP is simpler: one module fewer with RMM/probe state, one adapter boundary (integraciones) for every external
  operational tool, the same contract style (Zod events, outbox/inbox) on both sides of it.
- Deploy is consumer-first (clientes, notificaciones, mesa, facturacion, reportes → integraciones → apps → edge), with
  the retire procedure split in two halves around it (`infra/deploy/retire-monitoreo.sh`, `docs/runbooks/deploy.md`
  "Phase 8 release note"). Production is not touched in Phase 8.
- NetOps receives an addendum (contract §3.5): signed string and headers, body envelope, duplicate answers,
  `ticket.updated` (needs `at` + `note`) vs `incident.resolved`, the kind vocabulary, `access.recorded.id`,
  `carrier.claim.updated.ticketId`, `report.published`, the control keys, the device-count billing rule and the carrier
  data hand-over.

## Alternatives rejected
- **Freeze monitoreo** (keep it running read-only until NetOps is real): rejected by the owner ("se quita YA"); it keeps
  two technical truths and two WhatsApp senders.
- **Keep the `monitoreo.*` schemas one release** for compatibility: producer and consumers leave together and the retire
  procedure drains the lag first; dead schemas would keep dead code paths compiling. Only the producer enum value is
  kept, for stored dead letters.
- **facturacion consuming `integraciones.uso.mensual` directly**: duplicates clientes' contract-floor logic on the money
  side and adds a consumer to the billing path; clientes already publishes `usuarios.actualizados`.
- **Bill extra users on NetOps `usersCounted` now**: changes the signed contract text (`CONTRACT_TEMPLATE_VERSION` + the
  lawyer); owner open item, not Phase 8.
- **Let each module talk to NetOps** (mesa, clientes, reportes with their own clients): spreads one external contract
  over five modules; one adapter boundary like ADR-0012's gateways is easier to secure and to replace.
