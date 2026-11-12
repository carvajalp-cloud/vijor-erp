# Secret inventory — every credential the owner must supply or generate

Contract: Phase 7 CONTRACT §11.4, D29, D30. **No real value appears anywhere in the repository, the scratchpad,
OneDrive or a chat.** Values live only in `infra/compose/.env.<env>` (mode 600, gitignored) and
`infra/compose/secrets/<env>/*` files (mode 400, gitignored) on the host of that environment, and in the owner's
password manager. Templates (`infra/compose/.env.*.example`) hold names only: empty = the owner supplies it,
`CHANGE_ME` = generated on the host (`deploy.md` Step 3). Status today (2026-11-08): **no credential provided**.

## When to use

- Preparing staging and production: collect each row, store it in the password manager, then set it on the host.
- Rotating (`credential-rotation.md` has one section per row), auditing (quarterly review), or after an incident.

## Who

The owner supplies or approves every row; "Who supplies" says where it comes from. Generated rows are created on the
host by the person deploying (never typed into a chat).

## Prerequisites

A password manager with one entry per row and environment (`vijor-prod/S9 WHATSAPP_TOKEN`, …), each with the date set
and the expiry date when there is one.

## Steps

1. For each row: obtain (column "How to obtain") → store in the password manager → set it on the host (env file or
   secret file) → verify (column "Verify").
2. **Hard prerequisites of the first production deploy: S9, S10, S17** (notificaciones refuses simulated WhatsApp/e-mail
   with `ENV_NAME=prod`; ventas refuses to boot without the Turnstile secret). The rest can follow per adapter
   (`adapters.md`).
3. Record the status of each row in `go-live-checklist.md` section B.

### Inventory

Environments: **S** = staging, **P** = production. Rotation = the routine period; every row is also rotated on leak or
when a person with access leaves.

| Id | Credential | Env variable(s) / secret file | Consumer (container) | Env | Who supplies | How to obtain | Rotation | Verify after setting | Runbook |
|---|---|---|---|---|---|---|---|---|---|
| S1 | Postgres admin password | `PG_ADMIN_PASSWORD` (user `PG_ADMIN_USER`, `vijor_admin`) | postgres (init), ops (backups, drills, restores) | S, P | generated on the host | `openssl rand -hex 32` (template `CHANGE_ME`) | yearly | `ops backup --only globals` exit 0 | credential-rotation.md S1 |
| S2 | Postgres role passwords, one per module + Keycloak | `PG_PASS_CATALOGO`, `PG_PASS_VENTAS`, `PG_PASS_CLIENTES`, `PG_PASS_MESA`, `PG_PASS_INTEGRACIONES` (Phase 8; replaced the retired monitoring role's variable), `PG_PASS_NOTIFICACIONES`, `PG_PASS_FACTURACION`, `PG_PASS_CONTABILIDAD`, `PG_PASS_MERCADEO`, `PG_PASS_REPORTES`, `PG_PASS_KEYCLOAK` | postgres (init, empty data dir only), each service, keycloak | S, P | generated on the host | `openssl rand -hex 32` each; never the `<m>_dev_password` fallback (compose rule R16) | yearly | service `healthy`, alert A2 quiet | S2 |
| S3 | Redis password | `REDIS_PASSWORD` | redis, services with jobs | S, P | generated | `openssl rand -hex 32` | yearly | `/status.jobsEnabled` true, no Redis errors | S3 |
| S4 | NATS user/password (one shared user, D29) | `NATS_USER` (`vijor`), `NATS_PASSWORD` | nats, nats-init, every service, nats-exporter | S, P | generated | `n$(openssl rand -hex 32)` (letter first, alphanumeric: `nats.prod.conf` expands it unquoted and a leading digit parses as a number; `vijor.sh` refuses anything else except for `config`) | yearly | `vijor_nats_up` 1 on every service; A5 quiet | S4 |
| S5 | Garage secrets and S3 key pair | `GARAGE_RPC_SECRET`, `GARAGE_ADMIN_TOKEN`, `S3_ACCESS_KEY` (`GK` + 24 hex), `S3_SECRET_KEY` (64 hex) | garage, garage-init, ventas, mesa, facturacion, reportes, ops | S, P | generated | `openssl rand -hex 32`; access key `GK$(openssl rand -hex 12)` | yearly (key pair) | reportes `/status.storageOk` true; PDF download in the ERP | S5 |
| S6 | Keycloak bootstrap admin | `KEYCLOAK_ADMIN`, `KEYCLOAK_ADMIN_PASSWORD` | keycloak (first start only) | S, P | generated | `openssl rand -hex 32`; replaced by personal master-realm admins with OTP, bootstrap user deleted | after first install (then unused) | personal admin signs in with OTP | S6; deploy.md Step 8 |
| S7 | Keycloak confidential client secrets | `CLIENTES_SERVICE_SECRET`, `VIJOR_OPS_SECRET` | keycloak (realm import placeholders), clientes, ops (`ops admin`, realm export) | S, P | generated (or regenerated in the console) | `openssl rand -hex 32` before the first start, or Clients → Credentials → Regenerate | yearly | `provision.sh --verify`; `ops admin catalogo POST /api/v1/admin/republish` 2xx; portal user creation | S7 |
| S8 | Auth.js session secrets | `AUTH_SECRET_ERP`, `AUTH_SECRET_PORTAL`, `AUTH_SECRET_TECNICO` | erp, portal, tecnico | S, P | generated | `openssl rand -hex 32` | yearly (signs everyone out) | sign-in works on each app | S8 |
| S9 | WhatsApp Cloud API (+ Meta-approved templates) | `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` (generated), `WHATSAPP_API_VERSION` | notificaciones | P (**first deploy**), S when tested | owner (Meta Business account) | Meta Business Settings → System user token (`whatsapp_business_messaging`, `whatsapp_business_management`); App → Settings → Basic → App secret; WhatsApp → API setup → phone number id; templates in WhatsApp Manager | token yearly; app secret on leak | adapters.md WhatsApp checklist (verify handshake, signed inbound, template to owner's phone, ticket opened) | S9; adapters.md |
| S10 | SMTP relay on port **587** (Azure blocks 25) | `SMTP_URL`, `EMAIL_FROM`; `KC_SMTP_HOST`, `KC_SMTP_PORT`, `KC_SMTP_FROM`, `KC_SMTP_USER`, `KC_SMTP_PASSWORD`; `ALERT_EMAIL_FROM`, `ALERT_EMAIL_TO`, `ALERT_SMTP_SMARTHOST`, `ALERT_SMTP_USER` + secret file `alert_smtp_password` | notificaciones, keycloak, alertmanager | P (**first deploy**), S | owner (Microsoft 365 SMTP AUTH or a transactional provider) | relay account / API key; SPF, DKIM, DMARC on `vijornetworks.com` | yearly | test e-mail not in spam; Keycloak "Test connection"; test alert e-mail | S10; adapters.md |
| S11 | Microsoft Graph app (+ admin consent per customer tenant) | `GRAPH_CLIENT_ID`, `GRAPH_CLIENT_SECRET`, `GRAPH_AUTHORITY`, `GRAPH_API_URL` | clientes | S then P | owner (Entra ID of Vijor) | Entra admin center → App registrations → new multi-tenant app → API permissions (application) → Certificates & secrets | before expiry (≤ 24 months; track the date) | ERP account → Microsoft 365 lists the test tenant's users | S11; adapters.md |
| S12 | Vijor NetOps integration (Phase 8; replaced Tactical RMM, which now lives in NetOps) | `NETOPS_API_TOKEN` (issued by NetOps for the ERP), `NETOPS_WEBHOOK_SECRET` (generated, ≥ 32 characters; the same value configured as NetOps's webhook signing secret); config `NETOPS_API_URL` | integraciones | S then P | owner (Vijor NetOps) | NetOps → integration settings (API token, webhook secret) | yearly | `/status` `mode: "real"`, `apiConfigured: true`, `webhookSecretStrong: true`; `/controls` fresh | S12 of adapters.md; services/integraciones/README.md |
| S13 | PAC (electronic invoicing) | `PAC_PROVIDER`, `PAC_API_URL`, `PAC_API_KEY`, `PAC_WEBHOOK_SECRET`, `PAC_QUERY_URL`; issuer data `ISSUER_RUC`, `ISSUER_DV`, `ISSUER_NAME`, `ISSUER_ADDRESS`, `PAC_BRANCH`, `PAC_POINT_OF_SALE` (not secret) | facturacion | S (sandbox) then P | owner + accountant | contract with the chosen PAC; sandbox and production keys from its portal | per provider; yearly | one document authorized, CUFE stored, PDF without "DOCUMENTO DE PRUEBA" | S13; adapters.md |
| S14 | Yappy (pay-now only, never automatic charge) | `YAPPY_API_URL`, `YAPPY_MERCHANT_ID`, `YAPPY_SECRET_KEY`, `YAPPY_WEBHOOK_SECRET` | facturacion | S then P | owner (Banco General merchant) | Yappy Comercial / Botón de Pago merchant portal | yearly | test payment recorded; `/status.gateways` lists `yappy` | S14; adapters.md |
| S15 | Card processor | `CARD_PROVIDER`, `CARD_API_URL`, `CARD_API_KEY`, `CARD_WEBHOOK_SECRET` | facturacion | S then P | owner (acquirer contract) | processor's merchant portal (sandbox + production) | yearly | test charge and refund; `/status.gateways` lists `tarjeta` | S15; adapters.md |
| S16 | ACH | `ACH_PROVIDER`, `ACH_API_URL`, `ACH_API_KEY`, `ACH_WEBHOOK_SECRET` | facturacion | S then P | owner (bank) | bank's API onboarding; if the bank is file-based only, no keys (reconciliation by file) | yearly | test debit; `/status.gateways` lists `ach` | S16; adapters.md |
| S17 | Cloudflare Turnstile | `TURNSTILE_SECRET` (+ public site key as web build arg `NEXT_PUBLIC_TURNSTILE_SITE_KEY`) | ventas (secret), web image (site key) | S, P (**first deploy**) | owner (Cloudflare account) | Cloudflare → Turnstile → widget per environment with its hostnames | yearly (grace period on rotate) | a site form creates a lead; no CSP violation | S17; deploy.md Step 5 |
| S18 | Azure Blob access | `AZURE_BLOB_SAS_URL` (container SAS, `racwdl`, ≤ 1 year) **or** `AZURE_BLOB_CONNECTION_STRING`; `AZURE_BLOB_CONTAINER` | ops | P | owner (Azure subscription) | storage account → container → Shared access tokens | before expiry (≤ 1 year; overlap window) | `ops backup` then `ops verify --set latest` | S18; backup-restore.md |
| S19 | Backup age key pair | `BACKUP_AGE_RECIPIENTS` (public, not secret); identity file `secrets/<env>/backup_age_identity.txt` (private) | ops (encrypt: recipients; drill/restore: identity) | S, P | owner (created offline) | `age-keygen -o vijor-backup.key` on the owner's computer; private key in the password manager + printed copy in the safe | every 2–3 years (old identity kept while its sets are retained, up to 5 years) | `ops verify --set latest` (with identity) and a drill | S19; backup-restore.md |
| S20 | Grafana admin | `GRAFANA_ADMIN`, `GRAFANA_ADMIN_PASSWORD` | grafana | P | generated | `openssl rand -hex 32`; changed in Grafana after first login if typed elsewhere | yearly | sign in to Grafana (allow-listed IP) | S20; observability.md |
| S21 | Alertmanager → notificaciones webhook secret (same value twice) | `OPS_ALERT_WEBHOOK_SECRET` (notificaciones env) + secret file `ops_alert_webhook_secret` (alertmanager) | notificaciones, alertmanager | S, P | generated | `openssl rand -hex 32` (≥ 32 characters, else 503) | yearly | test alert arrives (observability.md §6) | S21 |
| S22 | Uptime Kuma admin + metrics API key | Kuma admin user (Kuma database); secret file `kuma_metrics_key` | uptime-kuma, prometheus | P | owner (created in Kuma) | Kuma first start → admin user; Settings → API Keys | yearly | Prometheus target `kuma` UP | S22; observability.md |
| S23 | ACME account e-mail (not secret) | `ACME_EMAIL` | edge | S, P | owner | an operations mailbox that is read | when the mailbox changes | certificate expiry notices arrive | S23 |
| S24 | DNS provider account; API token only with DNS-01 (O14) | outside the system; `CADDY_DNS_API_TOKEN` (edge env) | edge (DNS-01 only) | P (S optional) | owner | DNS provider account with MFA; zone-scoped token with DNS edit only | token yearly | apex certificate issued before T0 (DNS-01) | S24; cutover.md |
| S25 | GitHub / GHCR token (when the registry exists) | `docker login ghcr.io` on the host (read) and the build host/CI (write); `VIJOR_REGISTRY=ghcr.io/<owner>` | docker on host and build host | S, P | owner (GitHub organisation) | fine-grained token `read:packages` (hosts), `write:packages` (build) | ≤ yearly (token expiry) | `deploy.sh` pulls the release tag | S25 |

Not secrets but required public values (never empty in the templates): `APEX`, `ENV_NAME`, `TOPOLOGY`, `ITBMS_RATE`,
`ITBMS_RATE_SINCE`, `MARKETING_SITE_HOSTS`, `PUBLIC_SITE_URL`; recipients `NOTIF_INTERNAL_WHATSAPP`,
`NOTIF_INTERNAL_EMAIL`, `NOTIF_ACCOUNTANT_EMAIL`, `NOTIF_MARKETING_REPLY_TO`, `ALERT_EMAIL_TO` (decision O7);
`ADMIN_ALLOW_CIDRS` (O10).

### Template rule (checked by `ops env-check`)

`SECRET_VARS` in `tools/ops/src/domain/env-template.ts` lists the variables that are secrets. In
`infra/compose/.env.*.example` each of them must be **empty or `CHANGE_ME`** — any other value is a finding
(`secret_value:<VAR>`):

| Secret variables | Row |
|---|---|
| `PG_ADMIN_PASSWORD` | S1 |
| `PG_PASS_CATALOGO`, `PG_PASS_VENTAS`, `PG_PASS_CLIENTES`, `PG_PASS_MESA`, `PG_PASS_INTEGRACIONES`, `PG_PASS_NOTIFICACIONES`, `PG_PASS_FACTURACION`, `PG_PASS_CONTABILIDAD`, `PG_PASS_MERCADEO`, `PG_PASS_REPORTES`, `PG_PASS_KEYCLOAK` (11) | S2 |
| `REDIS_PASSWORD` | S3 |
| `NATS_PASSWORD` | S4 |
| `GARAGE_RPC_SECRET`, `GARAGE_ADMIN_TOKEN`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` | S5 |
| `KEYCLOAK_ADMIN_PASSWORD`, `KC_BOOTSTRAP_ADMIN_PASSWORD` (the name inside the Keycloak container, set from `KEYCLOAK_ADMIN_PASSWORD`) | S6 |
| `CLIENTES_SERVICE_SECRET`, `KEYCLOAK_CLIENT_SECRET` (the name inside the clientes container, set from `CLIENTES_SERVICE_SECRET`), `VIJOR_OPS_SECRET` | S7 |
| `AUTH_SECRET_ERP`, `AUTH_SECRET_PORTAL`, `AUTH_SECRET_TECNICO` (and `AUTH_SECRET`, the name inside each app) | S8 |
| `WHATSAPP_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` | S9 |
| `SMTP_URL` (carries the relay credentials), `KC_SMTP_PASSWORD`, `ALERT_SMTP_PASSWORD` (in practice the secret file `alert_smtp_password`) | S10 |
| `GRAPH_CLIENT_SECRET` | S11 |
| `NETOPS_API_TOKEN`, `NETOPS_WEBHOOK_SECRET` | S12 |
| `PAC_API_KEY`, `PAC_WEBHOOK_SECRET` | S13 |
| `YAPPY_SECRET_KEY`, `YAPPY_WEBHOOK_SECRET`, `CARD_API_KEY`, `CARD_WEBHOOK_SECRET`, `ACH_API_KEY`, `ACH_WEBHOOK_SECRET` | S14–S16 |
| `TURNSTILE_SECRET` (ships as `CHANGE_ME` but is **not** generated: it comes from Cloudflare) | S17 |
| `AZURE_BLOB_SAS_URL`, `AZURE_BLOB_CONNECTION_STRING` | S18 |
| `GRAFANA_ADMIN_PASSWORD` | S20 |
| `OPS_ALERT_WEBHOOK_SECRET` | S21 |
| `KUMA_METRICS_KEY` (in practice the secret file `kuma_metrics_key`) | S22 |
| `CADDY_DNS_API_TOKEN` | S24 |
| `GHCR_TOKEN` (in practice `docker login ghcr.io`, never an env file) | S25 |

Identifiers that are **not** secret and may be filled in the templates: `NATS_USER`, `KEYCLOAK_ADMIN`,
`WHATSAPP_PHONE_NUMBER_ID`, `GRAPH_CLIENT_ID`, `GRAPH_AUTHORITY`, provider names and URLs (`PAC_PROVIDER`,
`PAC_API_URL`, `CARD_PROVIDER`, `NETOPS_API_URL`, …), `NETOPS_MODE`, `YAPPY_MERCHANT_ID`, `EMAIL_FROM`, `ACME_EMAIL`,
`BACKUP_AGE_RECIPIENTS` (age public keys). Check a template with
`node tools/ops/dist/cli.js env-check infra/compose/stack.yml infra/compose/production.yml --template infra/compose/.env.production.example --env prod`
(`pnpm compose:check` runs it for the three templates).

## Verification

- `grep -c '=CHANGE_ME$' infra/compose/.env.<env>` = 0 and every owner-supplied row filled before its environment
  needs it; `bash infra/compose/vijor.sh <env> config -q` passes.
- `node tools/ops/dist/cli.js secret-scan` on the repository = 0 findings (also covers this file and the templates).
- Every row has an entry in the password manager with date set and expiry.

## Rollback/abort

A wrong value is replaced by the previous one from the dated env copy (`credential-rotation.md` shortcuts) before the
old credential is revoked. A leaked value is rotated immediately, then the leak investigated (`incident.md`
§Security incident).

Last reviewed: 2026-11-08 (Phase 7, not yet executed)
