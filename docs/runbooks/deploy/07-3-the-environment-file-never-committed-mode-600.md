### 3. The environment file (never committed, mode 600)

```bash
cp infra/compose/.env.production.example infra/compose/.env.production     # staging: .env.staging.example → .env.staging
chmod 600 infra/compose/.env.production
F=infra/compose/.env.production
# Garage S3 access key has a fixed format (GK + 24 hex); generate it first, without printing it:
sed -i "s|^S3_ACCESS_KEY=CHANGE_ME$|S3_ACCESS_KEY=GK$(openssl rand -hex 12)|" "$F"
# NATS_PASSWORD must start with a letter (nats.prod.conf expands it unquoted; vijor.sh refuses anything else):
sed -i "s|^NATS_PASSWORD=CHANGE_ME$|NATS_PASSWORD=n$(openssl rand -hex 32)|" "$F"
# TURNSTILE_SECRET is NOT generated: it comes from Cloudflare (S17). Edit it by hand (below).
# Every other CHANGE_ME is generated on the host (hex, safe in URLs and the NATS config), never printed:
for k in $(grep -oE '^[A-Z0-9_]+=CHANGE_ME$' "$F" | cut -d= -f1 | grep -v '^TURNSTILE_SECRET$'); do
  sed -i "s|^$k=CHANGE_ME$|$k=$(openssl rand -hex 32)|" "$F"
done
grep -c '=CHANGE_ME$' "$F"     # must print 1 (TURNSTILE_SECRET) until you set it, then 0
nano "$F"                      # fill the owner-supplied values; see the list below
```

Fill by hand (rows of `secrets-inventory.md`): `TURNSTILE_SECRET` (S17), `WHATSAPP_TOKEN`,
`WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET` (S9), `SMTP_URL`, `EMAIL_FROM`, `KC_SMTP_*` (S10), `ACME_EMAIL`
(S23), `ADMIN_ALLOW_CIDRS` (O10), `BACKUP_AGE_RECIPIENTS` (S19, public key), `AZURE_BLOB_SAS_URL` **or**
`AZURE_BLOB_CONNECTION_STRING` (S18, prod), `NOTIF_INTERNAL_WHATSAPP`, `NOTIF_INTERNAL_EMAIL`,
`NOTIF_ACCOUNTANT_EMAIL`, `NOTIF_MARKETING_REPLY_TO` (O7), `ALERT_EMAIL_TO`, `ALERT_EMAIL_FROM`,
`ALERT_SMTP_SMARTHOST`, `ALERT_SMTP_USER` (S10), `RUNBOOK_BASE_URL` (replace `OWNER` by the GitHub owner),
`VIJOR_WHATSAPP_DISPLAY`, `MESA_DEFAULT_TECHNICIAN_EMAIL`. For T2 only `TOPOLOGY=T2` is needed: the overlay
`infra/compose/topology-t2.yml` fixes `CADDY_MODE=behind_host` and publishes `127.0.0.1:8088:8088`; in T2 the env
file's `EDGE_HTTP_PUBLISH`, `EDGE_HTTPS_PUBLISH` and `CADDY_MODE` are ignored. **Never set `SITE_SCHEME`**: the edge
image derives it from `CADDY_MODE` and refuses a mismatching value.

Keep these as the template has them on the first production deploy (go-live H): `BILLING_ENABLED=false`,
`REPORTS_ENABLED=false`, `MARKETING_ENABLED=false`, `MARKETING_WA_TEMPLATES_REQUIRED=true`,
`PORTAL_MFA_ENFORCED=false`, `GRAPH_MODE`/`PAC_MODE`/`PAYMENTS_MODE`/`NETOPS_MODE=simulated` (Phase 8; replaced the
RMM mode), `WHATSAPP_MODE=real`,
`EMAIL_MODE=real` (prod) or `simulated` (staging), `KEYCLOAK_ADMIN_MODE=real` (clientes refuses simulated outside
dev/test).

Operating facts of the env file (they explain most "refused" or "not healthy" first starts):

| Variable / fact | Rule |
|---|---|
| Generated passwords | **hex only** (`openssl rand -hex 32`, as the loop above does), except `NATS_PASSWORD` = `n` + hex (letter first; a leading digit makes nats-server read a number and exit). They are embedded in connection URLs (`postgres://`, `redis://`, S3) and in the rendered NATS config; `/`, `@`, `:`, `#`, quotes or spaces break them. Never paste a password produced by another tool. |
| `PG_ADMIN_PASSWORD`, `PG_PASS_*` | Postgres creates the roles with these passwords **only on an empty data directory** (first start). Changing them in the env file later changes nothing in Postgres: follow `credential-rotation.md` S1/S2 (ALTER ROLE first, then the env file). |
| `TURNSTILE_SECRET` | ships as `CHANGE_ME` and is **not** generated: replace it with the Cloudflare secret (S17) or ventas refuses to boot. |
| `KEYCLOAK_ADMIN_MODE` | `real` in **every** environment outside dev (staging and prod); clientes refuses `simulated` outside dev/test. |
| `TAG_WEB` | `<tag>-<env>` (`<tag>-staging`, `<tag>-prod`): the web image is per environment. `deploy.sh` sets it for `--only web`; when you edit the env file by hand keep it in step with `TAG`. |
| `OTEL_ENDPOINT` | `http://otel-collector:4317` in prod (the kit exports **gRPC**; 4318/HTTP is wrong). Empty in staging without the obs profile (tracing off). |
| `ALERT_SMTP_USER` | **mandatory in prod** (`production.yml` has `${ALERT_SMTP_USER:?}`; `render-obs` needs every alert variable): `config -q` fails while it is empty. Its password goes in the secret file `alert_smtp_password`, never in the env file. |
| `/etc/vijor-host` | one line naming the environment of the host (`staging` or `prod`, Step 1); `vijor.sh` refuses everything but `config` otherwise. |

