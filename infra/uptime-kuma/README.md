# Uptime Kuma — monitors (staging/production, profile `obs`)

`monitors.json` holds the uptime checks of CONTRACT §10.4 with `{APEX}` placeholders. It is imported **once** by
the owner into the `uptime-kuma` container of the production stack (1.23.x). Nothing here runs on the dev server.

## Monitors (23)

| Kind | Name (status page) | URL | Interval |
|---|---|---|---|
| public | Sitio web | `https://{APEX}/` | 60 s, cert expiry on |
| public | ERP | `https://erp.{APEX}/login` | 60 s, cert expiry on |
| public | Portal de clientes | `https://portal.{APEX}/login` | 60 s, cert expiry on |
| public | App de técnicos | `https://tecnico.{APEX}/login` | 60 s, cert expiry on |
| public | Inicio de sesión | `https://id.{APEX}/realms/vijor/.well-known/openid-configuration` | 60 s, cert expiry on |
| public | Integraciones | `https://api.{APEX}/healthz` | 60 s, cert expiry on |
| internal | Servicio `<svc>` (interno) ×10 | `http://<svc>:3000/health/ready` | 60 s |
| internal | Sitio web / ERP / Portal de clientes / App de técnicos (interno) | `http://web:3100/robots.txt`, `http://erp:3101/login`, `http://portal:3102/login`, `http://tecnico:3103/login` | 60 s |
| internal | Gotenberg (interno) | `http://gotenberg:3000/health` | 60 s |
| internal | Respaldos ops (interno) | `http://ops:9105/healthz` | 60 s |
| internal | Keycloak (interno) | `http://keycloak:9000/health/ready` | 60 s |

There is deliberately **no NATS monitor** (`nats:8222`): Kuma is not on the `data` network; NATS is watched through
`nats-exporter` and the alerts A4/A7 (critique M9). Every monitor carries the tags `publico`/`interno` and
`componente=<name>`.

Kuma does **not** notify anybody by itself: Prometheus scrapes its `monitor_status` and
`monitor_cert_days_remaining` metrics and the alerts A3 (`VijorChequeoDeDisponibilidad`) and A18
(`VijorCertificadoPorVencer`) go through Alertmanager → notificaciones like every other alert (D22).

## Import (owner, once per environment)

1. Render the file for the environment; absent components (`ABSENT_COMPONENTS` in
   `infra/compose/state/<env>.tags`; empty by default since Phase 8) are dropped with `--skip a,b`:
   ```bash
   # from a checkout with Node 22 and tools/ops built (the build host, or any workstation):
   node tools/ops/dist/cli.js render-kuma --apex vijornetworks.com --out /tmp/kuma-import.json
   ```
   Staging: `--apex staging.vijornetworks.com` (staging runs without the obs profile by default).
2. Open `https://status.<apex>` from an allow-listed IP (go-live O10), create the admin user (password manager).
3. **Settings → Backup → Import**, choose `/tmp/kuma-import.json`, option "Skip existing". Delete the file after.
4. **Status page**: Status Pages → New → slug `vijor`, title "Estado de Vijor Networks"; add the six public
   monitors only (Sitio web, ERP, Portal de clientes, App de técnicos, Inicio de sesión, Integraciones). Public
   read-only (go-live O11, default yes).
5. **Metrics API key**: Settings → API Keys → Add (name `prometheus`, no expiry). Write the key into
   `infra/compose/secrets/prod/kuma_metrics_key` (mode 400, owned by uid 65534 — the Prometheus user), then
   restart Prometheus: `infra/compose/vijor.sh prod restart prometheus`. Check in Prometheus → Targets that the
   `kuma` job is UP. Rotation: add a new key, replace the file, restart Prometheus, delete the old key.

## After a component becomes present

When a component that was left absent is deployed, import its internal monitor by hand (Add New Monitor → HTTP,
`http://<component>:3000/health/ready`, 60 s, tags `interno`, `componente=<component>`) or re-import the full
rendered file with "Skip existing". Phase 8: an environment imported before Phase 8 deletes the old internal
monitor of the retired module and imports "Servicio integraciones (interno)"
(`http://integraciones:3000/health/ready`) the same way.

## Notes

- The backup import is the 1.23 format (`version`, `notificationList`, `monitorList`); Kuma 2.x drops the
  backup feature — re-check this procedure before upgrading the pinned image.
- Monitor names are the `monitor_name` label of the metrics and appear in the alert texts
  («Falla la revisión de disponibilidad «ERP».»); renaming a monitor renames the alert.
