# ADR-0012 — Billing: subscriptions from the signed snapshot, e-invoice first, gateway and PAC adapters

**Status:** accepted (2026-11-07, Phase 4; the owner's "aprobado hasta la fase final, luego vemos qa" covers every
remaining phase) · **Deciders:** owner, Claude

## Context
The brief (§2, §5, §7) asks Phase 4 for "suscripciones, prorrateo, usuario adicional calculado desde el conteo del
RMM, descuento combo, promoción de instalación con tope, garantía del primer mes, reintentos y morosidad, suspensión
con avisos, adaptadores de pasarela y de PAC (simulados + interfaz real)", and its promises table ties several public
promises to billing: the 10 % combo that "se retira sola al cancelar", the automatic SLA credit, the first-month
guarantee ("cancelación en 30 días = nota de crédito automática") and "Cobro automático — reintentos; recordatorios a
3, 7 y 15 días; suspensión con aviso; factura electrónica emitida sola".

The market-study corrections (CORRECTIONS §7, binding since amendment A1) add four constraints: **a PAC is
mandatory** (Res. 201-6299 of 2025: the DGI's free invoicer is unusable above B/.36,000 a year or 100 documents a
month); collection costs are real (Yappy Comercial 1 % + ITBMS, min $0.02, cap $10.70; PagueloFacil 3.5 % + $0.50;
card acquirers withhold 50 % of the ITBMS); **never invoice the carrier's service** (Conecta is IT management of the
customer's own link, ADR-0011); and **bill only from the contract's price snapshot**, never from today's catalogue.
A1 also fixed the contract template `2026-11-A1`, whose clauses «Precio y forma de pago», «Garantía del primer mes»,
«Terminación anticipada», «Niveles de servicio», «Salida por incumplimiento reiterado» and «Suspensión» billing must
follow literally.

No provider has been chosen and no credential exists: not for a PAC, Yappy, a card processor or an ACH bank.

## Decision
1. **One subscription per signed contract** (keyed by the ventas contract id), with one component per clientes
   contract row (`soporte`, `internet`), so the installation, the combo and the snapshot belong to the signed
   contract and are never billed twice (P1).
2. **Terms only from the snapshot.** `clientes.contrato.activado` passes through `priceTerms`, `termMonths`,
   `templateVersion` and the whole contract's `signedMonthlyTotal` of `ventas.contrato.firmado`. facturacion has **no
   plan or add-on price read model** and never asks catalogo for a price; the combo percent is the snapshot's
   `comboPercent` only (present when support was signed together with Conecta). A contract without a snapshot, or
   whose snapshot does not reproduce the signed total within $0.01, is `sin_terminos` and billed by hand. The only
   other price billing accepts is the one the customer accepted on an extra-visit quote (`extraVisit.unitPrice`) (P2,
   P5, §17 M1/M3/H9).
3. **Calendar-month billing in advance, one invoice per account and month** (`FAC-YYYY-NNNNNN`, Panamá year),
   prorated by Panamá calendar days for partial months; usage (counted users, accepted and checked-out extra visits)
   and SLA credits are billed in arrears on the next monthly invoice. Every line has a unique business `ref`, so a
   repeated sweep never bills twice (P3, P4, P6–P8).
4. **The e-invoice is authorized before anything else.** An invoice reaches the customer and is charged only after
   the PAC authorized it (CUFE stored) and its PDF is stored; fiscal documents are never deleted or voided, and
   **credit notes are the only correction**, credited **net** of the combo and never above what is left of the
   invoice. Discounts reach the PAC as discounts allocated to items, never as negative items; per-item ITBMS adds up
   to the invoice ITBMS; the issuer assigns its own fiscal numbers (P10, P13, §17 B1, §17.4).
5. **Adapters behind interfaces.** `PaymentGateway` (Yappy, card, ACH; `mode` `pull` for card/ACH, the only methods
   on file, and `page` for Yappy, a pay-now option only, never "cobro automático") and `ElectronicInvoiceProvider`
   (PAC). Each has a simulated implementation (dev/test; refused with `ENV_NAME=prod`; simulated documents carry
   "DOCUMENTO DE PRUEBA SIN VALIDEZ FISCAL" and `FE-SIM-` CUFEs) and a real skeleton that validates its configuration
   at boot and verifies webhooks (header HMAC for card/ACH, query hash for Yappy's Botón de Pago) but fails with a
   clear error until the provider mapping is written. Card data never touches our servers (hosted page, SAQ-A); fees
   and the acquirer's ITBMS withholding are recorded, never charged to the customer (P14, P20, P21, §17 B4/M14).
6. **Retries and dunning**: attempts at emission and at 09:00 Panamá on day +1, +3, +7; reminders on due date +3,
   +7 and +15 (the contract's prior notice of suspension); **suspension** on due date +18 only when the day-15 notice
   was sent on WhatsApp **and** e-mail (or staff recorded evidence) at least 48 h earlier, the balance is still due
   and a service is in force (P15, §17 H7/M7).
7. **Suspension is an account status owned by clientes**, driven by `facturacion.cuenta.suspendida` /
   `reactivada`; mesa (SLA-exempt tickets, no visits), monitoreo (no tickets) and notificaciones (a dedicated
   answer) honour it from `clientes.cuenta.actualizada`. A payment that leaves nothing overdue ≥ 15 days reactivates
   the account and mesa restarts the clocks of the tickets it exempted (P16, P17, §17 M4).
8. **First-month guarantee and termination per template 2026-11-A1**: a cancellation inside 30 days credits every
   recurring line of that component (net, plus ITBMS) and refunds what was paid through the original gateway; the
   early-termination charge is the waived installation × full months left ÷ term, only for an `anticipada` exit in the
   initial term with the clause; zero for the guarantee, non-renewal, a renewed period, a provider breach and an
   eligible SLA exit. Billing decides SLA-exit eligibility from its own breach ledger (≥ 3 breaches, ticket × kind, in
   90 days) (P10–P12, §17 H4/H5).
9. **An in-process sweep with business-key idempotency**, not Redis: every `BILLING_SWEEP_MS` the stages issue →
   PAC → emit → charge → dunning → suspend/reactivate → close → refunds → expire setups run in order, each item
   claimed with a lease and an advisory lock per account, external calls outside transactions. `BILLING_ENABLED=false`
   (the staging/prod default until credentials) keeps subscriptions and ledgers and issues, charges and dunns nothing.
   Dev runs the sweep as of a simulated instant for one account (`/dev/billing/run {at, accountId}`) and holds demo
   accounts away from the interval sweep (P18, P19, §17 H1/M11).

## Consequences
- No cross-module reads: billing learns everything from events (clientes, mesa, ventas, catalogo, notificaciones) and
  publishes 11 `facturacion.*` events (66 in total); clientes, notificaciones and mesa gained the consumers and
  deltas that honour suspension.
- **A price change never alters a signed contract**: the catalogue can move (ADR-0011) and every subscription keeps
  billing its snapshot; this is the control behind `precio_congelado_12m` (still OFF until the lawyer).
- **Conecta only ever bills the IT service** per site, named from the snapshot; the line-source enum has no carrier
  source, so a carrier charge cannot be expressed.
- Switching to real providers is configuration plus one mapping function per provider (and its sandbox test) in the
  credentials phase; the DGI rules (document types, CUFE format, discount mapping, QR on the CAFE, contingency) must
  be validated against the chosen PAC's certification checklist first (T8).
- Not handled yet: DGI contingency (issuing while the PAC is down), debit notes, an account credit balance (a leftover
  SLA credit at closing becomes a credit note, or is shown to staff for a transfer), chargebacks and disputes, card
  updater, multi-currency, Yappy as an automatic method (needs a verified merchant-initiated API, owner item O7).
- The flag lock that keeps the billing promises off in staging/prod until real providers exist lives in the ERP
  only (owner item O13); catalogo's `PUT /flags/:key` still accepts any admin call.
- Scaling limit: Gotenberg renders one PDF at a time inside the sweep — fine for the pilot volume.
