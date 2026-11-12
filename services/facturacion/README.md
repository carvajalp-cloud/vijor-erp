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
- Extra users from the counted users are billed only with `BILLING_COUNTED_USERS=true` (dev/test until Vijor NetOps
  really counts). Since Phase 8 (ADR-0016) the count is the **NetOps device count** reaching facturacion through clientes
  (`clientes.usuarios.actualizados {source "netops_count"}`; `rmm_count` is historical); facturacion's consumer and
  money path are unchanged, and the content flag `usuario_adicional_automatico` stays OFF.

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
| POST | `/dev/fixtures/billing` `{company: "TEST …", accountId?}` | dev | a held TEST account (new or the given one) with an emitted simulated invoice and an open setup (e2e) |
| POST | `/dev/pagos/sessions/:sessionId/complete` `{outcome, behaviour?, at?}` | dev, simulated | complete a simulated provider session |
| POST | `/dev/sla-breaches` | dev | record a non-simulated `mesa.sla.incumplido` (mesa's dev breaches are simulated and never credited) |
| GET | `/dev/outbox?subject=` | dev + admin | newest `facturacion.*` outbox rows |

### Customer portal (Phase 5, ADR-0013, CONTRACT §5.3) — P = `@PortalAccount()`
The account comes **only** from the token: role `cliente` + `accountId` claim, no staff role, and `azp portal` for a
verified token (anything else → 403 `solo_clientes`, also the dev admin and staff who are also customers). Every query
filters `tenant_id = TENANT_ID AND account_id = <account>`; an id of another account or tenant → 404. In dev
(`AUTH_DISABLED=true`) the portal and the tests act as a customer with the kit's `x-vijor-dev-user` header.

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/portal/invoices` | P | `{ invoices, creditNotes }`: invoices `emitida/pagada/acreditada` (never drafts or rejected) with `status` `pendiente`/`vencida`/`pagada`/`acreditada` (`vencida` = balance > 0 and today in Panamá after the Panamá due date), `fiscalNumber`, `cufe`, `testDocument`, money `{amount,currency}` (ITBMS included) and `payUrl` (the tokenized `/factura/<id>` page) while there is a balance; emitted credit notes with their invoice number |
| GET | `/portal/invoices/:id/pdf` · `/portal/credit-notes/:id/pdf` | P | PDF as `attachment; filename="<number>.pdf"`; 404 "No encontramos esta factura." / "No encontramos esta nota de crédito." |
| GET | `/portal/billing` | P | `{ method: {gateway,label} \| null, autopay, balanceDue, overdue, suspended, pendingSetup: {url,expiresAt} \| null }` |
| POST | `/portal/payment-setups` | P | `{ url, expiresAt, reused }`: reuses the newest open setup or creates a `manual` one with `created_by` = the portal user's `sub`; **no** `medio_pago.solicitado` (the link is on screen); 409 `cuenta_cancelada` "Tu cuenta ya no tiene servicios activos." without a subscription in force |

### Access log (Phase 5, D14/D15)
Reads of one account's data emit `facturacion.consulta.registrada` (kit `AccessRecorder`, throttled 10 min per actor,
account, resource, id and action; recording never fails a request) for staff and portal users: `GET
/accounts/:accountId/billing`, `GET /invoices?accountId=`, `GET /credit-notes?accountId=` (resource `facturas`),
`GET /sla-breaches?accountId=` (`sla`), `GET /invoices/:id` (`factura`, label = number), the staff and portal PDFs
(`factura` / `nota_credito`, action `descarga`), `GET /portal/invoices` (`facturas`), `GET /portal/billing` and
`POST /portal/payment-setups` (`medio_pago`). Lists without an account filter and the tokenized public pages (the
customer's own link) are not recorded. reportes stores the events in the customer's Bitácora.

`facturacion.nota_credito.emitida` carries `invoiceBalanceAfter` (the credited invoice's stored balance after the note,
read in the emitting transaction); reportes uses it and never derives a balance.

Dev endpoints answer 403 `dev_only` outside `ENV_NAME=dev|test`; the payment simulator also 403 `modo_real` with
`PAYMENTS_MODE=real`. With `BILLING_ENABLED=false` every write that issues, charges or dunns answers 409
`facturacion_desactivada`.

## Events
Publishes (`packages/events/src/facturacion.ts`, money as `{ amount, currency }`): `facturacion.factura.emitida`,
`factura.pagada`, `cobro.fallido`, `factura.vencida`, `cuenta.suspendida`, `cuenta.reactivada`, `nota_credito.emitida`,
`medio_pago.solicitado`, `documento_fiscal.rechazado`, `pago.registrado`, `reembolso.procesado`,
`consulta.registrada` (Phase 5 access log).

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

## Metrics (Phase 7, CONTRACT §10.1)
`GET /metrics` (kit, outside `/api`; off with `METRICS_ENABLED=false`) adds `src/infrastructure/metrics.ts`:
`vijor_billing_last_sweep_timestamp_seconds` (end of the last all-accounts run — interval tick or `/jobs/billing/run` —
kept in memory by `SweepService.lastSweepAt`; recorded on **every** tick, also with `BILLING_ENABLED=false`, so A8 never
fires on a first deploy with billing off; the process start until the first run), `vijor_billing_sweep_interval_seconds`
(`BILLING_SWEEP_MS / 1000`), `vijor_billing_enabled` (1/0), `vijor_billing_invoices_awaiting_pac` (invoices and credit
notes in `borrador` + PAC `pendiente` issued more than 1 h ago; A23) and `vijor_billing_charges_failed_24h` (automatic
charges `rechazado` in the last 24 h; A24). Proven by `test/metrics.int.test.ts` (booted with `BILLING_ENABLED=false`).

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
- `POST /dev/fixtures/billing {company: "TEST E2E …", accountId?}` returns `{accountId, subscriptionId, invoiceId,
  invoiceToken, setupId, setupToken}` for the e2e specs (the account stays held). With `accountId` (Phase 5: the account
  of a clientes `/dev/fixtures/portal` user) the account is reused, `account_rm` is filled from the body only if
  missing, and a repeated call returns the same subscription and invoice (a silent setup is created when none is open).
- A dev account with simulated future instants is reset by cancelling its contracts in clientes
  (`POST /dev/contracts/:id/cancel {at}`), running `/dev/billing/run` once after the effective end (closing) and
  releasing its hold; TEST data can be deleted by account id in FK order (refunds → credit-note lines → credit notes →
  payments → dunning steps → invoice lines → invoices → methods → setups → suspensions → ledgers → subscriptions →
  `account_rm`), as `test/support.ts#removeTestData` does. Fiscal documents of a real environment are never deleted.
