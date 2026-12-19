## monitoreo — retired in Phase 8 (history)

Phase 8 (ADR-0016) deleted this module; `vijor_monitoreo` is dropped by the retire procedure after a dump (`.p8-retire/` in dev, `/srv/vijor/backups/p8-retire/` on a host) and the hand-over CSVs for Vijor NetOps (`monitoreo-handover-<stamp>.csv` from `link_monitors`: account_id, site_id, site_name, target, method, active, carrier_name, carrier_email, carrier_phone, circuit_id, account_ref; `agents-<stamp>.csv`: account_id, hostname, os, serial, last_seen_at, counted_for_billing). The Phase 3–7 model follows unchanged as history.

```mermaid
erDiagram
  AGENT ||--o{ ALERT : raises
  AGENT ||--o{ BACKUP_STATUS : reports
  AGENT ||--o{ ACCESS_LOG : sessions
  ACCOUNT_RM ||--o{ AGENT : owns
  ACCOUNT_RM ||--o{ LINK_MONITOR : links
  LINK_MONITOR ||--o{ LINK_INCIDENT : incidents
  AGENT { uuid id PK  text rmm_agent_id UK  uuid account_id FK  text hostname  text os  text client_rmm_id  timestamptz last_seen_at  bool counted_for_billing }
  ALERT { uuid id PK  text rmm_alert_id UK  uuid agent_id FK  text severity  text kind  text message  timestamptz at  timestamptz resolved_at  uuid ticket_ref }
  DEVICE_COUNT { uuid id PK  uuid account_id FK  text period  int count  jsonb agents  timestamptz computed_at }
  BACKUP_STATUS { uuid id PK  uuid agent_id FK  timestamptz last_ok_at  timestamptz last_check_at  bool ok  text detail }
  PATCH_RUN { uuid id PK  uuid agent_id FK  jsonb patches  timestamptz at  text status }
  LINK_MONITOR { uuid id PK  uuid account_id FK  uuid site_id  text target "ip/host"  text method "icmp|http"  int interval_sec  text status "up|down"  timestamptz last_change_at }
  LINK_INCIDENT { uuid id PK  uuid monitor_id FK  timestamptz down_at  timestamptz up_at  int downtime_min  uuid ticket_ref  bool carrier_claim_sent }
  ACCESS_LOG { uuid id PK  uuid agent_id FK  text technician_id  text action  timestamptz at  text rmm_session_id UK }
  ACCOUNT_RM { uuid account_id PK  text company  text rmm_client_id  text status }
```

Amendment A1 (migration `0001_*`, four nullable columns): `LINK_MONITOR.carrier_account_ref` (the customer's account or service number with the carrier, printed in the carrier e-mails and carried as `carrier.accountRef`); `LINK_INCIDENT.carrier_claim_number` and `carrier_claim_number_at` (typed by staff from the carrier's reply, `PATCH /link-incidents/:id`), `credit_claim_requested_at` (set once, at the recovery whose downtime is strictly over `LINK_CREDIT_CLAIM_MIN_DOWNTIME_MIN`, 360; a flap keeps it, so at most one automatic credit request per incident). The outage duration is the existing `downtime_min` counted from the original `down_at`; the carrier's own measurement prevails.

Notes: everything inbound goes through `webhook_inbox` keyed by the RMM id. The monthly count job runs on day 1 and publishes `monitoreo.conteo_equipos.mensual` per account.

Phase 3 refinements (new service, `services/monitoreo/src/infrastructure/db/schema.ts`, migration `0000_*`):

- `ACCOUNT_RM { uuid account_id PK  text company  text whatsapp  jsonb sites  text status  text rmm_client_id UK  text inventory_hash  timestamptz last_event_at }` — fed by `clientes.cuenta.creada|actualizada`; `inventory_hash` (sha256 of the sorted agent snapshot) gates `monitoreo.inventario.actualizado`.
- `CONTRACT_RM { uuid contract_id PK  uuid account_id  text kind "soporte|internet"  jsonb sites "site names"  text status  timestamptz effective_end_at  timestamptz last_event_at }` — the internet sites of each account (sites without an active link monitor are listed as `unmonitoredInternetSites`) and the end of service (probes stop for accounts that are not `activo` or whose internet contract ended).
- `AGENT` adds `monitoring_type server|workstation`, `serial`, `site_name`, `simulated`, `retired_at`; `counted_for_billing` defaults on insert to `monitoring_type !== 'server'` (ERP override); an agent without `account_id` is unmapped and never counted.
- `ALERT.ticket_ref` — the mesa ticket id pre-allocated when `monitoreo.alerta.critica` is emitted (null = no ticket: warning/info or an account that is not activo); plus `account_id`, `resolved_emitted_at`, `simulated`, `raw`.
- `DEVICE_COUNT` (`device_counts`, unique `(account_id, period)`) adds `window_end` and `payload_hash`: an event is emitted only when the row is new or the hash changed.
- `BACKUP_STATUS` (one row per agent) adds `account_id`, `consecutive_failures`, `simulated` and `failure_ticket_ref` — the ticket id of the current failure episode (kept while it fails, cleared when the backup is healthy again).
- `LINK_MONITOR` adds `site_name`, `site_address`, `method http|tcp`, the thresholds `failure_threshold` (3) and `recovery_threshold` (2), `consecutive_failures`, `consecutive_successes`, `first_failure_at`, `status up|down|unknown`, `last_probe_at`, `last_error`, `last_latency_ms`, the carrier columns `carrier_name`, `carrier_email`, `carrier_phone`, `circuit_id`, and `active` (soft delete); one active monitor per (site, target).
- `LINK_INCIDENT` adds `account_id`, `site_id`, `detected_at`, `ticket_ref` (pre-allocated mesa ticket id), `carrier_claim_sent` (the claim was requested, to the carrier or to `NOTIF_INTERNAL_EMAIL` when the monitor has no carrier e-mail) and `reopened_count` (a down within `LINK_FLAP_WINDOW_MIN` of a recovery reopens the incident: no new notice or claim); one open incident per monitor (`up_at is null`).
- `JOB_RUN { text job PK  text run_key PK  timestamptz started_at  timestamptz finished_at  jsonb result }` — once-per-key markers of the catch-up runs (backup check per Panamá day).
- `MONITOREO_SETTINGS { text key PK  jsonb value }` — `probe_control`: the control-target state of the probe loop (failed runs, blind since), behind `monitoreo.sondeo.estado`.
- **Deferred**: the `PATCH_RUN` table (its event is defined, produced only by the real RMM adapter) and the `icmp` probe method (needs `CAP_NET_RAW`; probes are `http|tcp` from the monitoreo host).
- Phase 5 (migration `0002_panoramic_tiger_shark`, **1 new table**, replaces the deferred `ACCESS_LOG`; retired with the module in Phase 8): `REMOTE_ACCESS_LOG { uuid id PK  text rmm_session_id UK  uuid account_id "null = agent of no active customer"  uuid agent_id  text rmm_agent_id  text hostname  text technician_id  text technician_name  text action "sesion_remota|comando|script"  timestamptz at  text source "rmm|simulado"  bool published }` — remote sessions from the Tactical RMM audit log (real pull inside the hourly `rmm-sync`, cursor `monitoreo_settings.rmm_audit_cursor`; dev `POST /dev/rmm/sessions`), idempotent by `rmm_session_id` and `webhook_inbox (source "rmm_audit")`; a row of a customer's agent publishes `monitoreo.acceso.registrado` once. Index `(account_id, at)`.

