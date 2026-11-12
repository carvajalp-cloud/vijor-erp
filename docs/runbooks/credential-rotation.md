# Runbook — credential rotation

Contract: Phase 7 CONTRACT §11.4, D29, D30. One section per row S1–S25 of `secrets-inventory.md`. Nothing here was
executed in Phase 7 (no real credential exists yet).

Shortcuts (host, checkout `/opt/vijor-erp`):

```bash
cd /opt/vijor-erp
V="bash infra/compose/vijor.sh prod"                 # staging: vijor.sh staging
F=infra/compose/.env.production                       # staging: infra/compose/.env.staging
backup_env() { cp -p "$F" "$F.$(date -u +%Y%m%d-%H%M)"; }          # dated copy, mode 600 kept
setkv() { sed -i "s|^$1=.*|$1=$2|" "$F"; }                          # setkv KEY "$(openssl rand -hex 32)" — never echo values
gen() { openssl rand -hex 32; }
```

## When to use

- Scheduled rotation (periods in `secrets-inventory.md`; quarterly credential review, go-live J).
- A credential leaked, a person with access left, a provider forces it (expiry of a Graph client secret or a SAS).
- Resetting a customer's two-step verification (portal OTP).

## Who

The owner (or the person on duty with the owner's approval). Provider-side steps need the owner's provider accounts.

## Prerequisites

- Password manager open; SSH to the host; a maintenance window for rotations that sign users out (S8) or restart
  infrastructure (S1–S5).
- `backup_env` run before every edit of the env file. Staging rotated and verified first when the change is not urgent.

## Steps

General pattern: **generate → set (env file or secret file) → restart in order → verify → revoke the old one**.
Keep the old value only in the password manager's history until the verification passed.

Rules that apply to every section:

- **Generated values are hex only** (`gen` = `openssl rand -hex 32`): they go into connection URLs and the NATS
  config. **Exception `NATS_PASSWORD`**: `n$(gen)` (a letter first, then hex). `nats.prod.conf` expands
  `$NATS_PASSWORD` unquoted, so a value starting with a digit (`3e45…`) parses as a number and nats-server exits;
  `vijor.sh` refuses such a value for every command except `config`. Provider-issued values (SMTP, WhatsApp, PAC…) are pasted as issued; inside `SMTP_URL` URL-encode them.
- **Postgres role passwords are applied only on an empty data directory**: on a running host change them with
  `ALTER ROLE` first (S1, S2), then the env file; recreating `postgres` never changes a password.
- **Secret files** (`infra/compose/secrets/<env>/*`, see `infra/compose/secrets/README.md`): the age identity
  `backup_age_identity.txt` owned by **10001**; `ops_alert_webhook_secret`, `kuma_metrics_key`,
  `alert_smtp_password` owned by **65534**; mode **400**. Write them without echoing (`sudo tee >/dev/null` onto the
  existing file keeps owner and mode; after creating a new file run `sudo chown` + `sudo chmod 400`).
- `vijor.sh` works only on a host whose `/etc/vijor-host` names the environment (one line: `staging` or `prod`).
- `TURNSTILE_SECRET` is never generated (it ships as `CHANGE_ME` and comes from Cloudflare, S17);
  `KEYCLOAK_ADMIN_MODE` stays `real` outside dev; `ALERT_SMTP_USER` is mandatory in prod (`config -q` fails empty).

### S1 PG_ADMIN_PASSWORD

```bash
backup_env; NEW=$(gen)
$V exec -T postgres psql -U vijor_admin -d postgres -c "ALTER ROLE vijor_admin PASSWORD '$NEW'"
setkv PG_ADMIN_PASSWORD "$NEW"; unset NEW
$V up -d --no-deps ops                   # never recreate postgres for this: its env is read only on an empty data dir
$V run --rm --no-deps ops backup --only globals   # proves the admin login with the new password (a small partial set)
```

Postgres role passwords are applied by `infra/postgres/init` **only on an empty data directory**; afterwards the only
way is `ALTER ROLE` (as above). Verify: next nightly backup OK (A16 quiet).

### S2 PG_PASS_<MODULE> (10 modules) and PG_PASS_KEYCLOAK

```bash
backup_env; NEW=$(gen); M=mesa                       # catalogo ventas clientes mesa integraciones notificaciones facturacion contabilidad mercadeo reportes
$V exec -T postgres psql -U vijor_admin -d postgres -c "ALTER ROLE $M PASSWORD '$NEW'"
setkv PG_PASS_$(echo $M | tr a-z A-Z) "$NEW"; unset NEW
$V up -d --no-deps $M                                 # recreate the service with the new DATABASE_URL
```

Keycloak: role `keycloak`, variable `PG_PASS_KEYCLOAK`, recreate `keycloak` (300 s health). Verify: service `healthy`,
A2 quiet. One module at a time.

### S3 REDIS_PASSWORD

```bash
backup_env; setkv REDIS_PASSWORD "$(gen)"
$V up -d --no-deps redis && $V up -d --no-deps clientes mesa notificaciones facturacion reportes ventas   # integraciones uses no Redis (Phase 8)
```

Verify: `/status.jobsEnabled` true where shown; no Redis errors in logs. Correctness never depends on Redis (jobs only
add precision), so a short gap is harmless.

### S4 NATS_USER / NATS_PASSWORD

NATS has one shared user (D29). Rotation restarts NATS and every service:

```bash
backup_env; setkv NATS_PASSWORD "n$(gen)"          # letter first, alphanumeric: vijor.sh refuses anything else
$V up -d --no-deps nats && $V run --rm --no-deps nats-init
for s in catalogo clientes notificaciones mesa ventas facturacion reportes contabilidad mercadeo; do $V up -d --no-deps $s; done
$V --profile obs up -d --no-deps nats-exporter        # prod, if it authenticates
```

Messages published during the restart stay in the outbox and are sent after. Verify: A2/A5 quiet, `vijor_nats_up` 1.

### S5 Garage: GARAGE_RPC_SECRET, GARAGE_ADMIN_TOKEN, S3_ACCESS_KEY, S3_SECRET_KEY

- `GARAGE_ADMIN_TOKEN`: set a new value, recreate `garage`. `GARAGE_RPC_SECRET`: single-node cluster — set, recreate
  `garage` (both are read at start).
- S3 key pair: create a new key in Garage, grant it the six buckets, switch the services, then delete the old key:
  ```bash
  $V exec -T garage /garage key create vijor-<yyyymm>          # prints the new key id and secret: copy them into $F only
  for b in contratos facturas reportes fotos firmas respaldos; do $V exec -T garage /garage bucket allow --read --write --owner $b --key vijor-<yyyymm>; done
  backup_env; nano "$F"                                           # S3_ACCESS_KEY, S3_SECRET_KEY
  for s in ventas mesa facturacion reportes ops; do $V up -d --no-deps $s; done
  $V exec -T garage /garage key delete --yes <old key id>
  ```
  `garage-init` uses the env key at first install only. Verify: reportes `/status.storageOk` true, a PDF download in the
  ERP, next backup includes the buckets.

### S6 KEYCLOAK_ADMIN / KEYCLOAK_ADMIN_PASSWORD (bootstrap)

Used only to create the first master-realm admin (`deploy.md` Step 8); afterwards the bootstrap user is deleted.
Rotation = personal admins change their own password and OTP in the master realm; replace the env value by a fresh
random one (`setkv KEYCLOAK_ADMIN_PASSWORD "$(gen)"`) so it never matches anything.

### S7 CLIENTES_SERVICE_SECRET, VIJOR_OPS_SECRET (Keycloak confidential clients)

1. Admin console (`https://id.<apex>/admin/`, allow-listed IP) → realm `vijor` → Clients → `clientes-service` (or
   `vijor-ops`) → Credentials → **Regenerate**. Copy the new secret into the env file (never anywhere else).
2. `backup_env; nano "$F"` → `CLIENTES_SERVICE_SECRET` / `VIJOR_OPS_SECRET`.
3. Restart: `clientes-service` → `$V up -d --no-deps clientes`; `vijor-ops` → `$V up -d --no-deps ops` (and every later
   `deploy.sh` post-call uses it).
4. Verify: clientes `/status.keycloakAdminMode` `real` and a portal user creation in staging; `vijor-ops`:
   `$V run --rm --no-deps ops admin catalogo POST /api/v1/admin/republish` returns 2xx; `provision.sh --verify`.
   The old secret stops working at regeneration time: do steps 1–3 together.

### S8 AUTH_SECRET_ERP, AUTH_SECRET_PORTAL, AUTH_SECRET_TECNICO (Auth.js)

```bash
backup_env; setkv AUTH_SECRET_ERP "$(gen)"; $V up -d --no-deps erp      # same for portal, tecnico
```

Effect: every session cookie of that app becomes invalid — **users must sign in again** (technicians: offline queue is
kept and replays after sign-in). Do it outside business hours and tell staff. Verify: sign in works.

### S9 WhatsApp Cloud API: WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_APP_SECRET, WHATSAPP_VERIFY_TOKEN

- Token: use a **System User** permanent token (Meta Business Settings → System users → Generate token, permissions
  `whatsapp_business_messaging`, `whatsapp_business_management`); rotate yearly or on leak: generate the new token,
  set `WHATSAPP_TOKEN`, `$V up -d --no-deps notificaciones`, send a test (`adapters.md` WhatsApp checklist), then revoke
  the old token in Meta.
- App secret (signs inbound webhooks): Meta App → Settings → Basic → Reset app secret → set `WHATSAPP_APP_SECRET` →
  recreate notificaciones immediately (webhooks signed with the new secret are rejected until then).
- Verify token: `setkv WHATSAPP_VERIFY_TOKEN "$(gen)"`, recreate notificaciones, then in Meta → WhatsApp →
  Configuration → Webhook → edit → paste the same value → Verify and save.
- Verify: A19/A25 quiet; an inbound message opens a ticket.

### S10 SMTP: SMTP_URL, EMAIL_FROM, KC_SMTP_*, ALERT_SMTP_* (relay on port 587)

Create a new SMTP credential at the relay (Microsoft 365 app password/SMTP AUTH or the transactional provider's key),
then: `SMTP_URL` (`smtp://<user>:<password>@<relay>:587`, URL-encode special characters) → recreate notificaciones;
`KC_SMTP_PASSWORD` → Keycloak reads the realm's SMTP settings from the import only at first start, so also update
Realm settings → Email in the console and "Test connection"; `ALERT_SMTP_*` → write the password into
`secrets/prod/alert_smtp_password` (uid 65534, mode 400) and `$V --profile obs run --rm obs-config` +
`docker kill -s HUP $($V ps -q alertmanager)`. Revoke the old credential at the relay. Verify: a test e-mail from the
ERP flow, Keycloak test connection, a test alert (`observability.md`).

### S11 Microsoft Graph: GRAPH_CLIENT_ID, GRAPH_CLIENT_SECRET, GRAPH_AUTHORITY

Client secrets in Entra ID **expire** (max 24 months): record the expiry date in the go-live checklist J and a calendar
reminder 30 days before. Rotation: Entra admin center → App registrations → the Vijor app → Certificates & secrets →
New client secret → set `GRAPH_CLIENT_SECRET` → `$V up -d --no-deps clientes` → verify (`adapters.md` Graph checklist:
a directory read for one tenant) → delete the old secret. Customer consent is not affected.

### S12 Vijor NetOps integration: NETOPS_API_TOKEN, NETOPS_WEBHOOK_SECRET (+ NETOPS_API_URL, not secret)

Phase 8 (ADR-0016): Tactical RMM's own keys are rotated in Vijor NetOps (its runbooks); the ERP holds only these two.
- API token: NetOps issues a new token for the ERP → `setkv NETOPS_API_TOKEN …` → `$V up -d --no-deps integraciones` →
  `STATUS integraciones`: `apiConfigured: true`; ERP → Integraciones → "Clientes enviados" has no new `error` row
  (admin `POST /api/v1/admin/resync` re-sends every customer if needed) → NetOps revokes the old token.
- Webhook secret: `gen` (≥ 32 characters) → set it in NetOps and `setkv NETOPS_WEBHOOK_SECRET` at the same moment;
  recreate integraciones. Deliveries rejected with 401 during the gap are not stored: NetOps retries them with the same
  `X-NetOps-Delivery` (idempotent), so nothing is lost; check `vijor_integraciones_signature_failures_total` stops
  growing.

### S13 PAC: PAC_API_KEY, PAC_WEBHOOK_SECRET (+ PAC_PROVIDER, PAC_API_URL, PAC_QUERY_URL; issuer data not secret)

Provider portal → new API key (and webhook secret if the PAC signs callbacks) → set → `$V up -d --no-deps facturacion`
→ verify with `STATUS facturacion` (`pacMode`) and one sandbox/production document per the provider's procedure →
revoke the old key. Never rotate on invoicing day.

### S14 Yappy: YAPPY_MERCHANT_ID, YAPPY_SECRET_KEY, YAPPY_WEBHOOK_SECRET · S15 Card: CARD_API_KEY, CARD_WEBHOOK_SECRET · S16 ACH: ACH_*

Merchant portal of each gateway → new key / secret → set the variables of that gateway (all of its group together:
facturacion refuses a gateway with only some variables) → `$V up -d --no-deps facturacion` → verify `STATUS facturacion`
`gateways` lists it → one small real payment or the gateway's test transaction → revoke the old key. Webhook secrets:
change at the gateway and in the env file in the same minute; failed callbacks are retried by most gateways — check
A20 afterwards.

### S17 TURNSTILE_SECRET (+ public site key)

Cloudflare dashboard → Turnstile → the widget → Rotate secret key (Cloudflare keeps the old one valid for a grace
period) → `TURNSTILE_SECRET` → `$V up -d --no-deps ventas` → submit a site form → done. The **site key** is public and
baked into the web image: changing the widget means rebuilding `vijor/web:<tag>-prod` (`deploy.md` Step 5).

### S18 Azure Blob: AZURE_BLOB_SAS_URL or AZURE_BLOB_CONNECTION_STRING

SAS URLs expire (≤ 1 year). **Overlap window**: create the new SAS (container, `racwdl`, new expiry) before the old one
expires; set `AZURE_BLOB_SAS_URL`; `$V up -d --no-deps ops`; `$V run --rm --no-deps ops verify --set latest --no-decrypt`
(lists and reads with the new SAS); the old SAS just expires (or revoke it early with a stored access policy if it was
created from one). Account key (connection string): rotate key2 → switch → rotate key1 (Storage account → Access keys).
Verify: next backup OK.

### S19 Backup age keys (BACKUP_AGE_RECIPIENTS public; identity offline)

Never remove a key that can still decrypt retained sets.

1. Create the new pair offline (`age-keygen -o vijor-backup-<yyyy>.key`); store it like the first.
2. **Add** the new public key: `BACKUP_AGE_RECIPIENTS=<old>,<new>`; `$V up -d --no-deps ops`. New sets are readable by
   both identities.
3. After the next successful backup, test a drill with the **new** identity in `backup_age_identity.txt`.
4. Remove the old recipient from `BACKUP_AGE_RECIPIENTS` when you want; keep the old **identity** until the last set
   encrypted with it has expired from retention — **up to 5 years** because of the yearly tier.

### S20 GRAFANA_ADMIN_PASSWORD

Grafana stores the admin password in its database after the first start: change it in Grafana (profile → change
password) and update the env file to the same value for disaster recovery (`backup_env; nano "$F"`).

### S21 OPS_ALERT_WEBHOOK_SECRET (notificaciones env + Alertmanager secret file — same value)

```bash
backup_env; NEW=$(gen); setkv OPS_ALERT_WEBHOOK_SECRET "$NEW"
printf '%s' "$NEW" | sudo tee infra/compose/secrets/prod/ops_alert_webhook_secret >/dev/null; unset NEW
$V up -d --no-deps notificaciones && $V --profile obs restart alertmanager
```

Verify with a test alert (`observability.md`). Alerts fired between the two restarts get 401 and are retried by
Alertmanager.

### S22 Uptime Kuma admin + kuma_metrics_key

Admin password: Kuma → Settings → Security. Metrics key: add a new API key, write it to
`secrets/prod/kuma_metrics_key` (uid 65534, mode 400), `$V --profile obs restart prometheus`, check target `kuma` UP,
delete the old key in Kuma.

### S23 ACME_EMAIL (not secret)

Change the value and redeploy the edge (`deploy.sh prod <tag> --only edge`). Existing certificates stay valid.

### S24 DNS provider account and CADDY_DNS_API_TOKEN (only with DNS-01)

Provider account: password + MFA held by the owner. API token (scoped to the zone, DNS edit only): create the new token,
set `CADDY_DNS_API_TOKEN`, redeploy the edge, revoke the old token.

### S25 GitHub / GHCR token (when the registry exists)

Fine-grained token with `read:packages` only on the host (`docker login ghcr.io`), `write:packages` only on the build
host or CI; expiry ≤ 1 year; rotate: create, `docker login` again, revoke the old.

### Customer OTP reset (portal two-step verification)

When a customer changed phone or lost the authenticator app (the portal tells them to write by WhatsApp):

1. Verify the person: the request must come from the WhatsApp number on file for that contact in the ERP (Clientes →
   account → contacts); if not, call the number on file. Never reset on an e-mail or a new number alone.
2. Keycloak console from an allow-listed IP → realm `vijor` → Users → search the e-mail → Credentials → delete the
   **OTP** credential (never the password unless asked).
3. Tell the customer: at the next sign-in the portal shows the QR to configure the app again.
4. Record the reset in the account's ticket (who asked, how it was verified).

## Verification

Per section above; plus the quarterly review: every row of `secrets-inventory.md` has a "last rotated" date in the
password manager, no credential is past its expiry (Graph secret, SAS, GitHub token), and `ops secret-scan` on the
repository is 0 findings.

## Rollback/abort

- Before revoking the old credential, a failed verification is undone by restoring the dated env copy
  (`cp -p "$F.<stamp>" "$F"`) and recreating the same components.
- After revoking, the only way forward is a new credential: repeat the section.
- Postgres: if a service cannot log in after `ALTER ROLE`, set the password again to the value now in the env file.

Last reviewed: 2026-11-08 (Phase 7, not yet executed)
