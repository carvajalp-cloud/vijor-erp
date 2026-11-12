# Runbook — observability (metrics, dashboards, alerts, uptime checks, logs)

Contract: Phase 7 CONTRACT §10, §2 F5, D21–D24. Files: `infra/grafana/prod/**`, `infra/grafana/dashboards/*.json`,
`infra/uptime-kuma/monitors.json`. The `obs` profile runs **only on the production host** (staging runs without it
by default; the 3.8 GB dev server never runs it — Phase 7 validated the files with one-shot `promtool`, `amtool` and
`ops dashboards-check`). Nothing here was executed against production.

Component details live next to the files: **`infra/grafana/README.md`** (datasources, dashboards, Prometheus rules,
Alertmanager rendering) and **`infra/uptime-kuma/README.md`** (monitor import with `render-kuma`, and the metrics API
key that Prometheus uses). Alert rules link to `incident.md#<alert name in lower case>`.

Shortcuts: `cd /opt/vijor-erp; V="bash infra/compose/vijor.sh prod"`.

## When to use

- First start of observability on the production host and its one-time setup (Grafana, Kuma, metrics key).
- Sending a test alert; silencing alerts during maintenance; finding logs; changing retention.

## Who

The owner or the person on duty. Grafana, Kuma admin and the Keycloak console are reachable only from the allow-listed
IPs (`ADMIN_ALLOW_CIDRS`, O10).

## Prerequisites

- Production deployed (`deploy.md`); env values `ALERT_EMAIL_TO`, `ALERT_EMAIL_FROM`, `ALERT_SMTP_SMARTHOST`,
  `ALERT_SMTP_USER`, `RUNBOOK_BASE_URL` (with the real GitHub owner), `GRAFANA_ADMIN`, `GRAFANA_ADMIN_PASSWORD`,
  `NOTIF_INTERNAL_WHATSAPP`, `NOTIF_INTERNAL_EMAIL`, `OPS_ALERT_WEBHOOK_SECRET`; secret files
  `ops_alert_webhook_secret` (same value), `alert_smtp_password`, `kuma_metrics_key` (empty until step 4).
- About 2.6 GB of RAM for the profile (CONTRACT §7.3); production host 16 GB.

## Steps

### 1. Start the obs profile

`deploy.sh prod` starts it as its last group (`obs-config` one-shot, then prometheus, alertmanager, loki, tempo,
otel-collector, grafana, node-exporter, nats-exporter, uptime-kuma). By hand:

```bash
$V --profile obs run --rm obs-config          # renders alertmanager.yml, rules (runbook URL, A7 matcher), file_sd targets
$V --profile obs up -d prometheus alertmanager loki tempo otel-collector grafana node-exporter nats-exporter uptime-kuma
$V --profile obs ps
```

`obs-config` (`ops render-obs`) reads `RUNBOOK_BASE_URL` and `ABSENT_COMPONENTS` (from `state/prod.tags`): absent
components (none by default since Phase 8, when the monitoring service was retired and integraciones started running
in every environment) are not scraped and their durables are excluded from A7. After a
change of either, re-run `obs-config` and reload: `docker kill -s HUP $($V ps -q prometheus) $($V ps -q alertmanager)`
(`deploy.sh` does it automatically when `ABSENT_COMPONENTS` changes).

### 2. Grafana first login

`https://grafana.<apex>` (allow-listed IP) → user `GRAFANA_ADMIN` (default `admin`), password `GRAFANA_ADMIN_PASSWORD`
from the password manager. Change it if it was ever typed elsewhere and record the new value (S20). Sign-up and
anonymous access are off. Datasources are provisioned with fixed uids (`prometheus`, `loki`, `tempo`); dashboards in
folder **Vijor**:

| Dashboard | Use |
|---|---|
| `vijor-overview` | first screen in an incident: services up, DLQ 24 h, oldest outbox, consumer lag, last backup/drill age, SLA breaches today, sweeps, memory/disk, alerts firing |
| `vijor-services` | one service (`$service`): up, db/NATS, restarts, memory vs limit, heap, event loop p99, CPU, events by outcome, outbox/webhook inbox |
| `vijor-negocio` | tickets and security incidents open, SLA breaches 30 d, reports pending/failed, invoices awaiting PAC, charges failed, messages failed per channel |
| `vijor-logs` | Loki: error rate per service, logs of `$service` by level |

Dashboards are files: a change made in the UI is lost on restart — edit the JSON in the repository, run
`node tools/ops/dist/cli.js dashboards-check infra/grafana/dashboards` (0 findings), redeploy.

### 3. Import the Uptime Kuma monitors (once)

```bash
# on the build host / any checkout with Node 22 and tools/ops built:
node tools/ops/dist/cli.js render-kuma --apex vijornetworks.com --out /tmp/kuma-import.json
scp /tmp/kuma-import.json <your workstation>   # the import is done in the browser
```

1. `https://status.<apex>` from an allow-listed IP → create the admin user (password manager, S22).
2. Settings → Backup → **Import** → `/tmp/kuma-import.json` → "Skip existing". Delete the file afterwards.
3. Status Pages → New → slug `vijor`, title "Estado de Vijor Networks"; add only the six public monitors (Sitio web, ERP,
   Portal de clientes, App de técnicos, Inicio de sesión, Integraciones). Public read-only (O11, default yes).
4. Kuma notifies nobody by itself: Prometheus scrapes `monitor_status` and `monitor_cert_days_remaining` → alerts A3,
   A18 go through Alertmanager like the rest.

Phase 8: the internal monitor "Servicio integraciones (interno)" (`http://integraciones:3000/health/ready`, 60 s) is
in the import; a host imported before Phase 8 adds it by re-importing with "Skip existing" and deletes the retired
monitoring service's monitor by hand (details: `infra/uptime-kuma/README.md`). Integration signals to watch:
`vijor_integraciones_deliveries_pending`, `vijor_integraciones_customers_unsynced`,
`vijor_integraciones_controls_age_seconds`, `vijor_integraciones_signature_failures_total` (no alert rule yet —
deferred until NetOps is real, ADR-0016).

### 4. Kuma metrics key

Kuma → Settings → API Keys → Add (name `prometheus`, no expiry; details in `infra/uptime-kuma/README.md`). Write it
without echoing:

```bash
sudo nano infra/compose/secrets/prod/kuma_metrics_key          # paste the key, save (no trailing newline needed)
sudo chown 65534:65534 infra/compose/secrets/prod/kuma_metrics_key && sudo chmod 400 infra/compose/secrets/prod/kuma_metrics_key
$V --profile obs restart prometheus
```

Prometheus → Status → Targets: job `kuma` UP (also `vijor-services` ×9 or ×10, `ops`, `nats`, `node`, `keycloak`,
`otel-collector`, `alertmanager`, `prometheus`).

### 5. Alertmanager rendering and routes

`alertmanager.yml` is rendered by `obs-config` from `infra/grafana/prod/alertmanager.yml.tmpl`: group by `alertname,
service` (wait 30 s, interval 5 min, repeat 4 h); receiver `notificaciones` (`POST
http://notificaciones:3000/api/v1/ops/alerts`, Bearer from the secret file, `send_resolved`, max 20 alerts) for all;
`severity="critical"` also to `email-fallback` (direct SMTP to `ALERT_EMAIL_TO`, used when notificaciones is down).
Inhibition: warnings muted while the same alert/service is critical; everything of a service muted while
`VijorServicioCaido` fires for it. Check the rendered config: `$V --profile obs exec -T alertmanager amtool check-config /etc/alertmanager/obs-config/alertmanager.yml`.

### 6. Test alert

End to end (Alertmanager → notificaciones → WhatsApp/e-mail; Spanish texts «Alerta de operación (producción): …»):

```bash
$V --profile obs exec -T alertmanager amtool --alertmanager.url=http://127.0.0.1:9093 alert add VijorPrueba \
  severity=warning service=prueba --annotation=summary="Alerta de prueba: ignórala." \
  --annotation=runbook_url=https://github.com/<owner>/vijor-erp/blob/main/docs/runbooks/observability.md
# within ~1 minute: WhatsApp + e-mail to NOTIF_INTERNAL_*; then resolve it:
$V --profile obs exec -T alertmanager amtool --alertmanager.url=http://127.0.0.1:9093 alert add VijorPrueba \
  severity=warning service=prueba --end=$(date -u +%Y-%m-%dT%H:%M:%SZ)
# → «Resuelta (producción): Alerta de prueba: ignórala. Duró …»
```

Critical path (also the e-mail fallback): repeat with `severity=critical`; the fallback e-mail arrives at
`ALERT_EMAIL_TO` directly from Alertmanager. Direct to notificaciones (bypassing Alertmanager): a `curl` from a
container on `backend` with `Authorization: Bearer <secret>` and an Alertmanager v4 body — 401 without the secret,
503 `alertas_no_configuradas` when the service has no secret configured.

WhatsApp alerts need a Meta-approved template for `alerta_operacion` / `alerta_operacion_resuelta`; until it exists the
e-mail is the reliable channel (go-live J).

### 7. Silences during maintenance

```bash
$V --profile obs exec -T alertmanager amtool --alertmanager.url=http://127.0.0.1:9093 silence add \
  service=<svc> --duration=1h --comment="mantenimiento <qué> — <nombre>" --author=<nombre>
$V --profile obs exec -T alertmanager amtool --alertmanager.url=http://127.0.0.1:9093 silence query
$V --profile obs exec -T alertmanager amtool --alertmanager.url=http://127.0.0.1:9093 silence expire <id>
```

Silence by `service` or `alertname`, always with a duration; never silence `VijorRespaldoAtrasado` or
`VijorSinMetricas` for more than a few hours. Expire silences at the end of the work.

### 8. Where the logs are

- Every container logs JSON to Docker's json-file driver (10 MB × 5 per container), labelled with the compose service.
- `otel-collector` reads `/var/lib/docker/containers/*/*.log` (read-only) and ships to Loki with label `service`.
- Grafana → Explore → Loki: `{service="facturacion"} |= "error"`; pino levels: 50 = error, 40 = warn.
- Without Grafana: `$V logs --since 1h <service>`.
- Traces: services export OTLP to `otel-collector:4317` → Tempo (Grafana → Explore → Tempo, by trace id from a log line).
- Edge access log (JSON, `client_ip`, no `Authorization`/`Cookie`): `{service="edge"}`.

### 9. Retention

| Store | Retention | Where to change |
|---|---|---|
| Prometheus | 30 days / 5 GB (whichever first) | flags in `infra/compose/stack.yml` (`--storage.tsdb.retention.*`) |
| Loki | 14 days | `infra/grafana/prod/loki.yaml` |
| Tempo | 14 days | `infra/grafana/prod/tempo.yaml` |
| Docker logs | 10 MB × 5 per container | logging options in `stack.yml` |
| Uptime Kuma | its own setting (Settings → Monitor History, default 180 days) | Kuma UI |

None of these are backed up (by design, D18).

## Verification

- Prometheus targets all UP (except absent components, which are not listed).
- The test alert of step 6 arrived (firing and resolved) on the configured channels.
- Kuma status page `https://status.<apex>/status/vijor` public and green.
- Grafana `vijor-overview` shows last backup age < 26 h after the first night.

## Rollback/abort

- The obs profile can be stopped at any time without affecting customers: `$V --profile obs stop` (first step under
  memory pressure, `incident.md` VijorMemoriaBaja); alerts then stop too — tell the person on duty.
- A bad rules/Alertmanager change: redeploy the previous `ops` tag and re-run `obs-config` (`rollback.md`).

Last reviewed: 2026-11-08 (Phase 7, not yet executed)
