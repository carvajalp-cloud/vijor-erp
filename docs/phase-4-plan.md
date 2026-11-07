# Phase 4 — Facturación + cobros

**Approved to start:** 2026-11-07 ("aprobado hasta la fase final"). Brief §5: *subscriptions, proration, extra users calculated from the RMM count, combo discount, installation promotion with a cap, first-month guarantee, retries and arrears, suspension with notices, gateway and PAC adapters (simulated + real interface).*

The Phase-4 design contract (revision 2, after an internal critique) fixes the decisions, flows, events, APIs, data model and tests. The final shapes go in `docs/events-catalog.md`, `docs/data-model.md` and ADR-0012. This plan is the summary for the owner.

## 1. What ships

| Piece | Phase 4 content |
|---|---|
| `packages/events` | New `facturacion.ts` with 11 events: `factura.emitida`, `factura.pagada`, `cobro.fallido`, `factura.vencida` (3/7/15 days), `cuenta.suspendida`, `cuenta.reactivada`, `nota_credito.emitida`, `medio_pago.solicitado`, `documento_fiscal.rechazado`, `pago.registrado` (every payment, incl. partial, manual and withheld ITBMS, with its fee, for accounting) and `reembolso.procesado`. Optional fields on `clientes.contrato.activado` (the signed price terms, the signed monthly total, the term and the template version) and on `clientes.contrato.cancelado` (exit kind, renewals, number). Optional extra-visit price on ventas' extra-visit reference, and more correlation ids for messages. 55 → 66 events. No enum value is added. |
| `services/facturacion` (new, port 3016) | One subscription per signed contract, billed **only from the contract's price snapshot** (billing never reads catalogue prices). A contract whose snapshot does not add up to the signed monthly total is billed by hand. One monthly invoice per customer on day 1 at 7:00 a. m., with the first month prorated by days. Extra users from the RMM count, accepted extra visits (at the price the customer accepted) and SLA credits go on the next invoice. 10 % combo when support was signed together with Conecta, while Conecta is active; it is gone the month after Conecta ends. Installation is charged once when it was not waived. The electronic invoice goes through the PAC before the customer sees it (simulated for now: "documento de prueba sin validez fiscal"), with per-item ITBMS and our own fiscal numbering. Every correction is a credit note, always net of the combo and never above the invoice. Automatic charge by **card or ACH** (simulated for now); Yappy is a "pay now" option on every invoice and reminder. Retries on days 0, 1, 3 and 7; a payment with no answer expires after 24–72 h. Reminders on overdue days 3, 7 and 15; the 15th is the suspension notice, sent by WhatsApp and e-mail. Suspension on day 18, only if both notices went out at least 48 h earlier and the customer still has a service; reactivation on payment. First-month guarantee: credit note and refund. Early termination per the A1 contract; SLA credits left at the end are returned by credit note. The ITBMS a state customer withholds is recorded with its certificate. Gateway and PAC adapters sit behind interfaces, and the real ones are ready for the provider's details. A switch (`BILLING_ENABLED`) keeps production from issuing anything until the providers exist. |
| `services/clientes` | Passes the signed price terms and monthly total to billing. Cancellation with the customer's date and exit kind (no renewal, early, SLA exit, Vijor's breach). Applies billing's suspension and reactivation to the account. A recount that falls back to the plan is now published. |
| `services/ventas` | The extra-visit quote events carry the price the customer accepted. |
| `services/mesa` | While an account is suspended, tickets still get their number but no SLA clock and no credit, and no visits are scheduled; security incidents keep their notices. On reactivation, those tickets get their clock back from that moment. |
| `services/monitoreo` | No change: it already ignores suspended accounts (proved by the demo). |
| `services/notificaciones` | Customer messages for the payment-method link (card or ACH), invoice, payment received, failed charge, overdue reminders, suspension notice, suspension, reactivation and credit note. Internal alerts for e-invoice rejections, suspensions, manual refunds, refunds the gateway refused, a 15-day debt with no service left, and an undelivered suspension notice. The ticket reply for suspended customers. |
| `apps/web` | Private pages (not indexed): one for each invoice (view, PDF, pay with Yappy or card) and one to register the automatic-payment method (card or ACH) with the authorization text. Two flag-gated texts change so they no longer call Yappy automatic: "Cobro automático por tarjeta o ACH … También puedes pagar con Yappy." |
| `apps/erp` | "Facturación" section (invoices, collections, credit notes). Invoice detail: retry charge, manual payment with optional ITBMS withholding, resend to the DGI, pause collections, record notice evidence. A "Facturación" tab on each customer (frozen prices, warnings, methods, suspension, SLA exit window). Cancellation form with exit kind, date and the computed charge. Flag locks for the billing promises outside dev, which check the real gateways named in the text. |
| Tooling and docs | `pnpm demo:phase4`, e2e `pagos.spec` and `facturacion.spec` (with a dev fixture), Dockerfile and CI for facturacion, SDK, ADR-0012, events catalogue, data model, runbook §5f, `CLAUDE.md` Phase-4 specifics. The Phase-1 demo no longer switches `combo_10` off. |
| Tests | Domain tests: cent-exact tables for proration, combo (with the quote's rounding), extra users, SLA credit and cap, totals and per-item ITBMS, net credit notes, guarantee, termination charge, SLA exit per breach, retries, dunning dates and the Panamá due date, fees and withholding, numbering. Line coverage ≥ 90 %. Integration tests for subscriptions, invoicing, PAC, payments, dunning, termination, clientes, ventas, mesa and notificaciones. e2e for web and erp. Regression of every earlier demo. |
| Demo | `pnpm demo:phase4`, 15 steps: combo contract → payment method → first prorated invoice with e-invoice → failed charge and retry → usage month (extra users, extra visit, SLA credits; simulated breaches ignored) → monthly invoice equal to the contract → dunning to suspension (help desk and monitoring honour it) → payment and reactivation → Conecta cancelled, combo removed → guarantee credit note and refund → early termination charge → fiscal checks → flags switched only when proven → cleanup. The demo accounts are kept away from the automatic run. |

## 2. Decisions inside the phase

- **Billing model:** calendar months billed in advance, one invoice per customer per month, first and last month prorated by Panamá days. Usage (counted users, extra visits) and SLA credits go on the next monthly invoice. A full month equals the signed monthly total. With an unusual combo percent there can be a difference of at most one cent in the ITBMS, because the invoice rounds it per document as the DGI requires.
- **Snapshot only:** prices, combo, SLA credit and installation come from the signed contract. A pre-A1 contract without a snapshot, or one whose snapshot does not add up to the signed total, is never billed automatically.
- **Combo:** applies to support (plan + extra users) when it was signed together with Conecta, for every month that starts with Conecta active. The month in which Conecta ends keeps it. Conecta-only contracts get no combo and no SLA credit.
- **SLA credit:** 10 % of that month's support fee per breached ticket, capped at 100 % of the fee, on the next invoice. Simulated breaches and breaches while suspended never count. Credits left at the end of the contract are returned by credit note.
- **SLA exit:** 3 breaches in 90 days, counting each breached time of each ticket (response and on-site count separately), with notice within 30 days.
- **Guarantee:** cancelling within 30 days credits every monthly charge of that service, net of the combo, and refunds what was paid. The installation (when charged) and accepted extra visits are not refunded.
- **Early termination:** charged only when the installation was waived: its value ÷ 12 × full months left of the first term. There is no charge for no-renewal, renewed periods, an eligible SLA exit or Vijor's breach, and none when only one of two services is cancelled.
- **Collections:** due 5 days after issue (the invoice shows the last day to pay). Charge attempts on days 0, 1, 3 and 7. Reminders on overdue days 3 and 7, and the suspension notice on day 15. Suspension on day 18, only if the notice went out by WhatsApp and e-mail at least 48 h earlier and the customer still has a service. Reactivation as soon as nothing is overdue 15 days or more. Staff may pause collections on a disputed invoice.
- **Payments:** card and ACH are charged by us automatically. Yappy is a "pay now" button on every invoice, not an automatic charge. Card data never touches our servers. Gateway fees and the card acquirer's ITBMS withholding are recorded for accounting and never charged to the customer.
- **E-invoice:** nothing reaches the customer before the PAC authorizes it. We assign the fiscal number, and ITBMS is computed per item. In real mode the customer gets the PAC's printed version with the QR code. Corrections are made only by credit note. Simulated documents are clearly marked as tests and are refused in production.
- **Suspension** is the customer account status in clientes, driven by billing; help desk and monitoring follow it.
- **Copy:** the only site change is the two flag-gated texts about automatic charging (card or ACH; "también puedes pagar con Yappy"). The welcome message, quote and contract keep their A1 wording ("Pago mensual por tarjeta, ACH o Yappy, con factura electrónica"), which stays accurate.
- **Not in this phase:** invoices in the customer portal (Phase 5); accounting entries (Phase 6, which reads the payment and refund events); real PAC and gateways wired to a chosen provider (credentials phase); DGI contingency mode; account credit balance; chargebacks; price adjustment at renewal; Yappy as an automatic charge; monitoring tickets for suspended accounts.

### Flag decisions for the owner
In dev, the demo switches ON `cobro_automatico`, `combo_10` and `garantia_primer_mes`, and only when their steps passed in the same run. `usuario_adicional_automatico` stays OFF until the real Tactical RMM. `precio_congelado_12m` and `salida_por_sla` now have their control (the ERP no longer locks them) but stay OFF until the lawyer reviews those clauses.

In staging and production, the ERP refuses to switch the billing promises ON in these cases:
- the PAC or the payments are simulated;
- billing is switched off;
- for `cobro_automatico`, real card **and** ACH are not both configured.

The lock lives in the ERP screen only. **The owner approves this list before any production switch.**

### Open items for the owner (the default is in force until you decide)
1. Installation not refunded by the guarantee; accepted extra visits still billed in the guarantee month.
2. Due date 5 days; suspension on overdue day 18 after a day-15 notice sent by WhatsApp and e-mail (48 h).
3. SLA credit basis = the month's support fee after the combo, per ticket.
4. Combo kept for the month in which Conecta ends.
5. No early-termination charge when only one of two services is cancelled.
6. **Yappy is not an automatic charge** (changed from the first design). It needs a merchant-initiated Yappy service confirmed by Banco General before it could be one.
7. Combo only when support and Conecta are signed together; adding Conecta later means a new combined quote.
8. A quote with another monthly add-on (outside plan, users and Conecta) is billed by hand.
9. While suspended, monitoring opens no ticket for any RMM alert, security alerts included (staff still see them).
10. ITBMS withheld by state entities is recorded by staff with the certificate.
11. Before production: choose the PAC and the gateways (card processor, ACH bank, Yappy Botón de Pago), get their sandbox credentials and Meta-approved billing templates, and have the lawyer review the payment authorization, the suspension notice, ITBMS on the termination charge, retention of billing evidence and the refund wording. Production starts with billing switched off; the owner reviews the first catch-up invoices before switching it on.

## 3. Done checklist

- [ ] All tests green (domain + API) with the coverage gates of mesa, monitoreo and facturacion; Playwright web (incl. `pagos.spec`), erp (incl. `facturacion.spec`) and tecnico green
- [ ] Migration facturacion `0000_*` generated and read (25 tables); no other migration; `pnpm-lock.yaml` changed only by the new importer, then frozen
- [ ] `pnpm demo:phase0`–`phase3`, `demo:a1` (10/10) and `pnpm demo:phase4` (15/15) on the dev server in one gate, no new dead letters, `combo_10` unchanged by demo:phase1; `cobro_automatico`, `combo_10`, `garantia_primer_mes` ON only when proven; `usuario_adicional_automatico`, `precio_congelado_12m`, `salida_por_sla` OFF
- [ ] READMEs: facturacion (new), clientes, ventas, mesa, notificaciones, apps/web, apps/erp; ADR-0012; events catalogue (66 events) + data model + runbook §5f; `CLAUDE.md` Phase-4 specifics; SDK regenerated
- [ ] Owner informed of the decisions, open items and flag list
- [ ] docs snapshot + git bundle to OneDrive; owner's QA at the end ("luego vemos qa")

## 4. Changes after critique

The first design was reviewed before any code was written. Every defect found is fixed in the contract (§17). These are the changes that matter to the owner:
- **Credit notes are net of the combo and never exceed the invoice.** Before, a guarantee credit could have refunded more than the customer paid.
- **Yappy is no longer called "cobro automático"**, because it needs the customer's approval each time. The two flag-gated site texts now say "tarjeta o ACH" and offer Yappy as a way to pay.
- **The ERP flag lock now checks that real card and ACH gateways exist** before `cobro_automatico` can go ON outside dev.
- **A payment method registered after the first invoice now triggers the charge.** A payment left pending with no answer expires and the retries continue.
- **The SLA exit counts every breached time of every ticket** (response and on-site separately), as the contract clause says. SLA credits left at the end of a contract are returned by credit note instead of being lost.
- **No suspension notice is sent to a customer who has no service left** (a closing invoice, or a balance after the guarantee); staff get an internal alert instead.
- **The due date shown to the customer is the last day to pay,** consistent with the reminder count.
- **Extra visits are billed at the price the customer accepted** (ventas now sends it).
- **The suspension notice must go out by WhatsApp and e-mail**, as the contract says. Staff can record evidence when one channel fails.
- **Billing can be switched off** (`BILLING_ENABLED`), so production can run before the providers exist without billing anyone.
- Smaller fixes:
  - payment and refund events for accounting;
  - invoice numbers by Panamá year;
  - zero-total invoices;
  - disputed invoices no longer block reactivation;
  - ITBMS withholding;
  - per-item ITBMS and our own fiscal numbers for the DGI;
  - mesa restarts the SLA clock on reactivation;
  - the Phase-1 demo stops switching `combo_10` off;
  - a dev fixture for the e2e tests;
  - Yappy's webhook format;
  - the right storage variable names;
  - money in events in the shared format;
  - a gate tuned for the 2-vCPU server.
