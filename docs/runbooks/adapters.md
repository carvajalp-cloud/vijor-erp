# Runbook — switching each simulated adapter to real

Contract: Phase 7 CONTRACT §18 (`adapters.md`), §0.3, §19 B/G/H; lock tables in `apps/erp/src/lib/flags.ts`. Every
external integration is behind an interface with a `simulated` adapter by default (dev simulators only with
`ENV_NAME` dev|test). Nothing here was executed in Phase 7: no real credential exists yet. Phase 8 (ADR-0016) replaced
the Tactical RMM adapter (S12) by the Vijor NetOps integration (`services/integraciones`).

Shortcuts (host, checkout `/opt/vijor-erp`): `V="bash infra/compose/vijor.sh staging"` (always **staging first**),
then `prod`; `STATUS() { $V exec -T "$1" wget -qO- http://127.0.0.1:3000/api/v1/status; echo; }`.

## When to use

When the owner has the account, contract and credentials of one provider and wants that adapter real in staging, then
in production — and before switching any content flag that depends on it.

## Who

The owner (provider accounts, contracts, approvals) with the person who operates the host. The lawyer/accountant items
of the go-live checklist C/D that an adapter depends on are resolved first.

## Prerequisites

- Staging deployed and healthy (`deploy.md`).
- The credential rows of `secrets-inventory.md` for that adapter obtained and stored in the password manager.
- A test customer account in staging (prefix `TEST `) with the owner's own phone and e-mail.

## Steps

### Boot-refusal table (critique B4)

Services refuse to **start** with these combinations (mirrored by `ops env-check --env prod` / compose rule R17):

| Service | Refused when | Consequence |
|---|---|---|
| notificaciones | `WHATSAPP_MODE=simulated` or `EMAIL_MODE=simulated` with `ENV_NAME` other than dev/test/staging | production needs **real WhatsApp and SMTP from the first deploy** (S9, S10) |
| integraciones (Phase 8) | `NETOPS_MODE=real` without `NETOPS_API_URL`/`NETOPS_API_TOKEN`; a `NETOPS_WEBHOOK_SECRET` shorter than 32 characters, or the `change-me…` default with `NETOPS_MODE=real` or `ENV_NAME` staging/prod | integraciones runs in **every** environment from its first deploy; `NETOPS_MODE=simulated` in prod boots with a warning (`netops_simulated`): nothing is sent to NetOps and every NetOps lock stays closed |
| facturacion | `ENV_NAME=prod` + `BILLING_ENABLED=true` + `PAYMENTS_MODE` or `PAC_MODE` simulated; `PAYMENTS_MODE=real` with a gateway half-configured or none; `PAC_MODE=real` without `PAC_PROVIDER`/`PAC_API_URL`/`PAC_API_KEY`/`PAC_WEBHOOK_SECRET` | prod boots with billing off in any mode |
| ventas | empty `TURNSTILE_SECRET` outside dev/test | S17 needed from the first deploy |
| clientes | `KEYCLOAK_ADMIN_MODE=simulated` outside dev/test; `GRAPH_MODE=real` without `GRAPH_CLIENT_ID`/`GRAPH_CLIENT_SECRET` | the templates set `KEYCLOAK_ADMIN_MODE=real` in staging and prod; `GRAPH_MODE=simulated` outside dev/test is **not** refused: clientes boots with Microsoft 365 unavailable (`/status.graphMode "no_disponible"`, writes 503) |
| every service (kit) | `AUTH_DISABLED=true` outside dev/test; missing `KEYCLOAK_ISSUER`/`KEYCLOAK_JWKS_URL`; `NATS_USER` without `NATS_PASSWORD` | — |

Going back to `simulated` is possible for every adapter **except WhatsApp and e-mail in production** (refused at boot).

### Generic procedure (every adapter)

1. Staging: set the variables in `infra/compose/.env.staging` (`credential-rotation.md` shortcuts: `backup_env`, edit),
   `*_MODE=real`.
2. `bash infra/compose/vijor.sh staging config -q`; `$V up -d --no-deps <service>`; `STATUS <service>` shows the mode.
3. Run the adapter's verification checklist below; record date, result and evidence (screenshots, ids) in the go-live
   checklist.
4. Production: same variables in `.env.production`, `bash infra/deploy/deploy.sh prod <current tag> --only <service> --yes`
   (or `vijor.sh prod up -d --no-deps <service>` for an env-only change), same checklist on production with the
   owner's own data, then switch the flags it unlocks (one by one, ERP → Catálogo; the ERP shows the remaining lock
   text if a prerequisite is still missing).

### WhatsApp Cloud API (notificaciones) — S9

- Prerequisites: Meta Business account verified; WhatsApp Business Account with the production number (not used in the
  WhatsApp app); System User token; app secret; **approved templates** for every business-initiated message (customer
  notices, invoices, reports `vijor_reporte_mensual`, follow-ups, campaigns, the operations alerts `alerta_operacion`
  and `alerta_operacion_resuelta`); display name approved.
- Env: `WHATSAPP_MODE=real`, `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`,
  `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_API_VERSION` (v21.0 or newer), `NOTIF_INTERNAL_WHATSAPP`.
- notificaciones sends the Meta template outside the 24-hour window (never free text; a code without a template is
  refused with `fuera_de_ventana_sin_plantilla`): register every name of the list in
  `services/notificaciones/README.md` ("Real WhatsApp"), language `es`, `vijor_firma_otp` as AUTHENTICATION with the
  copy-code button, with the exact `{{x}}` count of each registered body.
- Verification:
  1. Meta → WhatsApp → Configuration → Webhook: callback `https://api.<apex>/notificaciones/v1/webhooks/whatsapp`,
     verify token = `WHATSAPP_VERIFY_TOKEN` → **Verify and save** succeeds (the GET handshake); subscribe `messages`.
  2. A signed delivery is accepted: send a message from the owner's phone → notificaciones log shows the webhook
     accepted (no `signature` error) → **a mesa ticket opens** for the test account (inbound message opens a ticket).
  3. A template message reaches the owner's phone (e.g. the ticket acknowledgement, or a test alert in prod).
  4. Status callbacks (`sent`, `delivered`, `read`) update the message row (ERP → message history).
  5. `STATUS notificaciones` → `whatsappMode: "real"`; A19/A25 quiet for 24 h.
- Unlocks (with e-mail real): `soporte_whatsapp_ilimitado` (+ approved templates), `respuesta_remota_2h`,
  `en_sitio_siguiente_dia`, `visitas_incluidas`, `un_solo_responsable`, `aviso_incidentes_seguridad`,
  `visita_adicional_cotizada`, and part of `reporte_mensual`, `internet_lo_resolvemos`.
- Back to simulated: staging only.

### E-mail (SMTP relay, notificaciones + Keycloak + Alertmanager) — S10

- Prerequisites: a relay on **port 587** with STARTTLS (Microsoft 365 SMTP AUTH or a transactional provider). Azure
  (and most clouds) block outbound port 25. SPF, DKIM and DMARC for the sending domain `vijornetworks.com` published
  (otherwise the mail lands in spam).
- Env: `EMAIL_MODE=real`, `SMTP_URL=smtp://<user>:<password>@<relay>:587`, `EMAIL_FROM`, `KC_SMTP_HOST`, `KC_SMTP_PORT=587`,
  `KC_SMTP_FROM`, `KC_SMTP_USER`, `KC_SMTP_PASSWORD`, `ALERT_EMAIL_FROM`, `ALERT_SMTP_SMARTHOST=<relay>:587`,
  `ALERT_SMTP_USER` + `secrets/<env>/alert_smtp_password`, `NOTIF_INTERNAL_EMAIL`, `NOTIF_ACCOUNTANT_EMAIL`,
  `NOTIF_MARKETING_REPLY_TO`.
- Verification: an e-mail notice to the test account arrives (not in spam; headers show SPF/DKIM pass); Keycloak →
  Realm settings → Email → Test connection; "forgot password" e-mail from `https://id.<apex>`; a test alert e-mail
  (`observability.md`); marketing e-mails carry List-Unsubscribe and Reply-To.
- Unlocks: with WhatsApp, the flags listed above. Back to simulated: staging only.

### Microsoft Graph (clientes) — S11

- Prerequisites: an app registration in Vijor's Entra tenant (multi-tenant, application permissions for the calls the
  adapter makes — read the directory and its roles, create/update/block users, assign licences; take the exact list
  from `services/clientes/src/infrastructure/graph/` when registering, least privilege), a client secret (expiry tracked), and **admin consent
  in each customer tenant** (the customer's global admin signs the consent link; the Microsoft 365 mandate reviewed by
  the lawyer, go-live C). Tenant id stored per account in the ERP.
- Env: `GRAPH_MODE=real`, `GRAPH_CLIENT_ID`, `GRAPH_CLIENT_SECRET`, `GRAPH_AUTHORITY`, `GRAPH_API_URL`.
- Verification (staging, a test tenant of Vijor): `STATUS clientes` → `graphMode: "real"`; ERP → account → Microsoft
  365: the user list of the test tenant appears; create a test user, block it (licence freed, data kept), confirm in the
  Microsoft 365 admin center; each change shows in the account's audit and as a mesa ticket.
- Unlocks: `m365_administrado` (`graphLock`: Graph real **and**, outside dev, `PORTAL_MFA_ENFORCED=true`).
  `mfa_cuentas` stays **NO_CONTROL** ("Sin control implementado: no se puede publicar todavía"): it needs the Microsoft
  365 MFA report per customer account, not built; its prerequisites (portal MFA + Graph real, `mfaLock`) are in place.

### Vijor NetOps (integraciones) — S12

Phase 8 (ADR-0016): Tactical RMM, the link probes, carrier claims and the customer's technical notices live in **Vijor
NetOps** (its own product, its own WhatsApp number). The ERP talks to it only through `services/integraciones`
(port 3014). The former Tactical RMM procedure of this section moved to NetOps's own runbooks.

- Prerequisites: Vijor NetOps deployed and reachable from the ERP host over HTTPS; its integration API
  (`PUT /api/v1/integrations/customers/{accountId}`, `GET /api/v1/integrations/controls`) and its webhook sender built
  per the ERP addendum (contract §3.5: signed string `"<t>.<raw body>"`, headers `X-NetOps-Event`,
  `X-NetOps-Delivery`, `X-NetOps-Signature: t=…,v1=…`, the body envelope, the kind vocabulary, the control keys, the
  device-count billing rule, the carrier hand-over CSV); a NetOps API token for the ERP; a shared webhook secret
  (≥ 32 characters, generated, never the `change-me…` default). The carrier/agent CSVs of the retirement
  (`retire-monitoreo.sh`) loaded into NetOps.
- Env (integraciones): `NETOPS_MODE=real`, `NETOPS_API_URL`, `NETOPS_API_TOKEN` (secret), `NETOPS_WEBHOOK_SECRET`
  (secret); tuning `NETOPS_WEBHOOK_TOLERANCE_SEC` (300), `NETOPS_PUSH_INTERVAL_SEC` (30), `NETOPS_CONTROLS_POLL_MIN`
  (15), `NETOPS_CONTROLS_STALE_HOURS` (24), `NETOPS_DELIVERY_RETRY_HOURS` (24), `NETOPS_HTTP_TIMEOUT_MS` (10000),
  `NETOPS_RECOMPUTE_INTERVAL_MIN` (60).
- NetOps side: webhook URL `https://api.<apex>/integraciones/v1/webhooks/netops` (POST only; the edge rewrites it to
  `/api/v1/webhooks/netops`), the same secret.
- Verification (staging first, one test customer):
  1. `STATUS integraciones` → `mode: "real"`, `apiConfigured: true`, `webhookSecretStrong: true`, `devTools: false`;
     `/dev/netops/*` answers 403.
  2. ERP → Integraciones → "Clientes enviados": the test account `enviado` (NetOps shows the customer, its sites with
     Conecta and the notice contacts); ERP → account → change the WhatsApp → a new PUT within a minute.
  3. NetOps sends `monitoring.status` (or the poll runs): ERP → Integraciones → "Controles que reporta NetOps" lists the
     keys with `real: true`, not stale.
  4. NetOps opens a test incident (`ticket.requested`) → a mesa ticket channel `monitor` "Origen: Vijor NetOps" appears;
     a note and the resolution from NetOps land on it; the same delivery re-sent answers `duplicado`.
  5. A wrongly signed request (e.g. `curl` with a bad `X-NetOps-Signature`) answers 401 and is not stored; the metric
     `vijor_integraciones_signature_failures_total` grows.
  6. `usage.monthly` for the test customer → ERP account "Usuarios contados (NetOps)" shows `devicesCounted`;
     `access.recorded` → the portal's bitácora shows the remote session; `report.published` → the next monthly report
     links it.
- Unlocks (each needs its control key reported active **and real**, fresh within 24 h; the ERP shows the missing key):
  `monitoreo_antivirus` (`endpoint.antivirus`), `respaldo_nube` (`backup.cloud`), `respaldo_probado_mensual`
  (`backup.cloud` + `backup.restore_test`), `internet_lo_resolvemos` (`link.monitoring` + `link.carrier_claims` +
  `customer.notices`, and no Conecta site unmonitored), `confidencialidad_bitacora` (`audit.remote_access`),
  `usuario_adicional_automatico` (`usage.monthly_count` + facturacion `BILLING_COUNTED_USERS=true`), and the technical
  part of `reporte_mensual` (`report.technical_monthly`).
- **Conecta clause (ADR-0016)**: until `link.monitoring`, `link.carrier_claims` and `customer.notices` are real, no
  component delivers the outage notice and carrier claim of the signed Conecta contract; advise against selling new
  Conecta contracts on that clause before then.
- Back to simulated: possible in every environment (locks close again; nothing is sent).

### PAC (facturacion, electronic invoicing) — S13

- Prerequisites: PAC provider chosen (mandatory: Res. 201-6299 of 2025 — the DGI free invoicer is not usable above
  B/.36,000 a year or 100 documents a month), contract signed, sandbox and production credentials, issuer data
  (`ISSUER_RUC`, `ISSUER_DV`, `ISSUER_NAME`, `ISSUER_ADDRESS`, branch `PAC_BRANCH`, point of sale `PAC_POINT_OF_SALE`)
  confirmed by the accountant (go-live D). Vijor never invoices the carrier's service (Conecta = link management fee).
- Env: `PAC_MODE=real`, `PAC_PROVIDER`, `PAC_API_URL`, `PAC_API_KEY`, `PAC_WEBHOOK_SECRET`, `PAC_QUERY_URL`.
- Verification (provider sandbox in staging first): one test document **authorized** in the provider's sandbox; CUFE
  stored on the invoice; the PDF stored in Garage `facturas` and **not** marked "DOCUMENTO DE PRUEBA SIN VALIDEZ
  FISCAL"; the CUFE resolves on `PAC_QUERY_URL`; a PAC callback (if the provider posts one) reaches
  `https://api.<apex>/facturacion/v1/webhooks/pac` and is processed (A20 quiet); a credit note authorized too. Then in
  production: the owner reviews the first catch-up invoices **before** setting `BILLING_ENABLED=true` (Phase 4 item 11).
- Unlocks (`billingLock`, with `BILLING_ENABLED=true`): `combo_10`, `precio_congelado_12m` and `salida_por_sla` (these
  two also need the lawyer's approval of the clauses); with payments real also `garantia_primer_mes` and
  `cobro_automatico`.

### Payment gateways (facturacion) — Yappy S14, card S15, ACH S16

- Prerequisites per gateway: merchant contract, sandbox credentials, webhook secret; fees confirmed (Yappy Comercial
  1 % + ITBMS, min $0.02, cap $10.70; PagueloFacil-type card acquirers 3.5 % + $0.50 and 50 % ITBMS withholding —
  values in the env template, accountant confirms). **Yappy is a pay-now option only, never "cobro automático".**
- Env: `PAYMENTS_MODE=real` and **all** variables of each gateway used (facturacion refuses a half-configured one):
  Yappy `YAPPY_API_URL`, `YAPPY_MERCHANT_ID`, `YAPPY_SECRET_KEY`, `YAPPY_WEBHOOK_SECRET`; card `CARD_PROVIDER`,
  `CARD_API_URL`, `CARD_API_KEY`, `CARD_WEBHOOK_SECRET`; ACH `ACH_PROVIDER`, `ACH_API_URL`, `ACH_API_KEY`,
  `ACH_WEBHOOK_SECRET`.
- Webhooks: `https://api.<apex>/facturacion/v1/webhooks/pagos/<gateway>` with `<gateway>` ∈ `tarjeta`, `ach`, `yappy`
  (GET + POST; bodies ≤ 1 MB).
- **CSP per gateway (critique m8)**: today the pay page (`billing-pay.tsx`) only **redirects** to the gateway, which the
  current CSP allows (`form-action`/navigation). If a gateway is integrated in-page, add its origins to the edge
  snippets (`infra/caddy/prod/snippets/security.caddy`, `csp_web` / `csp_app`) **and** rebuild the edge image:
  Yappy's "Botón de Pago" web component loads a script from Yappy's CDN → its origin in `script-src` and
  `connect-src`; card hosted fields / 3-D Secure iframes → the processor's origins in `frame-src`, `script-src`,
  `connect-src`. Prove it in staging with the browser console (no `securitypolicyviolation`) before production.
- **ACH in Panamá is often file-based (critique m8)**: if the bank offers no API/callback, reconciliation is by the
  bank's file (staff record payments in the ERP from the statement) and the route `/webhooks/pagos/ach` stays unused;
  `cobro_automatico` needs card **and** ACH real, so with file-based ACH it stays locked (`LOCK_COBRO`) — the owner
  decides whether to change that rule (a code change).
- Verification (sandbox in staging): a payment link for a test invoice → pay with the gateway's test card/account →
  the webhook is accepted (signature OK) → payment recorded, invoice balance updated, contabilidad entry posted; a
  failed payment shows its reason; a refund (where supported) posts a credit. `STATUS facturacion` → `paymentsMode:
  "real"`, `gateways` lists the configured ones.
- Unlocks: `garantia_primer_mes` (payments + PAC real), `cobro_automatico` (card **and** ACH real + PAC).

### Keycloak admin (clientes → portal users) — S7

Already `real` in staging and production (clientes refuses `simulated` outside dev/test). Verification: sign a test
contract in staging → clientes creates the portal user → the contact receives the access e-mail → sign-in works
(`clientes-service` secret, `credential-rotation.md` S7).

### Turnstile (ventas + web) — S17

- Prerequisites: Cloudflare account, a Turnstile widget per environment with the hostnames (`staging.vijornetworks.com`,
  `vijornetworks.com`).
- Env/build: `TURNSTILE_SECRET` (ventas) and the public site key as web build arg `NEXT_PUBLIC_TURNSTILE_SITE_KEY`
  (rebuild web per environment, `deploy.md` Step 5; test keys starting with `1x`/`2x`/`3x` are refused for
  `-prod`/`-staging` builds).
- Verification: the site form shows the widget (no CSP violation), a submission creates a lead; a scripted POST without
  a token is refused.

### Azure Blob (ops backups) — S18

- Prerequisites: storage account + private container + SAS per `backup-restore.md` §Azure checklist; age key (S19).
- Env: `BACKUP_TARGET=azure`, `AZURE_BLOB_SAS_URL` (or `AZURE_BLOB_CONNECTION_STRING`), `AZURE_BLOB_CONTAINER`
  (ignored with a SAS URL).
- Verification: `$V run --rm --no-deps ops backup` exit 0 → the set is visible in the Azure portal → `ops verify --set
  latest` → `ops drill --set latest` OK; Grafana shows `vijor_backup_target_info{target="azure"}`.
- Back to local: possible (`BACKUP_TARGET=local`), but production keeps off-host copies — only during an Azure outage.

## Verification

- `STATUS <service>` shows `real` for the switched adapter; its checklist above passed in staging and in production,
  with evidence recorded in the go-live checklist.
- The ERP flag screen no longer shows the lock text for the flags that adapter unlocks (and still shows it for flags
  whose other prerequisites are missing). Flags are switched by the owner, one by one, per `go-live-checklist.md` G.

## Rollback/abort

- Staging: set `*_MODE=simulated` again and recreate the service.
- Production: WhatsApp and e-mail cannot go back to simulated (boot refusal) — rotate or fix the credential instead.
  For the others, switch the dependent **flags OFF first** (always allowed), then the mode back to `simulated`
  (facturacion: only with `BILLING_ENABLED=false`; integraciones: keeps running simulated, every NetOps lock closes).

Last reviewed: 2026-11-08 (Phase 7, not yet executed)
