# services/contabilidad

Contabilidad module (Phase 6, ADR-0014, CONTRACT §D1–D14). A double-entry journal fed **only by facturacion events**, a configurable chart of accounts, monthly periods with close/lock, corrections only by reversing entries, and CSV exports for the external accountant. Port **3017**, database `vijor_contabilidad`, stream `VIJOR_CONTABILIDAD`.

> Every accounting and tax text here is **"pendiente revisión del contador"**: the default chart, the role mapping, the ITBMS summary and the export columns are a starting point the accountant reviews and edits before production. Nothing tax-legal is computed beyond what is configured (ITBMS 7 % output tax only; no tax due, no DGI form).

## Layout
`src/domain` pure rules (roles, posting rules, mapping, periods, reports, ITBMS, CSV, numbering; coverage gate 90 % lines / 85 % branches) → `src/application` use cases → `src/infrastructure` Drizzle schema and env → `src/http` controllers + Zod DTOs → `src/events` consumers (one class per producer).

## Events
| Direction | Subject | Notes |
|---|---|---|
| in (`contabilidad-on-facturacion`) | `facturacion.factura.emitida`, `.pago.registrado`, `.nota_credito.emitida`, `.reembolso.procesado` | one `source_documents` row per business key (`factura:<id>`, `pago:<id>`, `nota_credito:<id>`, `reembolso:<id>`); a redelivery or a replay with a new event id posts nothing twice |
| in (`contabilidad-on-clientes`) | `clientes.cuenta.creada`, `.cuenta.actualizada` | company, RUC and DV only (`customer_rm`, `last_event_at` guard); contacts — which may carry temporary passwords — are never read |
| out | `contabilidad.asiento.pendiente` | once per document (`alerted_at`); `factura_desconocida` only after `ACCOUNTING_ALERT_DELAY_MS` |
| out | `contabilidad.periodo.cerrado`, `contabilidad.periodo.reabierto` | notificaciones e-mails the accountant (`NOTIF_ACCOUNTANT_EMAIL`) and alerts the staff |

`factura.pagada`, `cobro.fallido`, `factura.vencida` and suspensions carry no entry (`pago.registrado` already carries the cash).

**Boot order (deviation from F1 step 5):** the kit's `EventBus.start()` starts every registered durable together after `listen` (and `subscribe()` after `start()` throws), so the facturacion durable is not deferred until the clientes lag is 0. Correctness does not depend on it: the third-party name comes from the money event and RUC/DV unknown at posting (`third_party_pending`) are resolved through `customer_rm` at export.

## Roles (D3) and posting rules (D6)
Rules in `src/domain/rules.ts` speak **roles**, never account numbers; `account_roles` maps each of the **22 roles** to an account (ERP "Plan de cuentas" › "Conceptos y cuentas"). The default chart `pyme_pa_v1` (24 accounts, `src/application/chart.seed.ts`) is loaded once at boot when the chart is empty. An entry stores the resolved account and **snapshots** its code and name, and the third party's name/RUC/DV, so a later mapping or chart change never rewrites history.

| Document | Entry (role: Dr / Cr) |
|---|---|
| Invoice | `cxc_clientes` Dr total; discounts Dr (`descuento_combo`, `credito_sla`, `descuento_otros`); revenue Cr per line source (`ingreso_soporte`, `ingreso_conecta`, `ingreso_instalacion`, `ingreso_visitas`, `ingreso_terminacion`); `itbms_por_pagar` Cr |
| Payment | funds of the channel Dr (`por_liquidar_tarjeta` / `_ach` / `_yappy`, manual → `banco_principal`), `cxc_clientes` Cr; estimated fee `comisiones_cobro` Dr / funds Cr; acquirer withholding `itbms_retenido_tarjeta` Dr / funds Cr; `retencion` → `itbms_retenido_clientes` Dr / `cxc_clientes` Cr |
| Credit note | `nc_<reason>` Dr (net), `itbms_por_pagar` Dr, `cxc_clientes` Cr |
| Refund `aprobado` | `cxc_clientes` Dr, funds of the channel Cr |
| Refund `manual` / `rechazado` | `cxc_clientes` Dr, `reembolsos_por_pagar` Cr ("pendiente de pago manual"; settling it is a later phase) |

Every entry is balanced (domain `assertBalanced` + DB `CHECK`s), numbered `AS-YYYY-NNNNNN` from `entry_counters` (`FOR UPDATE`), and simulated documents (`pacSimulated`, inherited by payments, credit notes and refunds from the invoice's source document) are flagged "Documento de prueba"; with `ENV_NAME=prod` a simulated document is `ignorado documento_simulado` and alerted.

## Pending documents — how to fix or dismiss one
A document that cannot post stays `pendiente` with an `error_code` and one alert:
- `rol_sin_cuenta` — map the missing concepts (`PUT /roles/:role`); pending documents are retried right after the change and every `ACCOUNTING_RETRY_MS` (60 s).
- `factura_desconocida` — a payment, credit note or refund arrived before its invoice; it posts by itself when the invoice arrives (alert only if still pending after `ACCOUNTING_ALERT_DELAY_MS`).
- `datos_invalidos`, `descuadre`, `documento_simulado` — will never post: **dismiss** it with a reason (`POST /source-documents/:id/dismiss {reason ≥ 10}`, admin/contador, audited). ERP text: "El documento queda sin asiento. Tu contador debe registrarlo por fuera." A dismissed document no longer blocks a close.

## Periods (D9–D11)
Panamá calendar months, created lazily `abierto`. **Close** (`POST /periods/:period/close`, admin/contador) needs: the month ended in Panamá time, no `pendiente` document dated in it, and the `contabilidad-on-facturacion` lag 0 (`datos_en_camino` otherwise; an unreadable lag never closes). Dev/test only: `{ at }` replaces "now". Posting takes the period row `FOR SHARE`, the close `FOR UPDATE`, so they never interleave. A document dated in a closed month posts in the first open month (entry date = its first day, `late`, memo "· documento de <mes> (período cerrado)"). **Reopen** is admin-only with a reason and never moves late entries back.

## Corrections (D12)
No route updates or deletes an entry or a line. `POST /entries/:id/reverse {reason, repost}` creates the mirror entry (`reverso:<id>`) in the original month while it is open (else the first open month ≥ today) and, with `repost: true`, re-posts the source document with the **current** mapping (`asiento:<docKey>#<n+1>`). A reversal cannot be reversed; an entry is reversed at most once.

## Exports and reproducibility (D13, §10)
CSV generated on demand and **streamed** in batches of 500 (UTF-8 with BOM, comma, CRLF, decimal point, ISO dates, Spanish headers, RUC and DV in separate columns, formula guard on text cells): `journal.csv` (Diario), `trial-balance.csv`, `ledger.csv`, `itbms.csv`, `itbms-detalle.csv`, `cxc.csv`. Every cell comes from snapshots taken at posting, so a closed month's journal, ITBMS summary and detail are **byte-identical** on every download (the only mutable cells: RUC/DV that were unknown at posting). Each download writes `export_log` (sha256 of the exact bytes, rows, parameters, user); `GET /exports` flags `changedSinceLast`. Files get `-provisional` when a month of the range is open (journal, ITBMS, detail) or any month ≤ `to` is open (trial balance, ledger, receivables). The ITBMS summary is informative and grouped by **posting** month, late documents in a separate "Documentos tardíos" block.

## API (`/api/v1`)
| Method · path | Roles |
|---|---|
| `GET /status` | public |
| `GET /accounts` · `POST /accounts` · `PATCH /accounts/:id` | admin, contador |
| `GET /roles` · `PUT /roles/:role` | admin, contador |
| `GET /entries` · `GET /entries/:id` · `POST /entries/:id/reverse` | admin, contador |
| `GET /source-documents` · `POST /source-documents/:id/retry` · `POST /source-documents/:id/dismiss` | admin, contador |
| `GET /periods` · `POST /periods/:period/close` | admin, contador |
| `POST /periods/:period/reopen` | admin |
| `GET /reports/trial-balance` · `/ledger` · `/itbms` · `/itbms-detail` · `/receivables` | admin, contador |
| `GET /exports` · `GET /exports/{journal,trial-balance,ledger,itbms,itbms-detalle,cxc}.csv` | admin, contador |
| `GET /dev/outbox` | admin, dev|test only (`dev_only`) |

Errors are problem details with a Spanish `detail` and a `code` (`codigo_existe`, `cuenta_usada`, `cuenta_asignada`, `cuenta_inactiva`, `ya_revertido`, `es_reverso`, `sin_periodo_abierto`, `no_pendiente`, `periodo_en_curso`, `documentos_pendientes`, `datos_en_camino`, `ya_cerrado`, `ya_abierto`, `solo_desarrollo`, `periodo_invalido`, `motivo_requerido`). A trial balance whose movements do not balance (a defect the DB CHECKs should make impossible) answers 500 `error_interno`; the detail goes only to the log.

Entry views (`GET /entries`, `GET /entries/:id`, the reverse response) also carry `businessKey` (`asiento:<docKey>#<revision>` or `reverso:<entryId>`), additive to CONTRACT §5.1. `PATCH /accounts/:id` accepts `name`, `active` and also `code` and `kind` (refused with `cuenta_usada` once the account has movements); the ERP sends only `name` or `active`.

## Environment
`SERVICE_NAME=contabilidad`, `PORT=3017`, `DATABASE_URL` (password from the root `.env` `PG_PASS_CONTABILIDAD`), `NATS_URL`, `KEYCLOAK_*`, `AUTH_DISABLED=true` (dev only), `ENV_NAME`, `ITBMS_RATE=0.07`, `ITBMS_RATE_SINCE` (mismatch check only for documents dated on/after it), `ACCOUNTING_RETRY_MS=60000`, `ACCOUNTING_ALERT_DELAY_MS=600000`, `ERP_URL`, `NODE_OPTIONS=--max-old-space-size=192`. `.env` mode 600.

## Run and test
```
pnpm --filter @vijor/contabilidad build
(cd services/contabilidad && nohup node --env-file=.env dist/main.js > /tmp/contabilidad.log 2>&1 &)
pnpm --filter @vijor/contabilidad exec vitest run src/domain --coverage   # domain gate
pnpm --filter @vijor/contabilidad test                                    # stop the running service first
```
Integration tests share the dev database: they use only **2001** periods (never the current month), delete their rows in `afterAll`, restore role mappings in `finally` and mark their outbox rows published. On the first start the durables replay up to 30 days of facturacion and clientes (idempotent); wait for `/status.lag` 0.
