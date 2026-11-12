# Observability configuration

Two sets of files live here:

| Path | Used by | Started where |
|---|---|---|
| `prometheus.yml`, `loki.yaml`, `tempo.yaml`, `otel-collector.yaml`, `provisioning/datasources/` | dev `docker-compose.yml`, profile `obs` | on demand only; **never while building on the shared dev server** |
| `prod/**`, `dashboards/*.json`, `provisioning/dashboards/vijor.yaml` | `infra/compose/stack.yml`, profile `obs` (production overlay; staging runs without it — D24) | production host only |

Nothing under `prod/` is ever started on the dev server (3.8 GB): it is validated with one-shot `promtool`,
`amtool` and `ops dashboards-check` (demo:phase7 step 10).

## Production layout (`prod/`)

| File | What |
|---|---|
| `prometheus.yml` | scrape jobs (30 s): `vijor-services` (file_sd), `ops`, `nats` (exporter), `node`, `kuma` (basic auth, password file `/run/secrets/kuma_metrics_key`), `keycloak`, `otel-collector`, `alertmanager`, `prometheus`. Retention 30 d / 5 GB (compose flags). |
| `rules/vijor.rules.yml` | the 25 alert rules A1–A25 (CONTRACT §10.2) — a **template** with two placeholders, see below |
| `alertmanager.yml.tmpl` | routes, receivers (`notificaciones` webhook, `email-fallback` for critical), inhibit rules |
| `datasources.yaml` | Prometheus/Loki/Tempo with the fixed uids `prometheus`, `loki`, `tempo` |
| `otel-collector.yaml` | traces OTLP → Tempo; logs: `filelog` of Docker json-file logs → Loki (label `service`) |
| `loki.yaml`, `tempo.yaml` | single-binary storage on the volumes, retention 14 d |
| `fixtures/alertmanager-webhook.captured.json` | a real Alertmanager 0.28.1 webhook body (captured in Phase 7), used by notificaciones T-OA11 |

No `grafana.ini` override is needed: Grafana is configured by environment variables in `stack.yml`
(admin password `GRAFANA_ADMIN_PASSWORD`, root URL `https://grafana.<apex>`, sign-up and anonymous access off).

### Rendering (`obs-config` one-shot, `ops render-obs`)

`deploy.sh` (and the first `up` of the obs profile) runs the one-shot `obs-config`, which writes into the
`obsconfig` volume:

- `alertmanager.yml` ← `alertmanager.yml.tmpl` with `ALERT_EMAIL_TO`, `ALERT_EMAIL_FROM`, `ALERT_SMTP_SMARTHOST`,
  `ALERT_SMTP_USER` (all required: a missing one fails the render). Secrets stay in files:
  `/run/secrets/ops_alert_webhook_secret` (Bearer for notificaciones, equal to its `OPS_ALERT_WEBHOOK_SECRET`) and
  `/run/secrets/alert_smtp_password`.
- `rules/vijor.rules.yml` ← every `RUNBOOK_BASE_URL` literal replaced by the env value (each rule links to
  `docs/runbooks/incident.md#<alertname in lower case>`), and the A7 placeholder replaced by a
  `consumer_name!~"(<a>|<b>)-on-.+"` matcher built from the components listed in `ABSENT_COMPONENTS` (durables named
  `<consumer>-on-<producer>`), or removed when nothing is absent — the default since Phase 8.
- `targets/vijor-services.json` ← file_sd list of the deployed services (absent components are not scraped).

After a change of `ABSENT_COMPONENTS`, `deploy.sh` re-runs `obs-config` and sends `SIGHUP` to Prometheus and
Alertmanager.

### Alert path (F5)

Rule fires → Alertmanager (group by `alertname, service`; wait 30 s; interval 5 m; repeat 4 h) →
`POST http://notificaciones:3000/api/v1/ops/alerts` (Bearer, `send_resolved`, `max_alerts: 20`) → WhatsApp +
e-mail to `NOTIF_INTERNAL_*` (texts CONTRACT §15). Critical alerts are also e-mailed directly to `ALERT_EMAIL_TO`
(fallback when notificaciones is down). Inhibit: a warning is muted while the same alert/service is critical; every
alert of a service is muted while `VijorServicioCaido` fires for it.

Severity of A13 (disk) and A14 (memory) is templated from the value (critical below 7 % / 5 %, warning below
15 % / 10 %, both after 5 min) so the file keeps exactly one rule per alert.

### Metric names (verified 2026-11-08)

- Kit and services: names of CONTRACT §4.4 / §10.1, checked against the running dev services' `/metrics`.
- `prometheus-nats-exporter` 0.17.3 with `-jsz=all`: `jetstream_stream_last_seq{stream_name}`,
  `jetstream_stream_total_messages{stream_name}`, `jetstream_consumer_num_pending{stream_name,consumer_name}` —
  confirmed by running the pinned exporter once against the dev NATS. A4 uses `last_seq` (monotonic; critique M2).
- Every metric a dashboard uses must be in `KNOWN_METRICS` (`tools/ops/src/domain/dashboards.ts`).

## Dashboards (`dashboards/`, folder "Vijor")

| uid | Content |
|---|---|
| `vijor-overview` | services up, DLQ last 24 h, oldest outbox, consumer pending, last backup / drill age, SLA breaches; outbox age, consumers top 10, sweep ages, alerts firing (`ALERTS`), memory and disk available |
| `vijor-services` | variable `$service`: up, db/NATS, restarts, rss and heap limit, heap ratio, event loop p99, CPU, events by outcome, outbox/webhook inbox |
| `vijor-negocio` | tickets and security incidents open, SLA breaches 30 d, reports pending/failed, invoices awaiting PAC, charges failed, messages failed per channel, oldest queued message |
| `vijor-logs` | Loki: error rate per service, logs of `$service` filtered by pino level |

Edit the JSON in the repo (UI changes are not kept) and run
`node tools/ops/dist/cli.js dashboards-check infra/grafana/dashboards` (0 findings).

## Validation (dev server, one-shot containers only — never `--profile obs up`)

```bash
T=$(mktemp -d /tmp/vijor-p7-am.XXXX)
ALERT_EMAIL_TO=ops@example.com ALERT_EMAIL_FROM=alertas@example.com ALERT_SMTP_SMARTHOST=smtp.example.com:587 \
ALERT_SMTP_USER=x RUNBOOK_BASE_URL=https://example.com/runbooks ABSENT_COMPONENTS= \
  node tools/ops/dist/cli.js render-obs --out $T
docker run --rm --entrypoint promtool -v $T:/p:ro prom/prometheus:v3.3.1 check rules /p/rules/vijor.rules.yml
docker run --rm --entrypoint promtool -v $PWD/infra/grafana/prod:/etc/prometheus:ro prom/prometheus:v3.3.1 \
  check config --syntax-only /etc/prometheus/prometheus.yml
docker run --rm --entrypoint amtool -v $T:/a:ro prom/alertmanager:v0.28.1 check-config /a/alertmanager.yml
node tools/ops/dist/cli.js dashboards-check infra/grafana/dashboards
rm -rf $T
```

Uptime checks: `../uptime-kuma/README.md`. Runbook: `docs/runbooks/observability.md`.
