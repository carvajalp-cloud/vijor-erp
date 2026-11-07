# services/facturacion

Billing and collections (Phase 4, ADR-0012): subscriptions from the signed contract's price snapshot, monthly invoices
with electronic invoicing (PAC, DGI Panamá), automatic charges by card or ACH, retries, reminders, suspension with a
delivered notice, credit notes (first-month guarantee, unserved days, closing SLA credits) and refunds. Port **3016**,
database `vijor_facturacion`, stream `VIJOR_FACTURACION`, Garage bucket `facturas`. Generated from
`tools/gen-service/template` (ADR-0007).

## Rules (the numbers live in `src/domain`, tested with the coverage gate)
- **Bill only from the contract snapshot.** `clientes.contrato.activado` carries the `priceTerms` that ventas signed;
  facturacion has no plan or add-on price read model and never calls catalogo for a price. The combo percent comes only
  from the snapshot (present when support was signed together with Conecta); `/status.comboRule` is informational.
  Extra visits are billed at the price the customer accepted (`extraVisit.unitPrice`, snapshot fallback for older events).
- **Conecta is the management of the customer's own link.** No line source can carry the carrier's service.
- One subscription per signed contract (one component per clientes contract row), one invoice per account and month
  (`FAC-YYYY-NNNNNN`, Panamá year), billed in advance with proration by Panamá days; counted users, extra visits and
  SLA credits go on the next monthly invoice. Every line has a unique business `ref`, so a repeated run never bills twice.
- A subscription whose snapshot does not reproduce the signed monthly total, or has another ITBMS rate, is not billed
  automatically (`warning` `terminos_incompletos` / `tasa_itbms_distinta`, shown in the ERP).
- An invoice reaches the customer and is charged only after PAC authorization and a stored PDF. Fiscal documents are
  never deleted or voided: corrections are credit notes, credited **net** of the combo and never above what is left of
  the invoice. A 0.00 invoice is still sent to the PAC and becomes `pagada` at emission.
- Only `tarjeta` and `ach` can be an automatic method; Yappy is a "pagar ahora" option on the invoice page.
- Dunning: retries after the first attempt, reminders after the due date, the contract's prior notice on day 15 and a
  suspension only when that notice was sent by WhatsApp **and** e-mail (or staff recorded evidence for a channel) long
  enough before, the balance is still open and a service is in force. A payment that leaves nothing long overdue
  reactivates. Suspension is clientes' account status, set from `facturacion.cuenta.suspendida/reactivada`.
- Guarantee: a cancellation inside the first month credits the recurring lines of the first invoice and refunds what
  was paid; the installation (when charged) and accepted extra visits are not credited.
- Termination (template 2026-11-A1): when the last component ends early, the waived installation is charged for the
  full months left of the initial term; never for a renewed period, a provider breach or an eligible SLA exit; leftover
  SLA credits become `credito_sla` credit notes, what does not fit is recorded in `termination.slaCreditUnapplied`.
- Extra users from the RMM count are billed only with `BILLING_COUNTED_USERS=true` (dev/test until the real RMM).

## API (`/api/v1`) — RB = admin, contador, coordinador · WB = admin, contador · A = admin
| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/status` | public | modes, gateways, pull gateways, cutover, last sweep, informational combo rule |
| GET | `/accounts/:accountId/billing` | RB | suspension, balance, subscriptions (frozen `priceTerms`, components, termination), methods, open setups, SLA exit |
| GET | `/invoices` · `/invoices/:id` · `/invoices/:id/pdf` | RB | list (`accountId, status, period, overdue, limit`), detail (incl. `maxWithholding`, the ITBMS a withholding agent may still keep), PDF |
| POST | `/invoices/:id/charge` | WB | charge now (409 `sin_medio_pago`, `factura_sin_saldo`, `cobro_en_curso`) |
| POST | `/invoices/:id/manual-payments` | WB | manual payment, optional ITBMS withholding + certificate |
| POST | `/invoices/:id/dunning/notice-evidence` | WB | staff evidence of the day-15 notice on a channel |
| POST | `/invoices/:id/pac/retry` | WB | resubmit a rejected invoice |
| PUT | `/invoices/:id/dunning` | WB | pause / resume dunning (disputed invoice) |
| GET | `/credit-notes` · `/credit-notes/:id/pdf` | RB | list, PDF |
| POST | `/accounts/:accountId/payment-setups` | WB | new link to register a payment method |
| DELETE | `/payment-methods/:id` | A | deactivate (the newest other active method becomes default) |
| POST | `/accounts/:accountId/reactivate` | A | lift a suspension by hand |
| GET | `/contracts/:contractId/termination-preview` | RB | `exit`, `effectiveDate` (optional only for `no_renovacion`: the current term end), `at` (dev/test only, else 403 `dev_only`: the simulated "now" for the guarantee and SLA-exit windows) → charge, months left, SLA exit, unserved credit |
| GET | `/sla-breaches?accountId=` | RB | breach ledger |
| POST | `/jobs/billing/run` | A | run the sweep now (dev holds skipped) |
| GET | `/public/invoices/:id?token=` · `/pdf` · `/public/credit-notes/:id/pdf?token=` | token | the customer's invoice page (404 on a wrong token) |
| POST | `/public/invoices/:id/pay?token=` | token | pay now with Yappy or tarjeta |
| GET / POST | `/public/payment-setups/:id?token=` · `/start` | token | the method registration page (tarjeta, ACH; consent required) |
| GET / POST | `/webhooks/pagos/:gateway` · POST `/webhooks/pac` | signed | provider notifications (401 on a bad signature, redeliveries are no-ops) |
| POST | `/dev/billing/run` `{at?, accountId?}` | dev | the sweep as of a simulated instant for one account (holds ignored) |
| POST | `/dev/billing/hold` `{on, accountId? \| companyPrefix?}` | dev | keep the interval sweep off an account or a company prefix |
| POST | `/dev/fixtures/billing` `{company: "TEST …"}` | dev | a held TEST account with an emitted simulated invoice and an open setup (e2e) |
| POST | `/dev/pagos/sessions/:sessionId/complete` `{outcome, behaviour?, at?}` | dev, simulated | complete a simulated provider session |
| POST | `/dev/sla-breaches` | dev | record a non-simulated `mesa.sla.incumplido` (mesa's dev breaches are simulated and never credited) |
| GET | `/dev/outbox?subject=` | dev + admin | newest `facturacion.*` outbox rows |

Dev endpoints answer 403 `dev_only` outside `ENV_NAME=dev|test`; the payment simulator also 403 `modo_real` with
`PAYMENTS_MODE=real`. With `BILLING_ENABLED=false` every write that issues, charges or dunns answers 409
`facturacion_desactivada`.

## Events
Publishes (`packages/events/src/facturacion.ts`, money as `{ amount, currency }`): `facturacion.factura.emitida`,
`factura.pagada`, `cobro.fallido`, `factura.vencida`, `cuenta.suspendida`, `cuenta.reactivada`, `nota_credito.emitida`,
`medio_pago.solicitado`, `documento_fiscal.rechazado`, `pago.registrado`, `reembolso.procesado`.

Consumes (one class per producer in `src/events/`, delegating to application methods `(tx, payload, meta)`):
| Durable | Subjects | Action |
|---|---|---|
| `facturacion-on-clientes` | `cuenta.creada`, `cuenta.actualizada` | `account_rm` (always, `last_event_at` guard) |
| | `contrato.activado`, `contrato.renovado`, `contrato.cancelado`, `usuarios.actualizados` | subscriptions, renewal, guarantee/termination, counted users |
| `facturacion-on-mesa` | `sla.incumplido` (non-simulated), `visita.checkout` (`billableExtra`), `visita_extra.anulada` | breach ledgers, extra visits |
| `facturacion-on-ventas` | `cotizacion.aceptada` (`kind visita_extra`) | extra visit accepted + its price |
| `facturacion-on-catalogo` | `regla_descuento.actualizada` | informational `discount_rule_rm` |
| `facturacion-on-notificaciones` | `mensaje.enviado` (`templateCode aviso_suspension`) | delivery of the day-15 notice per channel |

Replay cutover: the first boot writes `settings.events_since`; action events older than it are acknowledged and ignored.

## Sweep
`SweepService.run(now, {accountId?})` every `BILLING_SWEEP_MS`, from `POST /jobs/billing/run` and from
`POST /dev/billing/run`: issue → PAC → PDF + emission → charges + pending payments → dunning → suspensions /
reactivations → closings → refunds → expired setups. Each stage logs its own failure and the next one runs; external
calls (PAC, gateways, Gotenberg for invoices) happen outside database transactions with 2-minute leases; one advisory
lock per account while issuing. No Redis.

## Modes and simulated behaviours
`PAYMENTS_MODE` / `PAC_MODE` = `simulated` (default; refused in prod while `BILLING_ENABLED=true`) or `real` (the
adapters in `src/infrastructure/{payments,pac}` validate their variables at boot; provider mappings are written in
the credentials phase). Simulated documents carry "DOCUMENTO DE PRUEBA SIN VALIDEZ FISCAL" and a `FE-SIM-` CUFE.
- Simulated card/ACH behaviours (the test card of the site, or `behaviour` of `/dev/pagos/.../complete`): `aprobar`,
  `rechazar_1` (rejects the first attempt of each invoice), `rechazar` (always; the last attempt marks the method invalid;
  its refunds are rejected), `colgar` (never answers: the pending payment times out as `sin_respuesta`). ACH settles
  24 h after the attempt, as of the run's `now`.
- Simulated PAC: a receiver RUC starting with `RECHAZO` is rejected, `PACCAIDO` is a technical error (retried).

## Environment
See `.env.example` (CONTRACT §12): base kit variables, `GOTENBERG_URL`, the kit's `S3_*` names, `BILLING_ENABLED`,
modes, PAC and gateway credentials (empty in dev), issuer data, sweep and dunning settings, pending timeouts and the
fee estimates (recorded, never charged to the customer). The dev `.env` is built on the server from the root `.env`
(mode 600).

## Run
```
cp .env.example .env            # fill DATABASE_URL and S3_* in the remote shell, chmod 600
pnpm --filter @vijor/facturacion build && (cd services/facturacion && node --env-file=.env dist/main.js)
curl -s -X POST localhost:3010/api/v1/admin/republish     # the combo rule reaches /status.comboRule
pnpm --filter @vijor/facturacion test                     # stop the running facturacion first (shared dev DB)
pnpm --filter @vijor/facturacion exec vitest run src/domain --coverage   # gate ≥ 90 % lines / 85 % branches
```
Integration tests export `S3_*` and `GOTENBERG_URL` from `.env`, prefix their data with `TEST `, stub Gotenberg/Garage
except in `pac.int.test.ts`, and mark their outbox rows published.

## Holds, fixtures and resetting a dev account
- Demos hold their accounts first (`POST /dev/billing/hold {on: true, companyPrefix: "TEST DEMO4 "}`) so the interval
  sweep never races `/dev/billing/run`; they release the hold at the end.
- `POST /dev/fixtures/billing {company: "TEST E2E …"}` returns `{accountId, subscriptionId, invoiceId, invoiceToken,
  setupId, setupToken}` for the e2e specs (the account stays held).
- A dev account with simulated future instants is reset by cancelling its contracts in clientes
  (`POST /dev/contracts/:id/cancel {at}`), running `/dev/billing/run` once after the effective end (closing) and
  releasing its hold; TEST data can be deleted by account id in FK order (refunds → credit-note lines → credit notes →
  payments → dunning steps → invoice lines → invoices → methods → setups → suspensions → ledgers → subscriptions →
  `account_rm`), as `test/support.ts#removeTestData` does. Fiscal documents of a real environment are never deleted.
