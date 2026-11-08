# services/monitoreo

Monitoring module (Phase 3, port **3014**): the Tactical RMM adapter (simulated by default), the RMM webhook and its dev
simulator, agents, alerts, backups and monthly device counts, and native internet-link probes with a control target,
flap handling and a blindness alert. Read models of accounts and contracts come from clientes events only.
Generated from `tools/gen-service/template` (ADR-0007): health, auth, audit, outbox/inbox events and migrations come
from `@vijor/service-kit`. Contract: `CONTRACT.md` §2 F8.3–F13, §4.4, §4.6, §5.2, §6.7, §7.

## Layout

`src/domain` pure rules (state machine, control target, device count, backup age, webhook parsing, sites, inventory
hash; ≥ 90 % lines / 85 % branches) → `src/application` use cases → `src/infrastructure` (Drizzle schema, env, RMM
adapters, prober, `safely`) → `src/http` controllers + Zod DTOs + views → `src/events` (`ClientesConsumer`,
`MonitoreoJobs`).

## API (`/api/v1`; R1 = admin, coordinador, tecnico · R2 = admin, coordinador)

| Method | Path | Roles | Purpose |
|---|---|---|---|
| POST | `/webhooks/rmm` | public + `Authorization: Bearer <RMM_WEBHOOK_SECRET>` | Tactical RMM alert failure / resolved (idempotent by `<alertId>:failure\|resolved`); 401 bad secret, 400 unparseable or no `agent.agent_id` |
| GET | `/status` | R1 | `mode`, `devTools`, `jobsEnabled`, control target state (`lastProbeRunAt`, `lastProbeControlOk`, `controlBlindSince`), `activeMonitors`, `creditClaimThresholdMin` (A1), `unmonitoredInternetSites`, `rmmSyncError` |
| GET | `/accounts` | R1 | accounts of the read model with `internetSites`, `unmonitoredInternetSites`, agent / open-alert / monitor counts |
| PUT | `/accounts/:id/rmm` | R2 | `{rmmClientId}`: the Tactical RMM client pk of the account (409 `account_not_synced`, `rmm_client_taken`) |
| GET | `/agents` | R1 | `?accountId=&unmapped=true` |
| PATCH | `/agents/:id` | R2 | `{countedForBilling?, accountId?, retired?}` |
| GET | `/alerts` | R1 | `?accountId=&open=&severity=&rmmAlertId=&ticketId=&unmapped=` (newest first) |
| GET | `/backups` | R1 | `?accountId=&agentId=` |
| GET | `/device-counts` | R1 | `?accountId=&period=` (period desc) |
| GET | `/link-monitors` | R1 | `?accountId=` (active first, with the open incident) |
| POST | `/link-monitors` | R2 | `{accountId, siteId, target, method, intervalSec?, failureThreshold?, recoveryThreshold?, carrierName?, carrierEmail?, carrierPhone?, circuitId?, carrierAccountRef?}` → 201; 400 `invalid_target` / `site_not_in_account`, 409 `account_not_synced` / `monitor_exists` |
| PATCH | `/link-monitors/:id` | R2 | any monitor field or `active`; a target change keeps the counters and the open incident; `active: true` on an inactive monitor starts afresh (see "Link monitors") |
| DELETE | `/link-monitors/:id` | R2 | soft delete → `{active: false}`; the monitor keeps its last known state while inactive |
| GET | `/link-incidents` | R1 | `?accountId=&monitorId=&open=&id=&ticketId=` (downAt desc); each with `carrierClaimNumber`, `carrierClaimNumberAt`, `creditClaimRequestedAt` (A1) |
| PATCH | `/link-incidents/:id` | R2 | A1: `{carrierClaimNumber: string \| null}` (strict, 1–80 chars) → `LinkIncidentView`; `null` clears the number and its time; 404 `incident_unknown` ("No encontramos esa caída del enlace"); no event, the kit's audit log records who did it |
| GET | `/accounts/:id/remote-access` | R1 | Phase 5: `?limit=` (1–200, 50) → `[{at, hostname, technicianName, action}]` (remote sessions, commands, scripts on the account's devices, newest first) |
| GET | `/portal/monitoring` | portal (`@PortalAccount`) | Phase 5: `{simulated, agents: [{rmmAgentId, hostname, online, lastSeenAt, backup: {ok, lastOkAt} \| null}], links: [{siteName, state: "arriba" \| "caido" \| "sin_datos", since}]}` of the signed-in account only (retired agents and inactive monitors excluded); staff, a cliente without account, staff+cliente or a non-`portal` client → 403 `solo_clientes` |
| POST | `/jobs/device-count` | admin | `{period?, accountIds?}` (default previous Panamá month; Phase 5: `accountIds` narrows the run, without it every account with agents) → `{period, accounts: [{accountId, count, emitted}]}` |
| POST | `/jobs/backup-check` | admin | manual check (always runs: it waits up to 5 s for a concurrent cron or catch-up run, then `skipped: "busy"`) → `{checkId, checked, failing, unmapped, events: [{agentId, ticketId}]}` |
| POST | `/jobs/link-probe` | admin | `{monitorId?}` → `ProbeRunResult` (`skipped: "busy"` when another pass runs: call again) |
| POST | `/jobs/rmm-sync` | admin | real mode: reconcile agents, backups and alerts; simulated → zeros; 502 when Tactical RMM fails |
| POST | `/dev/rmm/agents` | dev gate | `{accountId, agents: [{hostname, monitoringType?, os?, serial?, rmmAgentId?, countedForBilling?, lastSeenAt?}]}` → 201 `AgentView[]`; default `rmmAgentId` = `sim-<accountId>-<slug(hostname)>` (the whole uuid: the first 8 digits of a uuidv7 repeat for accounts created in the same minute) |
| POST | `/dev/rmm/alerts` | dev gate | `{agentId \| rmmAgentId, severity, kind?, message}` → 201 `{alertId, duplicate: false, ticketId?}` |
| POST | `/dev/rmm/alerts/:alertId/resolve` | dev gate | `:alertId` = the RMM alert id (`AlertView.rmmAlertId`, the `alertId` returned by `POST /dev/rmm/alerts`, `sim-…`), URL-encoded, no body → `{alertId, duplicate, ticketId?}` (404 unknown) |
| POST | `/dev/rmm/backups` | dev gate | `{agentId, ok, lastOkAt?, detail?}` → `BackupView` |
| POST | `/dev/rmm/sessions` | dev gate | Phase 5: `{rmmAgentId, technicianId, technicianName?, action? (sesion_remota \| comando \| script), at?, rmmSessionId?}` → `{ingested, accessId?, published?}`; same `RemoteAccessService.ingest` as the real audit pull; 404 unknown agent; a repeated `rmmSessionId` → `{ingested: false}`; 403 `modo_real` with `RMM_MODE=real` |
| POST | `/dev/links/:id/force` | dev gate | `{status: "down" \| "up", at?}` → synthetic outcomes through the state machine; `at` (A1, default now) backdates them, so a demo can stage a long outage (`down` at now − 7 h, then `up`) |
| GET | `/dev/outbox` | admin + dev gate | `?subject=monitoreo.…&limit=` → this service's outbox rows (`monitoreo.*` only) |

Dev gate (C8): `@Public()`, 403 `dev_only` unless `ENV_NAME` is `dev`/`test`, and also when `RMM_MODE=real`. The
simulator builds the same §3.5 body Tactical RMM would send and goes through the same parser and `RmmIngestService`.

Body-less calls (`POST /jobs/backup-check`, `POST /jobs/rmm-sync`, `POST /dev/rmm/alerts/:alertId/resolve`,
`DELETE /link-monitors/:id`, and `POST /jobs/device-count` / `link-probe` without fields) accept an empty body, also with
`content-type: application/json`, which the ERP's `api()` always sends (tested in `test/*.int.test.ts`).

**Language of errors.** Everything staff read is Spanish of Panamá: problem `detail`s, a monitor's `lastError`
(`conexión rechazada (ECONNREFUSED)`, `sin respuesta en 5000 ms`, `destino no válido: se espera host:puerto`,
`forzado por el simulador de desarrollo`), `/status.rmmSyncError` and the 502 detail of `POST /jobs/rmm-sync`
(`Tactical RMM rechazó la clave de API (HTTP 401 en GET /agents/); revisa RMM_API_KEY`, `Tactical RMM no respondió en
15000 ms (GET /agents/)`). The socket code or the library detail stays in parentheses (`src/infrastructure/net-errors.ts`);
a failure that is not an RMM API error is stored as `error interno del monitoreo; revisa el registro del servicio`. Log
lines stay English.

**Access log (Phase 5, ADR-0013).** `@CustomerData` marks the staff reads filtered by account (`GET /agents`,
`/alerts`, `/link-monitors`, `/link-incidents` with `?accountId=` → resource `monitoreo`; `GET /backups?accountId=` →
`respaldos`; `GET /accounts/:id/remote-access`) and the portal read; `GET /backups?agentId=` alone records with the
agent's account and hostname. The kit throttles to one entry per (actor, account, resource, id, action) per 10 minutes
and publishes `monitoreo.consulta.registrada.v1`; unfiltered lists are not recorded. Remote sessions are a separate
source: `remote_access_log` (one row per RMM session id, `webhook_inbox ("rmm_audit", id)`) and
`monitoreo.acceso.registrado.v1`, only for a non-retired agent of a customer that is not cancelled (other rows are
kept with `account_id null`, no event).

## Events

Publishes (`VIJOR_MONITOREO`): `monitoreo.alerta.critica.v1` (critical alert of an `activo` account, with the
pre-allocated mesa `ticketId`, N1/N14), `monitoreo.alerta.resuelta.v1`, `monitoreo.inventario.actualizado.v1` (only
when the account's inventory hash changes), `monitoreo.respaldo.fallido.v1` (stable `ticketId` while the failure
lasts), `monitoreo.respaldo.estado.v1`, `monitoreo.conteo_equipos.mensual.v1` (new row or changed `payload_hash`),
`monitoreo.enlace.caido.v1` / `monitoreo.enlace.recuperado.v1` (incident `ticketId`; `reopened: true` after a flap),
`monitoreo.sondeo.estado.v1` (control target blind / restored). Monitoring tickets use their ticket id as the
envelope correlation id. Phase 5: `monitoreo.acceso.registrado.v1` (remote session, command or script on a customer
device: real audit pull or `/dev/rmm/sessions`; correlation id = the access id) and `monitoreo.consulta.registrada.v1`
(access log, see above). `parche.aplicado` is real-adapter only and not produced yet.

Consumes (durable `monitoreo-on-clientes`): `clientes.cuenta.creada.v1`, `clientes.cuenta.actualizada.v1`,
`clientes.contrato.activado.v1`, `clientes.contrato.cancelado.v1`. The first start replays up to 30 days of
`VIJOR_CLIENTES`; upserts are guarded by `last_event_at`. Accounts older than 30 days: `POST /api/v1/admin/republish`
on clientes. `cuenta.actualizada` mirrors the snapshot as is: a customer who signs again after cancelling
(`reason: "contrato_nuevo"`) goes back from `cancelado` to `activo` and its monitors are probed again; internet sites
come from `contrato.activado.sites` or from the snapshot's `contracts[].sites` (soporte contracts carry `[]`). Only
`contrato.activado` never revives a cancelled contract row.

## Link monitors

- Probe pass: in-process every `LINK_PROBE_INTERVAL_SEC`, single runner (session advisory lock 7320 on a dedicated
  pool client); the control target (`LINK_CONTROL_TARGET`) is probed once per pass and, when it fails, every outcome
  is `skipped`. Probes run outside any transaction, 10 at a time, `LINK_PROBE_TIMEOUT_MS` each; `http` = any HTTP
  answer (redirects not followed, TLS certificate errors count as up: customer routers with self-signed certificates),
  `tcp` = a completed handshake. On a port that `fetch` refuses locally (the WHATWG "bad ports": 9, 21, 25, 53, 5060,
  6000, 10080, …) an `http` probe falls back to a TCP handshake on that port, so such a monitor is not down forever.
  ICMP is not available (needs `CAP_NET_RAW`).
- Down after `failureThreshold` consecutive failures, up after `recoveryThreshold` successes; a new down within
  `LINK_FLAP_WINDOW_MIN` of a recovery reopens the same incident and ticket (no new customer notice, no new carrier
  claim). After `LINK_CONTROL_BLIND_RUNS` failed control runs `sondeo.estado {ok:false}` alerts the staff.
- Monitors of accounts that are not `activo` or whose internet service ended (`contract_rm.effective_end_at` passed)
  are not probed (N36).
- A pause is never continued. On the first pass that skips a monitor for N36, and when an inactive monitor is
  reactivated (`PATCH {active: true}`), the monitor goes back to `unknown` with both counters at 0, and an open
  incident is closed at its last probe (`up_at` = that probe, `downtime_min` = the downtime observed) **without any
  event**: the customer gets no late `enlace_recuperado` counting the pause as downtime, and mesa keeps the ticket
  for a person. After the pause the link needs `failureThreshold` new consecutive failures to go down again (a down
  within `LINK_FLAP_WINDOW_MIN` of that last probe still reopens the same incident). While inactive (`DELETE` or
  `active: false`) a monitor keeps its last known state, which the ERP shows.
- **Carrier claim, account reference and credit request (A1, D30).** The monitor keeps the customer's account or
  service number with the carrier (`carrierAccountRef`, `carrier_account_ref`); it travels as `carrier.accountRef` in
  `monitoreo.enlace.caido.v1` and `…recuperado.v1`, and notificaciones prints it in the carrier e-mails. Staff type the
  carrier's claim number from its reply on the incident (`PATCH /link-incidents/:id`); the recovery event carries it
  (`carrierClaimNumber`). The outage duration is `downtime_min`, counted from the first failed probe and, after a flap,
  from the original `down_at`. At the recovery whose `downtime_min` is **strictly greater** than
  `LINK_CREDIT_CLAIM_MIN_DOWNTIME_MIN` (default 360 = 6 h; domain `creditClaimDue`), the incident gets
  `credit_claim_requested_at` and `monitoreo.enlace.recuperado.v1` carries `creditClaim {thresholdMin}`:
  notificaciones asks the carrier for the prorated credit **on the customer's behalf** and tells the customer the
  decision is the carrier's. A reopened incident keeps the flag, so there is at most one automatic request per
  incident; an incident whose first recovery was under the threshold gets it at the later recovery that is over it.
  The carrier's own measurement of the outage prevails over ours; ours is the figure the customer and the carrier are
  told. The threshold changes without code (env) once the final rule is verified. No site copy mentions the credit.
- **SSRF note:** the probes reach any URL or `host:port` from this host, including private addresses. Only admin and
  coordinador can create or change monitors (accepted risk, trap #71); never open these endpoints to customers.

## Jobs

| Job | Kind | When (UTC → Panamá) | Without Redis |
|---|---|---|---|
| link probe | in-process | every `LINK_PROBE_INTERVAL_SEC` | always on |
| `device-count-monthly` | BullMQ cron | `0 11 1 * *` = 06:00 day 1 (previous month) | hourly catch-up of the previous month for accounts without a row or whose row was counted while the month was in progress (`window_end` before its end) + `POST /jobs/device-count` |
| `backup-check-daily` | BullMQ cron | `0 12 * * *` = 07:00 | hourly catch-up after 07:00 (`job_runs`) + `POST /jobs/backup-check` |
| maintenance | in-process | hourly and at boot | always on |
| `rmm-sync` | in-process | every 10 min, real mode only (Phase 5: ends with the TRMM audit pull, cursor `monitoreo_settings.rmm_audit_cursor`, first run 24 h back) | always on in real mode |

## Environment (`.env.example`)

Base keys of the kit plus `REDIS_URL` (`/5`), `RMM_MODE` (`simulated`), `RMM_BASE_URL`, `RMM_API_KEY`,
`RMM_WEBHOOK_SECRET` (≥ 24 chars), `RMM_BACKUP_MAX_AGE_HOURS` (36), `LINK_PROBE_INTERVAL_SEC` (60),
`LINK_FAILURE_THRESHOLD` (3), `LINK_RECOVERY_THRESHOLD` (2), `LINK_PROBE_TIMEOUT_MS` (5000), `LINK_FLAP_WINDOW_MIN`
(30), `LINK_CONTROL_TARGET` (`https://dns.google`), `LINK_CONTROL_BLIND_RUNS` (5), `DEVICE_ACTIVE_DAYS` (30), `LINK_CREDIT_CLAIM_MIN_DOWNTIME_MIN` (360, 1–10 080; A1). Boot
guards: `RMM_MODE=simulated` is refused in prod; real mode needs `RMM_BASE_URL` and `RMM_API_KEY`; a `change-me…`
webhook secret is refused in real mode, staging and prod; `LINK_CONTROL_TARGET` must be http(s).

## Simulator walk-through (dev)

```bash
M=http://localhost:3014/api/v1
curl -s $M/accounts                                   # the account must be in the read model (clientes replay/republish)
curl -s -XPOST $M/dev/rmm/agents -H 'content-type: application/json' \
  -d '{"accountId":"<id>","agents":[{"hostname":"PC-RECEPCION"},{"hostname":"SRV-ARCHIVOS","monitoringType":"server"}]}'
curl -s -XPOST $M/dev/rmm/alerts -H 'content-type: application/json' \
  -d '{"rmmAgentId":"<rmmAgentId>","severity":"critical","kind":"availability","message":"SRV-ARCHIVOS dejó de reportar"}'
curl -s -XPOST $M/dev/rmm/alerts/<alertId>/resolve
curl -s -XPOST $M/dev/rmm/backups -H 'content-type: application/json' -d '{"agentId":"<agentId>","ok":false}'
curl -s -XPOST $M/jobs/backup-check
curl -s -XPOST $M/jobs/device-count -H 'content-type: application/json' -d '{"period":"2026-11"}'
curl -s -XPOST $M/jobs/link-probe -H 'content-type: application/json' -d '{"monitorId":"<id>"}'
```

## Real mode checklist (Tactical RMM)

1. **API key** (Settings → Global Settings → API Keys) bound to a user whose role has `can_list_agents`,
   `can_list_clients`, `can_list_sites`, `can_view_customfields` and `can_list_alerts`, without client/site scoping
   (agents of clients outside the scope are simply not synced). `RMM_BASE_URL` = the `api.` host, `RMM_API_KEY` = the
   key. `rmm-sync` retires an agent that TRMM no longer lists while it still lists other agents of the same client
   (uninstalled); an agent that reappears is active again.
2. **Custom fields** (Settings → Global Settings → Custom Fields): `CuentaERP` on model **client** (or on agent, which
   wins) holding the ERP account uuid. Backup status uses the agent fields `BackupOk` (checkbox or text "ok/fail")
   and `BackupLastOk` (date) written by a collector task — **this convention is unverified** (tactical-rmm-spec §5);
   confirm it with the real backup tool before relying on backup tickets. Without `CuentaERP`, map clients with
   `PUT /accounts/:id/rmm`.
3. **Global Key Store**: create `MONITOREO_TOKEN` with the value of `RMM_WEBHOOK_SECRET` (≥ 24 random characters).
4. **URL Actions** (Settings → Global Settings → URL Actions), type REST, method POST, URL
   `https://<monitoreo host>/api/v1/webhooks/rmm` (**HTTPS only** in real mode: the Bearer secret travels in the
   request), headers `{"Content-Type": "application/json", "Authorization": "Bearer {{global.MONITOREO_TOKEN}}"}`,
   body (one action with `"event": "alert.failure"`, a second identical one with `"event": "alert.resolved"`). The
   body carries only the fields monitoreo reads: the tactical-rmm-spec §3.5 body minus its unused fields, in particular
   the free-text ones (`client.name`, `check.desc`, `check.more_info`). Never add `stdout` or any other free-text
   field: TRMM does not escape a double quote in a value, and one quote breaks the JSON (the parser ignores fields it
   does not read and takes a missing one as `None`):

   ```json
   {
     "source": "tacticalrmm",
     "event": "alert.failure",
     "alert": {"id": {{alert.id}}, "type": "{{alert.alert_type}}", "severity": "{{alert.severity}}", "message": "{{alert.message}}",
               "time": "{{alert.alert_time}}", "resolved_on": "{{alert.resolved_on}}"},
     "agent": {"agent_id": "{{alert.agent.agent_id}}", "hostname": "{{agent.hostname}}", "plat": "{{agent.plat}}",
               "monitoring_type": "{{agent.monitoring_type}}", "last_seen": "{{agent.last_seen}}"},
     "client": {"id": {{alert.client.id}}, "account_id": "{{client.CuentaERP}}"},
     "site": {"name": "{{site.name}}"},
     "check": {"type": "{{alert.assigned_check.check_type}}"}
   }
   ```
5. **No double quotes in TRMM names**: `{{alert.message}}` and `{{site.name}}` repeat the client, site, agent and check
   names, so a `"` in any of them (a client called `Distribuidora "El Sol", S.A.`) breaks the JSON of every webhook of
   that customer. TRMM then posts the body as a JSON string literal, `POST /webhooks/rmm` answers 400 (`rmm webhook
   rejected: unparseable body` in the log) and that customer's alerts reach monitoreo only through the 10-minute
   `rmm-sync`, and only for severities with dashboard alerts (step 6). Rename them in TRMM without `"` (typographic
   quotes “ ” are fine), or accept the 10-minute delay.
6. **Alert templates**: attach the two URL Actions as failure and resolved actions, and enable **dashboard alerts for
   every severity that sends a webhook** (the reconciliation reads open alerts from the dashboard list; it never
   resolves an alert on absence alone). Info alerts arrive only with `notify_on_info_alerts`.
7. Set `RMM_MODE=real`, restart, check `GET /status` (`mode: "real"`, `rmmSyncError: null`) and
   `POST /jobs/rmm-sync`. TRMM does not retry webhooks: `rmm-sync` (every 10 min) ingests missed failures and
   resolutions through the same idempotency keys.

8. **Remote sessions (Phase 5, verify in staging).** The audit pull calls `PATCH /logs/audit/` with
   `{pagination: {sortBy: "entry_time", descending: false, page, rowsPerPage: 100}, timeFilter: <days>}` and keeps the
   entries whose `action` is `remote_session`, `execute_command` or `execute_script` with an `agent_id`
   (`id` → session id, `username` → technician, `entry_time` → time). Field names come from the TRMM 1.6.1 sources
   (`logs/views.py`), never exercised against a live server: add `can_view_auditlogs` to the API-key role, open a
   remote session on a test agent, run `POST /jobs/rmm-sync` and check `GET /accounts/:id/remote-access`. Sessions
   opened directly in MeshCentral (not through TRMM's "Take Control") are **not** in the TRMM audit log, so
   `confidencialidad_bitacora` stays OFF until this is verified (CONTRACT D16).

## Run

```bash
cp .env.example .env            # fill REDIS_URL from the root .env; AUTH_DISABLED=true only in dev
corepack pnpm --filter @vijor/monitoreo build
(cd services/monitoreo && node --env-file=.env dist/main.js)
corepack pnpm --filter @vijor/monitoreo exec vitest run src/domain --coverage
corepack pnpm --filter @vijor/monitoreo test   # integration tests need the dev stack and monitoreo stopped (N31)
```

Migrations: `drizzle/0000_*` was generated before the first boot; schema changes are new generated migrations
(`corepack pnpm --filter @vijor/monitoreo db:generate`), never edits.
