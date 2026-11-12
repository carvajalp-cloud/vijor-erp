# Runbook — incidents and alerts

Contract: Phase 7 CONTRACT §10.2 (alerts A1–A25), §2 F5, §15. Every alert's `runbook_url` points to an anchor of
this file: the anchor is the alert name in lower case (`#vijorserviciocaido`). Alerts reach the people of
`NOTIF_INTERNAL_WHATSAPP` / `NOTIF_INTERNAL_EMAIL` through notificaciones; critical ones also by direct e-mail to
`ALERT_EMAIL_TO` (fallback when notificaciones is down). Not exercised in production in Phase 7 (the alert path was
proven in dev with a synthetic payload).

Shortcuts used below (run on the host, from the checkout):

```bash
cd /opt/vijor-erp
V="bash infra/compose/vijor.sh prod"                         # staging: vijor.sh staging
PSQL() { $V exec -T postgres psql -U vijor_admin -d "vijor_$1" -Atc "$2"; }      # PSQL mesa "select 1"
NATS() { $V run --rm --no-deps --entrypoint nats nats-init "$@"; }                # nats CLI with the stack's NATS credentials
STATUS() { $V exec -T "$1" wget -qO- http://127.0.0.1:3000/api/v1/status; echo; }  # STATUS facturacion
```

## When to use

- An alert arrived (WhatsApp «Alerta de operación (producción): …» or e-mail «[Vijor producción] Alerta: …»): open the
  link in the message, which lands on the matching section below.
- A customer or staff member reports the site, the ERP, the portal or the technicians' app down or wrong.
- A suspected security incident (data exposure, compromised account or credential).

## Who

- First responder: the person on duty for alerts (go-live J; default the owner). Critical alerts: answer within
  15 minutes during business hours, 1 hour outside.
- Escalation: the owner (decisions, customer communication, data-protection notices); the provider for external
  services (Meta/WhatsApp, SMTP relay, PAC, gateways, Microsoft, Azure, hosting).

## Prerequisites

- SSH to the host; Grafana (`https://grafana.<apex>`) and Uptime Kuma (`https://status.<apex>`) reachable from an
  allow-listed IP; the password manager.
- This runbook, `rollback.md` and `backup-restore.md` at hand (also printed or offline).

## Steps

### Severity levels

| Level | Meaning | Examples | Response |
|---|---|---|---|
| SEV1 | Customers cannot use a core function, or data is at risk | site/ERP/portal down, billing sweep stopped on invoicing day, backups failing 26 h, security incident | immediately; owner informed; customer communication |
| SEV2 | Degraded or a hidden backlog that will hurt soon | outbox stuck, DLQ growing, consumer lag, messages queued, SLA sweep stopped | within 1 hour |
| SEV3 | Warning without immediate impact | certificate in 14 days, disk 15 %, one failed report | next business day |

Alert `severity="critical"` ≈ SEV1/SEV2; `warning` ≈ SEV2/SEV3 depending on the business hour.

### First 15 minutes

1. **Acknowledge**: tell the operations group "lo estoy revisando" (template below). In Alertmanager, silence only the
   noisy duplicates, never the root alert (`observability.md` §Silences).
2. **Scope**: Grafana → `vijor-overview` (services up, DLQ, outbox, consumers, sweeps, memory, disk, alerts firing).
   Uptime Kuma: which public monitors are red.
3. **State of the stack**: `$V ps --format '{{.Service}} {{.Status}}'`; `docker stats --no-stream`; `df -h / /var/lib/docker`;
   `free -m`.
4. **Logs of the affected component**: `$V logs --tail 200 <component>` (or Grafana → Explore → Loki
   `{service="<component>"}`).
5. **What changed**: `cat infra/compose/state/prod.tags`, `ls -lt infra/compose/.env.production*`, the last deploy
   summary. A release in the last hours is the first suspect → `rollback.md`.
6. Decide: fix forward, roll back, restore, or escalate. Write down the times (start, detection, actions) for the
   post-incident note.

### Alert index

| # | Alert | Severity | Section |
|---|---|---|---|
| A1 | VijorServicioCaido | critical | [#vijorserviciocaido](#vijorserviciocaido) |
| A2 | VijorServicioSinDependencias | critical | [#vijorserviciosindependencias](#vijorserviciosindependencias) |
| A3 | VijorChequeoDeDisponibilidad | critical | [#vijorchequeodedisponibilidad](#vijorchequeodedisponibilidad) |
| A4 | VijorEventosMuertos | warning | [#vijoreventosmuertos](#vijoreventosmuertos) |
| A5 | VijorOutboxAtrasado | warning | [#vijoroutboxatrasado](#vijoroutboxatrasado) |
| A6 | VijorOutboxTrabado | critical | [#vijoroutboxtrabado](#vijoroutboxtrabado) |
| A7 | VijorConsumidorAtrasado | warning | [#vijorconsumidoratrasado](#vijorconsumidoratrasado) |
| A8 | VijorBarridoFacturacionDetenido | critical | [#vijorbarridofacturaciondetenido](#vijorbarridofacturaciondetenido) |
| A9 | VijorBarridoReportesDetenido | warning | [#vijorbarridoreportesdetenido](#vijorbarridoreportesdetenido) |
| A10 | VijorReportesFallidos | warning | [#vijorreportesfallidos](#vijorreportesfallidos) |
| A11 | VijorBarridoSLADetenido | critical | [#vijorbarridosladetenido](#vijorbarridosladetenido) |
| A12 | VijorIncumplimientoSLA | warning | [#vijorincumplimientosla](#vijorincumplimientosla) |
| A13 | VijorDiscoCasiLleno | warning / critical | [#vijordiscocasilleno](#vijordiscocasilleno) |
| A14 | VijorMemoriaBaja | warning / critical | [#vijormemoriabaja](#vijormemoriabaja) |
| A15 | VijorReiniciosFrecuentes | warning | [#vijorreiniciosfrecuentes](#vijorreiniciosfrecuentes) |
| A16 | VijorRespaldoAtrasado | critical | [#vijorrespaldoatrasado](#vijorrespaldoatrasado) |
| A17 | VijorSimulacroAtrasado | warning | [#vijorsimulacroatrasado](#vijorsimulacroatrasado) |
| A18 | VijorCertificadoPorVencer | warning | [#vijorcertificadoporvencer](#vijorcertificadoporvencer) |
| A19 | VijorMensajesFallidos | warning | [#vijormensajesfallidos](#vijormensajesfallidos) |
| A20 | VijorWebhooksSinProcesar | warning | [#vijorwebhookssinprocesar](#vijorwebhookssinprocesar) |
| A21 | VijorEventLoopLento | warning | [#vijoreventlooplento](#vijoreventlooplento) |
| A22 | VijorSinMetricas | critical | [#vijorsinmetricas](#vijorsinmetricas) |
| A23 | VijorFacturasSinAutorizar | warning | [#vijorfacturassinautorizar](#vijorfacturassinautorizar) |
| A24 | VijorCobrosFallidos | warning | [#vijorcobrosfallidos](#vijorcobrosfallidos) |
| A25 | VijorMensajesEnCola | warning | [#vijormensajesencola](#vijormensajesencola) |

Inhibition: while `VijorServicioCaido` fires for a service, every other alert of that service is muted; a warning is
muted while the same alert/service is critical. Fix A1 first.

<a id="vijorserviciocaido"></a>

### VijorServicioCaido

**A1 · critical** — Prometheus cannot scrape `/metrics` of the service for 2 minutes (`up == 0`).

- First checks: `$V ps <svc>` (state, health, restarts); `$V logs --tail 200 <svc>`; `docker inspect -f '{{.State.OOMKilled}} {{.RestartCount}}' $($V ps -q <svc>)`.
- Likely causes: crash at boot after a deploy (env value missing or refused — see `adapters.md` boot-refusal table),
  out of memory (OOMKilled true), database or NATS down (then A2 too), a migration failing on boot.
- Fix: release just deployed → `bash infra/deploy/rollback.sh prod <svc> --yes`. OOM → raise the service's limit in
  `infra/compose/production.yml` only after checking the heap (`vijor-services` dashboard) and redeploy that service.
  Boot refusal → fix the env file, `$V up -d --no-deps <svc>`.
- Escalate: down > 15 minutes, or ventas/web/erp/portal (customer-facing) down at all → owner + customer notice.

<a id="vijorserviciosindependencias"></a>

### VijorServicioSinDependencias

**A2 · critical** — `vijor_db_up == 0` or `vijor_nats_up == 0` for 2 minutes.

- First checks: `$V ps postgres nats`; `$V logs --tail 100 postgres nats`; `PSQL <svc> "select 1"`;
  `NATS server check connection`.
- Likely causes: Postgres or NATS restarting (memory, disk full — A13), a rotated database password not applied to the
  service (`credential-rotation.md` S2), `max_connections` (160) exhausted.
- Fix: restart the dependency only if it is unhealthy (`$V restart nats`); after a password rotation recreate the
  service (`$V up -d --no-deps <svc>`). Connections: `PSQL catalogo "select usename, count(*) from pg_stat_activity group by 1"`.
- Escalate: Postgres not starting (data volume problem) → owner; consider `backup-restore.md` §Full disaster recovery.

<a id="vijorchequeodedisponibilidad"></a>

### VijorChequeoDeDisponibilidad

**A3 · critical** — an Uptime Kuma monitor is down for 3 minutes (`monitor_status == 0`); the label names the monitor
(«Sitio web», «ERP», «Portal de clientes», «App de técnicos», «Inicio de sesión», «Integraciones», or an internal one).

- First checks: Kuma → the monitor → last error; from outside the server: `curl -sv https://<host>/…` (DNS, TLS, status);
  `$V logs --tail 100 edge`; the upstream's health (`$V ps <app>`).
- Likely causes: the app or Keycloak down (A1), the edge down or a certificate problem, DNS changed, firewall/port 443,
  the hosting provider's network.
- Fix: per cause (rollback the edge or the app; `deploy.md` firewall; DNS per `cutover.md`).
- Escalate: public monitor red > 10 minutes → owner; hosting provider if the host is unreachable.

<a id="vijoreventosmuertos"></a>

### VijorEventosMuertos

**A4 · warning** — new messages arrived on the dead-letter stream `VIJOR_DLQ` in the last 15 minutes. A consumer
gave up on an event after 10 deliveries (or could not decode/validate it): some read model or side effect is missing.

- First checks:
  ```bash
  NATS stream subjects VIJOR_DLQ                 # counts per dlq.<service>
  NATS stream view VIJOR_DLQ --since 1h          # each message: {reason, error, subject, data}
  $V logs --since 1h <service> | grep -i 'dead-letter'
  ```
- Likely causes: `reason: schema` — a producer emits a field/enum the consumer does not know (a release deployed
  producer-first, against D38); `reason: handler` — a bug or a data case the handler rejects; `undecodable` — corrupt
  message (rare).
- Fix: correct the cause first (deploy the consumer's fixed release, consumer-first). Then **re-drive** the dead
  letters (procedure below). Never delete DLQ messages before they are re-driven or consciously discarded.
- Escalate: any DLQ message about billing (`dlq.facturacion`, `dlq.contabilidad`) or contracts → owner the same day.

**Re-drive procedure** (not executed in Phase 7; rehearse it once in staging): each DLQ message holds the original
`subject` and the original envelope in `data`. Republishing `data` on `subject` delivers it again to every durable of
that stream; consumers that already processed it skip it (inbox by event id), the one that failed processes it.

```bash
NATS stream view VIJOR_DLQ --subject dlq.<service> --raw > /tmp/dlq-<service>.jsonl   # one JSON per line
# for each line you decide to re-drive (after the fix is deployed):
SEQ=<dlq sequence>; MSG=$(NATS stream get VIJOR_DLQ $SEQ --json | jq -r '.data' | base64 -d)
SUBJ=$(echo "$MSG" | jq -r .subject); DATA=$(echo "$MSG" | jq -c -r .data)
NATS pub "$SUBJ" "$DATA"
NATS stream rmm VIJOR_DLQ $SEQ -f            # remove it from the DLQ only after the consumer processed it (logs, read model)
rm -f /tmp/dlq-<service>.jsonl
```

If `jq` is not available in the nats-box image, run the extraction on the host with the host's `jq`.

<a id="vijoroutboxatrasado"></a>

### VijorOutboxAtrasado

**A5 · warning** — the oldest unpublished outbox row of a service is older than 5 minutes.

- First checks: `PSQL <svc> "select subject, attempts, last_error, occurred_at from outbox where published_at is null order by occurred_at limit 10"`; A2 (NATS reachable?); `NATS stream report` (stream full?).
- Likely causes: NATS down or unreachable, NATS credentials changed (S4), a stream at its byte cap refusing writes
  (see "NATS byte caps" below), the relay stopped in a hung process.
- Fix: restore NATS connectivity; `$V restart <svc>` restarts the relay. Rows are published again automatically.
- Escalate: > 30 minutes on facturacion, ventas or mesa → owner (customer notices and invoices are delayed).

<a id="vijoroutboxtrabado"></a>

### VijorOutboxTrabado

**A6 · critical** — outbox rows with 5 or more failed publish attempts for 10 minutes.

- First checks: `PSQL <svc> "select id, subject, attempts, last_error from outbox where published_at is null and attempts >= 5"`.
- Likely causes: a message too large for the stream (`max_payload`), a subject without stream (a new event deployed
  before `nats-init` created its stream), permission/byte-cap error.
- Fix: per `last_error`. Missing stream → `$V run --rm --no-deps nats-init` (idempotent, creates missing streams).
  After the fix the relay retries automatically. Never delete outbox rows.
- Escalate: always tell the owner (an event that never leaves means a missing invoice/notice downstream).

<a id="vijorconsumidoratrasado"></a>

### VijorConsumidorAtrasado

**A7 · warning** — a durable consumer has more than 500 pending messages for 15 minutes. Durables are named
`<consumer>-on-<producer>`. Absent components (none by default since Phase 8; the mechanism stays generic) are
excluded from this alert by `obs-config` (`ABSENT_COMPONENTS`).

- First checks: `NATS consumer report VIJOR_<PRODUCER>`; the consumer service's `$V ps` and logs; the service's
  `/status` lag where it exists (`STATUS contabilidad`, `STATUS mercadeo`, `STATUS reportes`).
- Likely causes: the consumer service down or restarting, one event retried in a loop (it will end in A4), a bulk
  replay after a republish (expected, transient).
- Fix: bring the consumer back; if it loops on one event, read its logs, fix, redeploy. A replay after a republish
  needs only patience.
- Escalate: lag growing for > 1 hour.

<a id="vijorbarridofacturaciondetenido"></a>

### VijorBarridoFacturacionDetenido

**A8 · critical** — the billing sweep of facturacion has not run for 3 intervals (it ticks every `BILLING_SWEEP_MS`,
also with `BILLING_ENABLED=false`).

- First checks: `STATUS facturacion` (`lastSweepAt`, `billingEnabled`); `$V logs --since 1h facturacion | grep -i sweep`;
  `PSQL facturacion "select pid, state, wait_event, now()-query_start, left(query,80) from pg_stat_activity where datname='vijor_facturacion' and state<>'idle'"`.
- Likely causes: the process hung on a lock or an external call (PAC, gateway), an exception loop.
- Fix: `$V restart facturacion` (sweeps are idempotent: invoice numbers and charges have business keys). If it recurs,
  rollback the last facturacion release.
- Escalate: on invoicing day (day 1, `BILLING_ISSUE_HOUR` 07:00) or the suspension day → owner immediately.

<a id="vijorbarridoreportesdetenido"></a>

### VijorBarridoReportesDetenido

**A9 · warning** — the monthly-report sweep of reportes has not run for 3 intervals.

- First checks: `STATUS reportes` (`lastSweepAt`, `storageOk`, `gotenbergOk`, `lag`); `$V ps gotenberg garage`;
  `$V logs --since 1h reportes`.
- Likely causes: Gotenberg or Garage down, a hung PDF render.
- Fix: restart the failing dependency, then `$V restart reportes`. Reports are unique per account and period: no
  duplicates.
- Escalate: on day 1 before 10:00 Panamá (reports are sent at 08:00).

<a id="vijorreportesfallidos"></a>

### VijorReportesFallidos

**A10 · warning** — monthly reports in state `fallido` for 30 minutes.

- First checks: ERP → Reportes → filter "fallido" (error stored per report); `STATUS reportes` (`failed`).
- Likely causes: PDF render error with one account's data, storage write error, missing contact data.
- Fix: correct the data and retry from the ERP. A report that cannot be produced is answered personally by staff.
- How it clears: `vijor_reports_failed` counts every report in state `fallido` of a non-`TEST` account, with **no age
  limit**. Waiting does not clear it; it clears only when each such report is retried or regenerated (state leaves
  `fallido`).
- Escalate: more than 5 failed on day 1.

<a id="vijorbarridosladetenido"></a>

### VijorBarridoSLADetenido

**A11 · critical** — the SLA sweep of mesa (every 60 s) has not run for 5 minutes: escalations, breaches, extra-visit
expiries and security-incident notices are not being processed.

- First checks: `STATUS mesa` (`lastSweepAt`); `$V logs --since 30m mesa`.
- Fix: `$V restart mesa` (the sweep catches up; each notice is emitted exactly once by its dedupe key).
- Escalate: an open security incident (`incidente_seguridad`) exists → owner immediately (72-hour legal clock).

<a id="vijorincumplimientosla"></a>

### VijorIncumplimientoSLA

**A12 · warning** — a real (non-simulated) ticket breached its response time (2 business hours) in the last 30 minutes.
Accounts named `TEST …` are excluded.

- First checks: ERP → Mesa de ayuda → tickets with "SLA incumplido"; the technicians' load.
- Fix: contact the customer now, assign the ticket. The SLA credit (10 % per breached ticket) is applied automatically
  on the next invoice when billing is on; three breaches in 90 days give the customer a penalty-free exit.
- Escalate: always informative to the owner (it costs money and is a contract promise).

<a id="vijordiscocasilleno"></a>

### VijorDiscoCasiLleno

**A13 · warning (< 15 %) / critical (< 7 %)** — free space of a mount below the threshold.

- First checks: `df -h`; `docker system df`; `sudo du -sh /var/lib/docker/volumes/* | sort -h | tail`;
  `sudo du -sh /var/lib/docker/containers/*/*-json.log | sort -h | tail`.
- Likely causes: container logs (rotation is 10 MB × 5 per container, so usually not), old images, the local backups
  volume (staging), Prometheus/Loki data, `drill_*`/`*_pre_*` databases left behind, Garage objects growing.
- Fix: `docker image prune -f` (dangling only; keep the last two releases' tags); drop leftover `*_pre_*` databases
  after verification (`backup-restore.md`); lower Loki retention. **Never `docker compose down -v`, never delete a
  volume, never `docker system prune --volumes`.** Grow the disk at the provider if the data is legitimate.
- Escalate: critical (< 7 %) → owner; Postgres stops writing when the disk is full.

<a id="vijormemoriabaja"></a>

### VijorMemoriaBaja

**A14 · warning (< 10 %) / critical (< 5 %)** — available memory of the host below the threshold.

- First checks: `free -m`; `docker stats --no-stream --format '{{.Name}} {{.MemUsage}} {{.MemPerc}}' | sort -k3 -h`.
- Fix — stop components in this order until memory recovers (customer impact grows down the list):
  1. the `obs` profile: `$V --profile obs stop otel-collector loki tempo grafana prometheus` (keep alertmanager last);
  2. `tecnico` (`$V stop tecnico`; technicians keep working offline, the queue replays later);
  3. `portal` (`$V stop portal`); never ventas, web, erp, mesa, notificaciones, facturacion first.
  Restart them when the cause is gone (`$V --profile obs up -d …`). Then find the cause (a memory leak → rollback).
- Escalate: critical → owner; consider a larger host (go-live A).

<a id="vijorreiniciosfrecuentes"></a>

### VijorReiniciosFrecuentes

**A15 · warning** — a service restarted more than twice in 30 minutes.

- First checks: `$V logs --tail 300 <svc>` (boot error or crash), OOMKilled (A1 checks), the last deploy.
- Fix: as A1. A restart loop after a deploy → rollback.

<a id="vijorrespaldoatrasado"></a>

### VijorRespaldoAtrasado

**A16 · critical** — no complete backup set in the last 26 hours.

- First checks: `$V logs --since 30h ops | grep -iE 'backup|error'`; `$V ps ops`; free space (the backup refuses below
  2.2 × the last set); Azure: SAS expired? (`AuthenticationFailed` / `403` in the log); `$OPS`-style check:
  `$V run --rm --no-deps ops verify --set latest --no-decrypt`.
- Likely causes: SAS expired or revoked (S18), Azure outage, disk space, a database dump error, the ops container down.
- Fix: per cause, then a manual backup: `$V run --rm --no-deps ops backup` (exit 0 = done).
- Escalate: always to the owner (RPO is 24 h).

<a id="vijorsimulacroatrasado"></a>

### VijorSimulacroAtrasado

**A17 · warning** — no successful restore drill in 35 days.

- First checks: the last drill report (`backup-restore.md` §Monthly drill); is the identity file on the host (empty
  file = drill impossible; key custody choice O5)?
- Fix: `$V run --rm --no-deps ops drill --set latest`; read its report; drop any leftover `drill_*` database.
- Escalate: a drill that fails on counts or checksums → owner the same day (the backups may not be restorable).

<a id="vijorcertificadoporvencer"></a>

### VijorCertificadoPorVencer

**A18 · warning** — a public certificate expires in less than 14 days (Caddy renews at 30 days, so renewal is failing).

- First checks: `$V logs --since 24h edge | grep -iE 'acme|certificate|challenge'`; port 80 reachable from outside;
  CAA record still allows `letsencrypt.org`; DNS of the host still points here.
- Fix: open port 80, fix CAA/DNS; `$V restart edge` retries. T2: the host Caddy holds the certificates (its own
  logs: `journalctl -u caddy`).
- Escalate: < 7 days → owner.

<a id="vijormensajesfallidos"></a>

### VijorMensajesFallidos

**A19 · warning** — more than 5 messages of one channel (WhatsApp or e-mail) failed in 24 hours.

- First checks: `$V logs --since 24h notificaciones | grep -iE 'failed|error'`;
  `PSQL notificaciones "select channel, error, count(*) from messages where status='failed' and at > now()-interval '24 hours' group by 1,2"`.
- Likely causes: WhatsApp token expired or revoked (S9), a template not approved or paused by Meta, the 24-hour
  customer-service window (free text outside it), invalid numbers; SMTP authentication or relay limits (S10).
- Fix: rotate the token (`credential-rotation.md` S9), fix the template; failed messages are not resent automatically
  — staff contact the affected customers.
- Escalate: customer notices of billing/suspension or security incidents among the failed → owner today.

<a id="vijorwebhookssinprocesar"></a>

### VijorWebhooksSinProcesar

**A20 · warning** — rows of `webhook_inbox` (WhatsApp, payment gateways, PAC) received more than
5 minutes ago and less than 7 days ago are still not processed. (Phase 8: Vijor NetOps deliveries live in
integraciones' `webhook_deliveries`, retried by its own sweep for 24 h and then `descartado`; watch
`vijor_integraciones_deliveries_pending` and ERP → Integraciones → "Entregas recientes", "Reintentar".)

- First checks (notificaciones or facturacion — the `service` label):
  `PSQL <svc> "select source, external_id, received_at from webhook_inbox where processed_at is null order by received_at limit 20"`; the service's logs for that `external_id`.
- Likely causes: a payload the parser rejects (a new provider format), the processing loop failing on one row.
- Fix: fix the cause and redeploy; the rows are processed on the next pass. **Dismiss an old row** that must never be
  processed (after recording why in the incident note):
  ```bash
  PSQL <svc> "update webhook_inbox set processed_at = now() where source = '<source>' and external_id = '<external_id>' and processed_at is null"
  ```
  The metric only counts rows younger than 7 days, so a forgotten row stops alerting by itself after a week — do not
  rely on that for payments.
- Escalate: any unprocessed payment or PAC notification → owner (a payment may not be recorded).

<a id="vijoreventlooplento"></a>

### VijorEventLoopLento

**A21 · warning** — event-loop lag p99 above 0.5 s for 10 minutes: the service answers slowly.

- First checks: `vijor-services` dashboard (CPU, heap vs limit, rss vs container limit); logs for long operations
  (a sweep, a large export, PDF merge).
- Fix: transient bulk work → wait; heap near its limit → restart and investigate a leak; CPU saturated → the host is
  undersized (go-live A).

<a id="vijorsinmetricas"></a>

### VijorSinMetricas

**A22 · critical** — Prometheus has no `vijor-services` target at all for 5 minutes (monitoring is blind).

- First checks: Prometheus → Status → Targets; `$V --profile obs logs --tail 50 obs-config prometheus`; the file
  `targets/vijor-services.json` in the `obsconfig` volume.
- Fix: re-render and reload: `$V --profile obs run --rm obs-config` then `docker kill -s HUP $($V ps -q prometheus)`.
  Prometheus must be on the `backend` network.

<a id="vijorfacturassinautorizar"></a>

### VijorFacturasSinAutorizar

**A23 · warning** — invoices submitted to the PAC and waiting for authorization for more than 1 hour (2 h for the alert).

- First checks: ERP → Facturación → invoices "pendiente de autorización"; `$V logs --since 3h facturacion | grep -i pac`;
  the PAC provider's status page.
- Fix: PAC outage → wait (an invoice reaches the customer only after authorization + stored PDF); rejected documents →
  correct data per the PAC's error and resubmit; credentials (S13) expired → rotate.
- What it counts: `vijor_billing_invoices_awaiting_pac` counts invoices **and credit notes** (`NC-…`) waiting for the
  PAC for more than 1 hour; check the credit notes in the ERP too when no invoice is pending.
- Escalate: > 24 h, or on invoicing day → owner and the accountant (DGI deadlines).

<a id="vijorcobrosfallidos"></a>

### VijorCobrosFallidos

**A24 · warning** — more than 3 automatic charges failed in 24 hours.

- First checks: ERP → Cobros → rejected charges and the gateway's reason; the gateway's merchant portal.
- Fix: card declines are normal (customers are notified by the dunning flow); many at once → gateway credentials (S15,
  S16) or an outage. Never retry a charge by hand outside the ERP (double charge).
- Escalate: gateway outage or credential problem → owner.

<a id="vijormensajesencola"></a>

### VijorMensajesEnCola

**A25 · warning** — a WhatsApp or e-mail message has waited more than 15 minutes to be sent.

- First checks: `STATUS notificaciones` (`whatsappMode`, `emailMode`); `$V logs --since 30m notificaciones | grep -i dispatch`;
  reachability of `graph.facebook.com` and the SMTP relay from the host (`$V exec -T notificaciones wget -qO- --spider https://graph.facebook.com`).
- Fix: restart notificaciones if the dispatcher hung; provider outage → wait; rate limits → spread campaigns
  (`MARKETING_RATE_PER_TICK`).
- Escalate: invoices (day 1) and the day-15 suspension notice travel this way → owner if > 1 hour.

### Absent components (generic; none by default since Phase 8)

Until Phase 7 the monitoring service stayed absent in production while its RMM was simulated. Phase 8 (ADR-0016)
retired that service; integraciones runs in every environment (simulated until Vijor NetOps is real, with the
`netops_simulated` boot warning). The mechanism stays generic: a component listed in `ABSENT_COMPONENTS`
(`infra/compose/state/<env>.tags`) is not scraped, has no internal Kuma monitor (`render-kuma --skip <name>`) and its
durables (`<name>-on-*`) are excluded from A7; its events wait in their streams (30 days) until it is deployed.
Integration-specific signals: `vijor_integraciones_signature_failures_total` growing (a wrong secret or an attacker on
the webhook — see `credential-rotation.md` S12), `vijor_integraciones_customers_unsynced` > 0 for long (NetOps API down
or a 4xx — ERP → Integraciones "Clientes enviados", last error), `vijor_integraciones_controls_age_seconds` > 24 h (the
NetOps locks close by themselves; nothing to do in the ERP).

### NATS byte caps and `--discard old` (B7)

Every stream has `max_bytes = STREAM_MAX_BYTES` (prod 512 MB, staging 256 MB) inside `NATS_MAX_FILE_STORE` (8 GB /
4 GB) and discards the **oldest** messages when full. Under unusual volume an event can therefore disappear from its
stream **before 30 days**. The outbox stays the source of truth: nothing is lost for the producer, but an absent or
far-behind consumer can miss events. Watch `NATS stream report` (bytes vs limit). When a stream approaches its cap:
make sure every consumer is current (A7), then raise `STREAM_MAX_BYTES` within the R15 rule (11 × streams ≤
`NATS_MAX_FILE_STORE`) and run `$V run --rm --no-deps nats-init`; rebuild a consumer that missed events with the
producer's republish endpoint (catalogo, clientes, mesa extra visits).

### Memory pressure and disk full

See VijorMemoriaBaja and VijorDiscoCasiLleno above (stop order: obs → tecnico → portal; never delete volumes, never
`down -v`).

### Security incident

Any suspected data exposure, compromised account, leaked credential or intrusion:

1. Contain: revoke/rotate the credential (`credential-rotation.md`), disable the user in Keycloak, block the IP at
   the firewall, or stop the exposed component. Preserve logs (`$V logs <c> > /root/incident-<date>-<c>.log`, mode 600).
2. Record it as a security incident in the ERP when customer data may be affected: mesa ticket kind
   `incidente_seguridad` (`POST /tickets/:id/security`): the 72-**calendar**-hour clock starts at `known_at`, and
   mesa sends the 24 h / 48 h reminders and the 66 h / 72 h internal alerts (procedure: `docs/runbooks/dev.md` §5d
   "Security incident" and the A1 plan).
3. Ley 81 de 2019: the owner decides, with the lawyer, the notice to ANTAI and to affected people within the legal
   term (go-live C); the incident register (ticket record) keeps detected-by, data categories and affected estimate.
   Vijor never notifies ANTAI on a customer's behalf.
4. After containment: root cause, rotate every credential the attacker could have seen, review admin events in
   Keycloak, restore data if altered (`backup-restore.md`).

### Communication templates (internal, Spanish)

Inicio:

```
[Vijor – incidente] Empezó HH:MM (hora de Panamá). Qué pasa: <síntoma visible para clientes o equipo>.
Afecta a: <sitio / ERP / portal / app de técnicos / cobros / mensajes>. Lo estoy revisando: <nombre>.
Próxima actualización: HH:MM.
```

Actualización:

```
[Vijor – incidente] HH:MM: <qué sabemos y qué hicimos>. Siguiente paso: <acción>. Próxima actualización: HH:MM.
```

Cierre:

```
[Vijor – incidente resuelto] Terminó HH:MM (duró <n> min). Causa: <una línea>. Qué hicimos: <una línea>.
Pendientes: <seguimiento, aviso a clientes si aplica>.
```

Customer-facing notices (status page, WhatsApp to customers) are decided by the owner.

## Verification

- The alert sends «Resuelta (producción): …» (WhatsApp/e-mail) and Grafana shows the metric back to normal.
- `$V ps` all healthy; DLQ counts stable; no new alert in 30 minutes.
- Post-incident note (date, timeline, cause, fix, follow-ups) stored with the operations records; this runbook updated
  when a step was missing.

## Rollback/abort

- If a fix makes things worse, undo it: code → `rollback.md`; configuration → the dated copy of the env file
  (`rollback.md` §7); data → `backup-restore.md`.
- Silences created during the incident are removed at the end (`observability.md` §Silences).

Last reviewed: 2026-11-08 (Phase 7, not yet executed)
