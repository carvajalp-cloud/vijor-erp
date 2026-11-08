# ADR-0014 — Accounting from billing events with role-based posting, and marketing through notificaciones with first-party attribution

**Status:** accepted (2026-11-07, Phase 6; the owner's "aprobado hasta la fase final" covers every remaining phase) ·
**Deciders:** owner, Claude · **Supersedes:** the Phase-0 placeholder tables of `contabilidad` and `mercadeo` in
`docs/data-model.md` and the planned subjects `contabilidad.asiento.creado`, `contabilidad.exportacion.generada`,
`mercadeo.secuencia.paso_debido`, `mercadeo.lead.atribuido` (never created)

## Context
The brief (§5) asks Phase 6 for "Contabilidad + Mercadeo: asientos automáticos, exportación al contador, campañas y
secuencias, atribución". Brief §3 defines `services/contabilidad` as "asientos generados desde facturación,
exportación al contador; libro mayor completo en fase posterior" and `services/mercadeo` as "campañas, secuencias
WhatsApp/correo, atribución de origen de cada lead". No promise of the brief's §7 table belongs to either module, so
Phase 6 publishes no promise, adds no content flag and switches none (golden rule).

Orchestrator scope notes (binding): a double-entry journal fed only by events; a configurable chart of accounts for a
Panamanian SME with no account number in a rule; ITBMS 7 % output-tax accounts; every entry balanced and idempotent
per business key; period close/lock; corrections only by reversing entries; CSV/Excel-compatible exports for the
external accountant (journal, trial balance, ledger by account, ITBMS per month) that invent no tax law beyond what is
configured, every tax text marked "pendiente revisión del contador"; campaigns and sequences sent through
notificaciones with opt-in/opt-out honoured, the Meta-approved template requirement for proactive WhatsApp documented
and sending simulated outside prod; segments from the ventas leads and clientes accounts read models; first/last-touch
attribution from web UTM/referrer through signed contracts and paid invoices; **apps/web public copy unchanged**.

Constraints carried over: one database per module; read models fed only by events with outbox/inbox (ADR-0003/0004);
the kit (`packages/service-kit`) does not change; no credentials exist for WhatsApp or e-mail (notificaciones runs
`simulated` outside prod); money only with decimal.js in `domain/`, `numeric(12,2)` + currency; Panamá time only
through each service's `time.ts`; the dev server has 2 vCPU and 3.8 GB RAM; no new third-party dependency.

## Decision

### Contabilidad (D1–D14)
- **New service `services/contabilidad` (3017).** It consumes `facturacion.factura.emitida`, `pago.registrado`,
  `nota_credito.emitida`, `reembolso.procesado` (`contabilidad-on-facturacion`) and `clientes.cuenta.creada` /
  `cuenta.actualizada` (`contabilidad-on-clientes`, company/RUC/DV only — contacts and their temporary passwords are
  never read). No endpoint creates an entry from free input; the third party's name comes from the money event itself.
- **Source document first, entry second.** Every money event is normalized into `source_documents` (unique business
  key `factura:<id>`, `pago:<id>`, `nota_credito:<id>`, `reembolso:<id>`, with CUFE, fiscal number and a third-party
  snapshot) in the consumer transaction, then posted in the same transaction. Redeliveries and replays with a new event
  id create nothing.
- **Rules speak in roles, never in account numbers.** `src/domain/rules.ts` produces lines with one of 22 roles
  (`cxc_clientes`, `ingreso_soporte`, `itbms_por_pagar`, `por_liquidar_tarjeta`, `comisiones_cobro`,
  `reembolsos_por_pagar`, …); the role → account mapping is data (`account_roles`) the accountant edits in the ERP. The
  default chart `pyme_pa_v1` (24 accounts) is seed data marked "pendiente revisión del contador". An entry stores the
  resolved account code and name of each line, so a later mapping change never rewrites history.
- **Nothing is guessed.** An unmapped or inactive role, inconsistent totals, an unbalanced draft, a simulated document
  in prod or an invoice not yet received leave the document `pendiente` with an error code and one
  `contabilidad.asiento.pendiente` (internal + accountant; `factura_desconocida` only after
  `ACCOUNTING_ALERT_DELAY_MS`). A `PUT /roles/:role` and a 60-s retry loop re-post. A document that can never post is
  dismissed with an audited reason (`ignorado`) so a month can still close.
- **Every entry is balanced**: domain `assertBalanced` plus two database CHECK constraints (entry totals equal, each
  line one side ≥ 0). Posting rules mirror facturacion: invoice → Dr CxC / Cr revenue roles / Cr ITBMS por pagar
  (discounts Dr); payment → Dr funds of the channel ("por liquidar" for gateways, bank for manual) / Cr CxC, plus the
  **estimated** gateway fee to expense in full and the card acquirer's ITBMS withholding as an asset; credit note →
  Dr the reason's contra-revenue role + Dr ITBMS / Cr CxC; refund `aprobado` → Dr CxC / Cr funds; refund `manual` or
  `rechazado` → Dr CxC / Cr `reembolsos_por_pagar` (no cash has left yet). `factura.pagada`, `cobro.fallido`,
  `factura.vencida` and suspensions post nothing. Simulated documents post in dev/test/staging flagged "Documento de
  prueba" and are refused (`ignorado`) in prod.
- **Periods are Panamá calendar months.** A close (admin, contador) needs the month ended, no pending document dated in
  it and the facturacion durable lag at 0; posting takes the period row `FOR SHARE`, closing `FOR UPDATE`. A document
  dated in a closed month posts in the first open month after it (`late`). Reopening is admin-only with a reason and
  emits `contabilidad.periodo.reabierto`.
- **Corrections only by reversal.** No route updates or deletes an entry or a line. `POST /entries/:id/reverse
  {reason, repost}` creates the mirror entry in the original period while it is open (else the first open period ≥
  today's) and, with `repost`, re-runs the rule of the same source document with the current mapping
  (`asiento:<docKey>#<n+1>`). A reversal cannot be reversed; an entry is reversed at most once.
- **Exports are generated on demand, never stored**: CSV, UTF-8 with BOM, comma, CRLF, decimal point, ISO dates,
  Spanish headers, RUC and DV in separate columns, formula guard on text cells, rows streamed in batches of 500. Every
  cell comes from snapshots taken at posting, so a closed month's journal and ITBMS files are byte-for-byte
  reproducible (the only mutable cells are RUC/DV that were unknown at posting). `export_log` keeps each file's sha256;
  `GET /exports` says "Cambió desde la descarga anterior". Files are `-provisional` while their range (or, for
  balances, any earlier month) is open. Kinds: journal, trial balance, ledger by account, ITBMS summary, ITBMS per
  document (fiscal number, CUFE), receivables per customer.
- **The ITBMS summary is informative**: grouped by the month documents were posted in (late documents in a separate
  block of the month they were booked in, so a closed month never changes); invoiced and credited base/ITBMS,
  withholdings, and invoices whose ITBMS differs from the configured rate (dated from `ITBMS_RATE_SINCE`). No tax due is
  computed and no form is named; every screen and file carries the note "Pendiente revisión del contador".

### Mercadeo (D15–D27)
- **New service `services/mercadeo` (3018)** with read models fed only by ventas (leads, quotes, visit requests,
  signed contracts), clientes (accounts, contracts; contacts ignored), facturacion (invoiced and collected money) and
  notificaciones (message outcomes, replies, keyword opt-outs). It never talks to a provider: it emits
  `mercadeo.mensaje.solicitado` with the rendered text and notificaciones sends it (`WHATSAPP_MODE` / `EMAIL_MODE`
  simulated outside prod) and answers with `mensaje.enviado|fallido` carrying `correlation.sendId`.
- **Two purposes.** `seguimiento` = two seeded sequences that follow up the person's **own** enquiry
  (`seguimiento_lead_nuevo`, `recordatorio_cotizacion`), only for leads that initiated contact (site form, or an
  inbound WhatsApp that created the lead), bounded in time and stopped by any reply, a visit request, a stage change,
  an accepted quote or an opt-out; ERP-entered leads are never enrolled; sequences are **seeded inactive**.
  `promocional` = campaigns approved by an admin, only to addresses with a staff-recorded opt-in with evidence (no
  public opt-in in Phase 6: it would change public copy). The site's form consent is not a marketing opt-in.
- **Opt-out always wins, only for marketing.** Consent is per address (WhatsApp number or e-mail). notificaciones keeps
  `marketing_suppressions` and applies it only to `mercadeo_mensaje`, when queuing and when dispatching; invoices,
  tickets, reports and signature codes are never suppressed. Opt-out paths: "BAJA"/"STOP" alone by WhatsApp (handled in
  notificaciones in the inbound transaction; from a customer account's number the message **still** becomes
  `whatsapp.recibido` so mesa opens a ticket and `soporte_whatsapp_ilimitado` stays controlled; from a lead or unknown
  number it gets `baja_confirmada` and never becomes a ticket or a lead), the e-mail link (`PORTAL_URL/preferencias/
  <token>` on apps/portal, RFC 8058 one-click, `List-Unsubscribe` + `List-Unsubscribe-Post`), or staff.
- **Send window and caps.** Panamá business hours (Mon–Fri 8–18, Sat 8–12, no Sundays, no national holidays); caps
  counted **per person** over sends whose logical time is in the past window (a future logical time never counts):
  one mercadeo message per 24 h for follow-ups, 1 promotional per 7 days and 4 per 30 days; one campaign reaches a
  person through one channel; at most 30 sends per sweep tick. WhatsApp only to mobile numbers.
- **Meta templates.** Proactive WhatsApp needs a Meta-approved template: each step and campaign message carries an
  optional `waTemplateName`; with `MARKETING_WA_TEMPLATES_REQUIRED` (true by default outside dev/test) a step without a
  template falls back to e-mail (or is skipped `sin_plantilla`) and a campaign without one cannot be approved.
  notificaciones in real mode sends the template message, or free text only inside the 24-hour window. **Approved
  templates are a go-live prerequisite** (runbook §5h). `MARKETING_ENABLED` (false by default outside dev/test) is the
  emergency stop.
- **E-mail replies** go to the sales mailbox (`Reply-To` = `NOTIF_MARKETING_REPLY_TO`); there is no inbound e-mail
  parsing, so staff stop the follow-up with "Respondió por correo".
- **Replay cutover**: mercadeo enrols only for events after `settings.events_since` (written at its first boot);
  notificaciones skips pre-cutover `mercadeo.mensaje.solicitado` but always applies `mercadeo.consentimiento.cambiado`.

### Atribución (D28–D33)
- **First-party capture in apps/web, no third party, no cookie, no copy change**: a client component in the root layout
  keeps the first touch and the last non-direct touch in `localStorage` (`vijor_atr_v1`, 90 days; referrer as origin +
  path; click ids as their kind only) and the forms send `attribution = {…last, at, clickIdKind, firstTouch}`;
  `NEXT_PUBLIC_ATTRIBUTION_STORAGE=session` is the lawyer's fallback. ventas passes it through (`jsonb`, no migration).
- **Channel classification** in mercadeo's domain: paid ads, social networks, organic search, e-mail, WhatsApp, other
  sites, other campaigns, direct, staff-entered; a touch that only has a landing page or an own-site referrer is no
  touch. Campaign links get `utm_source=whatsapp|correo&utm_medium=mensaje&utm_campaign=<code>` automatically, and
  `utm_campaign` matches `campaigns.code`.
- **Single-touch models** (`primer`, `ultimo`) grouped by channel, source/medium or campaign over a lead-creation
  cohort, through visits requested, quotes sent, contracts signed (monthly total as signed), invoiced net (without
  ITBMS) and collected (payments minus refunds, no withholdings); a customer's revenue counts for the lead that brought
  it. CSV export. No weighting, no ad costs.

## Consequences
- Eight new durables, six new subjects (74 → 80), two optional fields; consumer-first deploy: events → notificaciones →
  ventas → contabilidad (wait for lag 0) → mercadeo → apps. Both new services cap their heap
  (`NODE_OPTIONS=--max-old-space-size=192`) and start one after the other on the shared server.
- The accountant owns the chart and the mapping; until a mapping exists a document waits instead of being guessed.
  The books contain only what facturacion emits.
- Closed months are reproducible files instead of stored files: no bucket, no Gotenberg, flat RAM.
- No marketing message can leave the server in dev or staging (simulated modes, `MARKETING_ENABLED`, template
  requirement); the owner switches marketing on per environment when the Meta templates and the lawyer's review exist.
- A promotional WhatsApp to a customer that gets any reply opens a mesa ticket (expected under
  `soporte_whatsapp_ilimitado`).
- Owner, accountant (C1–C8) and lawyer (L1–L5) items are listed in `docs/phase-6-plan.md`.

## Deferred (CONTRACT §0.3)
- Full general ledger: purchases, expenses and payables, input ITBMS (crédito fiscal), payroll, manual journal entries,
  bank and gateway settlement reconciliation (actual vs estimated fees), opening balances, year-end closing, income
  statement and balance sheet, cost centres, multi-currency, native `.xlsx`, automatic close, DGI forms (after Phase 7).
- A customer-data access event for contabilidad/mercadeo reads (known gap next to `confidencialidad_bitacora`).
- facturacion route to record a manual refund after a rejection; when built it emits a new subject that settles
  `reembolsos_por_pagar`.
- Public marketing opt-in on the site (owner + lawyer, item O6); attribution of the floating WhatsApp button; multi-touch
  models, ad costs and ROI, A/B tests, lead scoring, inbound e-mail parsing, recurring campaigns, marketing dashboards.
- Real WhatsApp template sending verified against Meta (credentials phase, Phase 7); retention purge of consent
  evidence and sends (lawyer item L4).
