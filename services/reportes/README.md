# services/reportes

Phase 5 (ADR-0013, `docs/phase-5-plan.md`): the **monthly report** of every customer (previous Panamá month, generated on
day 1 at 08:00 Panamá, PDF in Garage, sent by WhatsApp and e-mail through notificaciones) and the **access log**
(bitácora de accesos) the customer reads in the portal. Port **3019**, database `vijor_reportes`, stream `VIJOR_REPORTES`,
bucket `reportes`.

reportes never reads another service's database or API: everything comes from its own read models, fed by events
(ADR-0004). Balances are taken as delivered by facturacion's events (`pago.registrado.balanceAfter`,
`nota_credito.emitida.invoiceBalanceAfter`, `factura.pagada` = 0.00) and never derived; the PDF says
"Este reporte no es un documento fiscal.".

## Layout
- `src/domain` (owner rep-domain) — pure rules: Panamá time (`time.ts`), schedule and backoff (`schedule.ts`),
  eligibility, metrics, the model (`report.ts`), es-PA formats, money (decimal.js). Coverage gate:
  `pnpm --filter @vijor/reportes exec vitest run src/domain --coverage` (90 % lines / 85 % branches).
- `src/infrastructure/pdf` (owner rep-domain) — `renderReportHtml(model)`; Gotenberg turns it into the PDF.
- `src/infrastructure/db` — 12 tables + the kit's 4 = **16** (`drizzle/0000_*`, `drizzle/0001_*` Phase 8): `settings`,
  `account_rm`, `contract_rm`, `ticket_rm`, `visit_rm`, `technical_report_rm`, `equipment_rm`, `invoice_rm`,
  `credit_note_rm`, `m365_change_rm`, `access_log`, `monthly_reports`. Every row has `tenant_id` and every query filters
  `tenant_id = TENANT_ID`. Phase 8 dropped the RMM-era read models `alert_rm`, `link_incident_rm`, `backup_day_rm` and
  `device_count_rm` (their data lives in Vijor NetOps).
- `src/application` — `read-models.service.ts` (event → read model, `last_event_at` guards), `access-log.service.ts`
  (rows, listing, portal sign-in, download-link row, daily purge), `direct-access.sink.ts` (reportes' own
  `@CustomerData` accesses go straight to `access_log`), `reports.service.ts` (rows, claims, generation, delivery
  marks, views), `sweep.service.ts` (`ReportsSweep`), `lag.service.ts` (JetStream lag), `settings.service.ts` (holds).
- `src/events` — one consumer per producer: `reportes-on-clientes`, `-mesa`, `-integraciones`, `-facturacion`,
  `-notificaciones`.
- `src/http` — portal, staff, public (token link), dev and status controllers.

## API (`/api/v1`)
| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/status` | public | `{ envName, reportsEnabled, sendHour, lastSweepAt, nextDue, pending, failed, storageOk, gotenbergOk, lag, oldestEventAt }` — `lag` = `num_pending + num_ack_pending` of the five durables; `oldestEventAt` = first message of each producer stream |
| GET | `/portal/reports` | portal (`@PortalAccount`) | the account's generated reports (recorded `reportes`) |
| GET | `/portal/reports/:id/pdf` | portal | PDF (recorded `reporte`/`descarga`); another account's id → 404 "No encontramos este reporte." |
| GET | `/portal/access-log?quien=vijor\|equipo\|todos&desde&hasta&limit&cursor` | portal | `{ items, nextCursor }`; `vijor` = staff + remote sessions, `equipo` = the customer's people, `sistema` rows only under `todos` |
| POST | `/portal/sessions` | portal | 204; one `portal_login` row per user and account per 10 min (no `@CustomerData`) |
| GET | `/accounts/:id/reports` | admin, coordinador, contador, ventas | reports with attempts, error and delivery per channel (`sin_destinatario` when `account_rm` lacks the WhatsApp or e-mail) |
| GET | `/reports?period=&status=` | same | list across accounts |
| GET | `/reports/:id/pdf` | same | PDF (recorded in the account's log) |
| GET | `/accounts/:id/access-log` | admin, coordinador | same shape as the portal (recorded `bitacora`) |
| POST | `/jobs/reports` | admin | `{ at? }` → the sweep now (holds and `REPORTS_ENABLED` honoured) |
| GET | `/public/reports/:id/pdf?token=` | public | the tokenized download (48 hex, constant-time; wrong, expired or not generated → 404); recorded as `sistema` "Enlace de descarga" |
| POST | `/dev/reports/run` | public + dev gate | `{ at, accountId?, simulateFailure? }` → `{ due, created, generated, failed, skipped }`; with `accountId` holds and `REPORTS_ENABLED` are ignored |
| POST | `/dev/reports/hold` · `/dev/reports/release` | public + dev gate | `{ accountId }` or `{ prefix: "TEST …" }` → `{ holds }` |
| GET | `/dev/reports/preview?accountId&period` | public + dev gate | the model computed now, nothing stored |
| GET | `/dev/outbox?subject=` | admin + dev gate | `reportes.*` outbox rows |

The dev gate answers 403 `dev_only` unless `ENV_NAME` is `dev` or `test`.

## Events
Publishes (outbox, same transaction as the row): `reportes.reporte_mensual.generado` (link `PORTAL_URL/r/<id>?token=…`,
`portalUrl` = `PORTAL_URL/reportes`, summary, `testData` outside prod) and `reportes.reporte_mensual.fallido`.

Consumes:
- clientes: `cuenta.creada` (contacts and their temporary passwords are never read), `cuenta.actualizada` (snapshot
  with contracts: republish eligibility), `contrato.activado|renovado|cancelado`, `microsoft.usuario_cambiado`
  (`m365_change_rm` + log row `m365:<changeId>`), `consulta.registrada`.
- mesa: `ticket.creado|actualizado|resuelto|cerrado`, `sla.incumplido` (`simulated false` only), `visita.checkin`
  (on-site fields) and `visita.checkout` on the same `visit_rm` row, `equipo.inventariado`, `consulta.registrada`.
- integraciones (Phase 8, durable `reportes-on-integraciones`): `acceso.registrado` (remote access audited by Vijor
  NetOps → log row `sesion_remota`, id = `accessId` (`netops:<id>` | `netops-delivery:<id>`), producer
  `integraciones`, `detail.hostname` = `device`), `informe_tecnico.publicado` (`technical_report_rm`, newest
  `publishedAt` wins) and `consulta.registrada` (producer `integraciones`). Old `rmm:<sessionId>` / producer
  `monitoreo` rows of the access log stay.
- facturacion: `factura.emitida|pagada|vencida`, `pago.registrado` (`balance = balanceAfter`), `nota_credito.emitida`
  (balance only from `invoiceBalanceAfter`), `cuenta.suspendida|reactivada`, `consulta.registrada`.
- notificaciones: `mensaje.enviado|fallido` with `correlation.reportId` (delivery marks; internal alerts ignored),
  `consulta.registrada`.

New durables replay their streams from the start (handlers are idempotent). Streams keep 30 days: in an environment
where reportes starts later, run clientes `POST /api/v1/admin/republish` (accounts and contracts) and check
`/status.oldestEventAt`; older invoices and equipment appear when they change again (runbook §5g).

## The report since Phase 8 (ADR-0016, model `version: 2`)
The monthly report is **commercial**: tickets and SLA de atención, visitas, facturas y saldo, Microsoft 365, accesos
(bitácora), the active **manual** equipment of mesa's register (`devices`; RMM rows are history and never counted) and
`technical { netopsTickets, linkTickets, report }`: tickets Vijor NetOps requested in the period (kinds `alerta_rmm` /
`enlace`, shown as "Avisos técnicos atendidos: N (internet caído: M)") and the link to the NetOps technical report of
the period. The PDF section "Informe técnico" says, with the link: "El detalle técnico del mes (equipos, respaldos,
alertas y disponibilidad de tus enlaces) está en el informe técnico de Vijor NetOps: <url>"; without it: "… va en un
informe técnico aparte; el de este mes todavía no está disponible.". No alert, backup or link-availability section is
left. `reportes.reporte_mensual.generado` stays **v1** and carries the optional `technicalReport { url, period }` only
with a link; summary meanings: `criticalAlerts` = NetOps tickets that are not link outages, `linkOutages` = `enlace`
tickets, `backupOkPercent` = always `null`, `devicesManaged` = active manual equipment. A stored v1 model is never
re-rendered (every claim rebuilds the model from the read models).

## Schedule and idempotency
- `ReportsSweep` runs in-process every `REPORTS_SWEEP_MS` (first run 30 s after boot; no Redis). Due = day 1 at
  `REPORT_SEND_HOUR`:00 Panamá for the previous month; after day 1 a missed report is generated the same month and
  marked `late`.
- Eligible = a contract in force at some instant of the period. Rows are created with `onConflictDoNothing` on the
  unique `(tenant_id, account_id, period)` and claimed one at a time (`FOR UPDATE SKIP LOCKED` + 5-min lease); Gotenberg
  and Garage run outside any transaction; **no session advisory lock**. At most `REPORTS_MAX_PER_TICK` per run.
- Freshness: while the four data durables have lag, generation waits up to `REPORT_FRESHNESS_WAIT_MIN` after the due
  time, then goes ahead with the note "Algunos datos de los últimos minutos del mes pueden no aparecer.".
- Failures back off 5 / 15 / 30 / 60 min; after `REPORT_MAX_ATTEMPTS` the row is `fallido` and
  `reporte_mensual.fallido` alerts the staff.
- Holds (dev/test, `settings.dev_holds`): the first boot seeds the prefix `TEST `; the interval run skips held accounts;
  `/dev/reports/run {accountId}` ignores them. `REPORTS_ENABLED` empty = true in dev/test, false in staging/prod.
- Access log retention: rows older than `ACCESS_LOG_RETENTION_DAYS` (730) are purged once a Panamá day under
  `pg_advisory_xact_lock`.

## Environment (`.env.example`, CONTRACT §14)
`PORTAL_URL`, `ERP_URL`, `S3_*`, `GOTENBERG_URL`, `REPORTS_ENABLED`, `REPORT_SEND_HOUR` (8), `REPORTS_SWEEP_MS`
(300000), `REPORTS_MAX_PER_TICK` (20), `REPORT_MAX_ATTEMPTS` (5), `REPORT_LINK_DAYS` (45), `REPORT_FRESHNESS_WAIT_MIN`
(120), `ACCESS_LOG_RETENTION_DAYS` (730), and the **required** footer values `VIJOR_WHATSAPP_DISPLAY`, `ISSUER_NAME`,
`ISSUER_RUC`, `ISSUER_DV` (boot error when empty; the dev `.env` copies them from facturacion's and the root `.env`).

## Metrics (Phase 7, CONTRACT §10.1)
`GET /metrics` (kit, outside `/api`; off with `METRICS_ENABLED=false`) adds `src/infrastructure/metrics.ts`:
`vijor_reports_last_sweep_timestamp_seconds` (end of the last interval pass, in memory via `SweepService.lastSweepAt`;
recorded on **every** pass, also with `REPORTS_ENABLED=false`, so A9 never fires on a first deploy with reports off; the
process start until the first pass), `vijor_reports_sweep_interval_seconds` (`REPORTS_SWEEP_MS / 1000`),
`vijor_reports_enabled` (1/0), `vijor_reports_failed` (status `fallido`; A10) and `vijor_reports_pending` (`pendiente` +
`reintento`) — both without accounts named `TEST …` — and `vijor_reports_event_lag` (summed lag of the four data
durables `clientes`, `mesa`, `integraciones`, `facturacion` — `integraciones` replaces `monitoreo` since Phase 8;
omitted from a scrape when none is readable). Proven by `test/metrics.int.test.ts` (`REPORTS_ENABLED=false`).

## Regenerate a dev report
Delete the row by id (`delete from monthly_reports where id = '<id>'` in `vijor_reportes`) and its object
`reportes/<accountId>/<period>/<id>.pdf`, then `POST /api/v1/dev/reports/run {"at": "<day 1 08:00 Panamá>", "accountId": "<id>"}`.

## Run and test
```
pnpm --filter @vijor/reportes build
(cd services/reportes && node --env-file=.env dist/main.js)
# integration tests: stop the running service first; Garage + Gotenberg variables exported for the command
( set -a; . <(grep -E '^S3_[A-Z0-9_]+=|^GOTENBERG_URL=' services/reportes/.env); set +a; pnpm --filter @vijor/reportes test )
pnpm --filter @vijor/reportes exec vitest run src/domain --coverage
```
Integration tests use far-future periods (2030–2031), `TEST ` companies, at most two real PDFs per file, and mark their
`reportes.*` outbox rows published in `afterAll`.
