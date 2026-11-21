# Runbook — deploy (first install of a host, regular releases)

Contract: Phase 7 CONTRACT §2 F1, §7, D1–D10. Scripts: `infra/compose/vijor.sh`, `infra/deploy/deploy.sh`,
`infra/deploy/order.txt`. Nothing in this runbook was executed in Phase 7: the hosting decision (go-live O1) is open
and **no deploy happens without the owner's explicit confirmation**.

Conventions used below:

- `<repo>` = the checkout on the host (suggested `/opt/vijor-erp`); every command runs from there.
- `<env>` = `staging` or `prod`; `<envfile>` = `infra/compose/.env.staging` or `infra/compose/.env.production`.
- `<apex>` = `staging.vijornetworks.com` (staging) or `vijornetworks.com` (prod).
- `<tag>` = the release tag of the images (Phase 7 built `p7`); web is tagged per environment: `<tag>-staging`, `<tag>-prod`.
- Values in `<…>` are placeholders. Never paste a real secret into a chat, a ticket, OneDrive or this repository.

## When to use

- First install of the **staging** host and then of the **production** host (topology T1 or T2, go-live O1).
- Every regular release (one or several components) after that.
- Deploying only one app, or rebuilding web for one environment (its `NEXT_PUBLIC_*` values are baked at build time).

## Who

- Executes: the owner, or a person the owner names, with SSH access to the host (key-based, from an allow-listed IP).
- Approves: the owner, for every production deploy (`deploy.sh prod` asks to type `prod`).
- Never executed by an assistant or a CI job without the owner's confirmation (`.github/workflows/deploy.yml` stays
  inert until the owner creates the repository and the `DEPLOY_ENABLED` variable).

## Prerequisites

1. Go-live checklist (`go-live-checklist.md`) section A decided: O1 topology, host sizes (production 4 vCPU / 16 GB,
   staging 2 vCPU / 8 GB, CONTRACT §7.3), O2 DNS editor, O3 how images reach the host.
2. **Staging deployed and verified before production** — always, for the first install and for every release.
3. **First production deploy — hard prerequisites (B4):** real WhatsApp Cloud API (secrets-inventory S9) and a real
   SMTP relay on port 587 (S10). notificaciones refuses to boot with simulated adapters when `ENV_NAME=prod`, and every
   alert of the monitoring goes through it. Also S17 (Turnstile): ventas refuses to boot without `TURNSTILE_SECRET`
   outside dev/test. Every other credential can follow per adapter (`adapters.md`).
4. DNS records for the new subdomains exist (see `cutover.md` §2) — for staging: `staging`, `erp.staging`,
   `portal.staging`, `tecnico.staging`, `id.staging`, `api.staging` (+ `grafana.staging`, `status.staging` only if
   obs runs there). Production subdomains are created days before the cutover; the apex moves only at the cutover.
5. The images of the release exist on the build host: `pnpm images:build` (builds one image at a time under the build
   lock; never on a host that serves traffic) plus the per-environment web image (Step 5).
6. Free disk ≥ 12 GB on the host's Docker root and ≥ 5 GB on `/` (deploy.sh refuses below 5 GB).

## Steps

### 1. Prepare the host (once per host)

```bash
# OS: Ubuntu 24.04 LTS (or the owner's standard). Clock in UTC with NTP (Panamá time is computed by the code).
sudo timedatectl set-timezone UTC && sudo timedatectl set-ntp true && timedatectl status | grep -E 'synchronized|Time zone'
# Docker Engine + Compose plugin from Docker's apt repository (record the versions in the go-live checklist A):
docker version --format '{{.Server.Version}}'; docker compose version --short     # Engine ≥ 27, Compose ≥ 2.29
# Mark the host: vijor.sh refuses anything but `config` unless this file names the environment.
echo prod | sudo tee /etc/vijor-host      # or: echo staging | sudo tee /etc/vijor-host
# A non-root deploy user in the docker group; SSH by key only:
sudo adduser --disabled-password deploy && sudo usermod -aG docker deploy
sudo sed -i 's/^#\?PasswordAuthentication .*/PasswordAuthentication no/' /etc/ssh/sshd_config && sudo systemctl reload ssh
sudo apt-get install -y fail2ban unattended-upgrades
```

**Firewall (T1, new host):** inbound 80 and 443 from anywhere, 22 only from the allow-listed admin IPs (go-live O10).
Docker publishes only the edge (`80:80`, `443:443`); no other container publishes a port (compose rule R7).

```bash
sudo ufw default deny incoming && sudo ufw default allow outgoing
sudo ufw allow 80/tcp && sudo ufw allow 443/tcp
sudo ufw allow from <admin-cidr> to any port 22 proto tcp
sudo ufw enable && sudo ufw status verbose
```

**Firewall (T2, the existing host behind its Caddy):** the host Caddy stays the only listener on 80/443; the edge
container publishes only `127.0.0.1:8088`. In T2 erp, portal, tecnico, web and clientes reach `https://id.<apex>`
through `host-gateway` (overlay `topology-t2.yml`), so **the Docker bridge must reach the host on 443**:

```bash
# the bridge of the vijor-prod "edge"/"backend" networks lives in 172.16.0.0/12; allow it to the host's 443 only
sudo ufw allow from 172.16.0.0/12 to any port 443 proto tcp
# check from a container after the first `up`:
bash infra/compose/vijor.sh prod exec -T erp wget -qO- --spider https://id.<apex>/realms/vijor/.well-known/openid-configuration && echo OK
```

**IPv6 (T1):** without Docker IPv6, docker-proxy rewrites IPv6 client addresses and every IPv6 visitor shares one
rate-limit key. Either enable IPv6 in `/etc/docker/daemon.json` (`"ipv6": true`, `"fixed-cidr-v6": "<prefix>"`) and
restart Docker before the first `up`, or publish **no AAAA** record for the apex and the subdomains (default, go-live O15).

### 2. Get the code of the release

```bash
sudo install -d -o deploy -g deploy /opt/vijor-erp && cd /opt/vijor-erp
git clone <repository-url> . && git checkout <release-tag>        # when the GitHub repository exists (go-live A)
# without GitHub: copy the git bundle made on the build host
#   build host: git bundle create /tmp/vijor-<tag>.bundle <release-tag>; scp /tmp/vijor-<tag>.bundle deploy@<host>:/tmp/
#   host:       git clone /tmp/vijor-<tag>.bundle /opt/vijor-erp && cd /opt/vijor-erp && git checkout <release-tag>
```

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

### 4. The secret files (compose secrets)

Per `infra/compose/secrets/README.md` (uid of the reading container, mode 400). Ownership: the age identity
`backup_age_identity.txt` is owned by **10001** (ops); `ops_alert_webhook_secret`, `kuma_metrics_key` and
`alert_smtp_password` by **65534** (Alertmanager / Prometheus); every file mode **400**, the directory 700. A file
owned by another uid makes that container fail to start or to authenticate. Every file must exist before `up` (empty
is fine for one not used yet).

```bash
install -d -m 700 infra/compose/secrets/prod && umask 077
# ops_alert_webhook_secret = the SAME value as OPS_ALERT_WEBHOOK_SECRET in the env file (copied without printing it):
grep -E '^OPS_ALERT_WEBHOOK_SECRET=' infra/compose/.env.production | cut -d= -f2- | tr -d '\n' > infra/compose/secrets/prod/ops_alert_webhook_secret
: > infra/compose/secrets/prod/kuma_metrics_key            # filled after the Kuma import (observability.md)
nano infra/compose/secrets/prod/alert_smtp_password        # SMTP relay password of the e-mail fallback (S10)
: > infra/compose/secrets/prod/backup_age_identity.txt     # age identity: see backup-restore.md "Key custody" (O5)
sudo chown 10001:10001 infra/compose/secrets/prod/backup_age_identity.txt
sudo chown 65534:65534 infra/compose/secrets/prod/ops_alert_webhook_secret infra/compose/secrets/prod/kuma_metrics_key infra/compose/secrets/prod/alert_smtp_password
sudo chmod 400 infra/compose/secrets/prod/*
```

### 5. Images on the host

Build on the build host (never on a host serving traffic). Every image is tagged `vijor/<name>:<tag>`; web is built
**per environment** because `NEXT_PUBLIC_*` are inlined at build time (critique M6):

```bash
# build host, repository root, one image at a time
pnpm images:build                                  # services, apps (except the per-env web), ops, edge, keycloak
docker build -f apps/web/Dockerfile -t vijor/web:<tag>-prod \
  --build-arg NEXT_PUBLIC_SITE_URL=https://vijornetworks.com \
  --build-arg NEXT_PUBLIC_WHATSAPP=<507XXXXXXXX> \
  --build-arg NEXT_PUBLIC_TURNSTILE_SITE_KEY=<production site key — never a 1x/2x/3x test key> \
  --build-arg NEXT_PUBLIC_ATTRIBUTION_STORAGE=local \
  --build-arg GIT_SHA=$(git describe --always --dirty) .
# staging: -t vijor/web:<tag>-staging and NEXT_PUBLIC_SITE_URL=https://staging.vijornetworks.com + the staging site key.
# tools/docker/build-images.sh refuses a -prod/-staging web build with a Cloudflare test key unless --allow-test-keys.
```

Script form (same result; usage
`bash tools/docker/build-images.sh [--tag p7] [--variant rehearsal|staging|prod] [--allow-test-keys] [name …]`). The
script never takes the build lock itself: on a shared build host run it under `flock -o`.

```bash
NEXT_PUBLIC_SITE_URL=https://vijornetworks.com NEXT_PUBLIC_TURNSTILE_SITE_KEY=<real site key> \
NEXT_PUBLIC_WHATSAPP=<507XXXXXXXX> NEXT_PUBLIC_ATTRIBUTION_STORAGE=local \
  flock -o -w 3600 /tmp/vijor-build.lock bash tools/docker/build-images.sh --tag <tag> --variant prod web
# → vijor/web:<tag>-prod   (staging: --variant staging, staging URL and key → vijor/web:<tag>-staging)
```

Transfer (default O3, no registry): `docker save` on the build host, `docker load` on the target.

```bash
IMAGES="catalogo ventas clientes mesa integraciones notificaciones facturacion contabilidad mercadeo reportes erp portal tecnico ops edge keycloak"
docker save $(for i in $IMAGES; do echo vijor/$i:<tag>; done) vijor/web:<tag>-prod | gzip | ssh deploy@<host> 'gunzip | docker load'
# With a registry (GHCR, later): set VIJOR_REGISTRY=ghcr.io/<owner> in the env file; deploy.sh pulls.
```

Third-party images (postgres, nats, redis, garage, gotenberg, obs) are pinned by digest in `stack.yml` and pulled on
the host: `bash infra/compose/vijor.sh prod --profile obs pull --ignore-buildable` (needs `/etc/vijor-host`).

### 6. Validate the configuration (nothing starts)

```bash
bash infra/compose/vijor.sh prod --profile obs config -q && echo CONFIG OK      # staging: vijor.sh staging config -q
```

A missing required value prints `set <VAR>`; fix the env file, never the compose files.

### 7. First deploy

```bash
bash infra/deploy/deploy.sh staging <tag> --yes                      # staging (no obs profile)
bash infra/deploy/deploy.sh prod <tag> --first-install --yes         # prod: type "prod" at the prompt
```

`deploy.sh prod … --first-install` is for a production host **with no Postgres yet**: it skips the mandatory
pre-deploy backup only in that case (with an existing Postgres the backup runs as usual). Order and waits
(`infra/deploy/order.txt`, consumer-first, D38 merged):

| Group | Components | Wait |
|---|---|---|
| infra | postgres, nats, nats-init (one-shot), redis, garage, garage-init (one-shot), keycloak, gotenberg | Docker health (Keycloak 300 s; first start imports the realm) |
| 1 | catalogo | health (no seed here) |
| 2 | clientes, notificaciones | health — consumers first |
| 3 | mesa | health — mesa before ventas |
| 4 | ventas | health |
| 5 | facturacion | health |
| 6 | reportes | health (ships with the first deploy: no late replay) |
| 7 | integraciones | health (Phase 8: runs in every environment, `NETOPS_MODE=simulated` until Vijor NetOps is real — boot warning `netops_simulated`, nothing sent); producer of `integraciones.*`, after its consumers |
| 8 | contabilidad | health + `/api/v1/status` `lag` 0 (600 s) |
| 9 | mercadeo | health + `lag` 0 (600 s); sequences inactive; `MARKETING_ENABLED=false` |
| post | catalogo republish, mesa extra-visit republish (clientes republish only with `--republish-clientes`) | through `ops admin` with the `vijor-ops` token |
| apps | erp, portal, tecnico, web (web last) | health |
| edge | edge | health (`:8081/healthz`); certificates are requested on the first HTTPS request of each host |
| ops | ops (daemon) | health (`:9105/healthz`) |
| obs | obs-config (one-shot), prometheus, alertmanager, loki, tempo, otel-collector, grafana, node-exporter, nats-exporter, uptime-kuma | prod only |

A component that does not become healthy is rolled back to its previous tag automatically and the script stops with
exit 1 (on a first install there is no previous tag: it stops; read `vijor.sh <env> logs <component>`).

### 8. Keycloak after the first start

Post-import steps (staging, then production):

```bash
bash infra/keycloak/provision.sh            # prints the checklist (needs nothing, changes nothing)
# read-only checks; KEYCLOAK_URL and VIJOR_OPS_SECRET come from .env.<env> (never printed):
set -a; . <path to a copy of .env.<env>>; set +a; KEYCLOAK_URL=https://id.<apex> bash infra/keycloak/provision.sh --verify
```

Tick each checklist line in `go-live-checklist.md`; the `vijor-ops` secret rotation is `credential-rotation.md` S7;
after switching `PORTAL_MFA_ENFORCED` run the "MFA smoke" (Step 11).

1. Sign in to `https://id.<apex>/admin/` (only from an allow-listed IP) with the bootstrap admin (`KEYCLOAK_ADMIN` /
   `KEYCLOAK_ADMIN_PASSWORD`, S6). Create a personal admin in the **master** realm with OTP; sign out; sign in with it;
   delete the bootstrap user. Remove `KEYCLOAK_ADMIN_PASSWORD` from the env file afterwards (replace it by a new
   random value: it is used only when the master realm is empty).
2. Realm `vijor` → Realm settings → Email → **Test connection** (SMTP relay, port 587).
3. Create the first staff user with realm role `admin`: its first sign-in must ask to configure OTP (flow
   `vijor browser`, D26). Other staff roles: password only unless O9 says otherwise.
4. Clients → `vijor-ops` and `clientes-service` → Credentials: either the secret equals `VIJOR_OPS_SECRET` /
   `CLIENTES_SERVICE_SECRET` of the env file (the import used them), or regenerate and update the env file
   (`credential-rotation.md` S7).
5. Read-only verification, from a machine with Node 22 and a checkout (build host or workstation):
   `set -a; . <path to a copy of the env file>; set +a; KEYCLOAK_URL=https://id.<apex> ENV_NAME=prod bash infra/keycloak/provision.sh --verify`
   (prints OK/FAIL lines, never values; delete the copy of the env file afterwards).

### 9. Catalogue seed (staging and prod, once)

The catalogue (plans, add-ons, prices v2, the 26 content flags) is created by catalogo's seed; every flag starts
**OFF** and the seed never switches one.

```bash
bash infra/compose/vijor.sh prod run --rm --no-deps catalogo node dist/seed.js
bash infra/compose/vijor.sh prod exec -T catalogo wget -qO- http://127.0.0.1:3000/api/v1/flags | grep -o '"implemented":true' | wc -l   # 0
# standalone republish so ventas and the other read models get the catalogue (catalogo + mesa extra-visit
# republish; nothing is deployed and no pre-deploy backup is taken):
bash infra/deploy/deploy.sh prod <current tag> --only post --yes          # add --republish-clientes to rebuild clientes' read models too
```

Then the owner switches flags one by one only when each prerequisite is true in that environment
(`go-live-checklist.md` G). (The seed command `vijor.sh <env> run --rm --no-deps catalogo node dist/seed.js` and the
`--only post` republish were proven in the Phase-7 local rehearsal.)

### 10. Web warm-up pass (after every web deploy)

The web image is built with `CATALOGO_URL=http://catalogo.invalid`, so prerendered pages hold the explicit fallback
until ISR regenerates them (critique M5). Request every sitemap URL twice so the next visitor gets fresh pages:

```bash
for i in 1 2; do
  curl -fsS https://<apex>/sitemap.xml | grep -oE '<loc>[^<]+' | sed 's/<loc>//' | while read -r u; do
    curl -s -o /dev/null -w "%{http_code} $u\n" "$u"; done; sleep 10
done
```

### 11. Smoke test (every deploy)

| # | Check | Expected |
|---|---|---|
| 1 | `bash infra/compose/vijor.sh <env> ps --format '{{.Service}} {{.Status}}'` | every long-running component `healthy` (integraciones included; no component is absent by default since Phase 8) |
| 2 | `curl -sI https://<apex>/` | 200, one `strict-transport-security`, one `content-security-policy`, no `server` |
| 3 | `curl -s -o /dev/null -w '%{http_code}' https://erp.<apex>/login` (same for `portal.`, `tecnico.`) | 200 |
| 4 | `curl -s https://id.<apex>/realms/vijor/.well-known/openid-configuration` | JSON with `"issuer":"https://id.<apex>/realms/vijor"` |
| 5 | `curl -s https://api.<apex>/healthz`; `curl -s -o /dev/null -w '%{http_code}' https://api.<apex>/anything` | `ok`; `404` |
| 6 | `curl -s -o /dev/null -w '%{http_code}' https://<apex>/metrics` and `https://erp.<apex>/api/catalogo/api/v1/plans` | `404`, `404` |
| 7 | Sign in to the ERP as the admin (OTP asked) and open Catálogo → flags | lock texts shown; every flag OFF on a first install |
| 8 | Site form with the real Turnstile widget | lead visible in the ERP pipeline |
| 9 | `bash infra/compose/vijor.sh <env> run --rm --no-deps ops verify --set latest --no-decrypt` (after the first nightly backup) | exit 0 |
| 10 | Send a test alert (`observability.md` "Test alert") — prod | e-mail (and WhatsApp when the template exists) arrives |
| 11 | **MFA smoke** (critique m13), only when `PORTAL_MFA_ENFORCED=true`: `curl -s https://portal.<apex>/login \| grep -c 'verificación en dos pasos'` | ≥ 1 (the `login.mfaAviso` text). Also clientes `/status.portalMfa` is `true` (`vijor.sh <env> exec -T clientes wget -qO- http://127.0.0.1:3000/api/v1/status`). Never switch the portal flag without switching the services' value in the same deploy: the variable is one line of the env file shared by portal and services, so clientes `/status.portalMfa` never opens the `m365_administrado` lock while the portal does not enforce |
| 12 | `nats` byte caps: `bash infra/compose/vijor.sh prod logs nats-init \| tail -20` | 11 streams created/exist with `STREAM_MAX_BYTES` |

#### MFA smoke

Run after every deploy that switches `PORTAL_MFA_ENFORCED` (go-live H5) and after a Keycloak realm change:

1. `curl -s https://portal.<apex>/login | grep -c 'verificación en dos pasos'` → ≥ 1 (the `login.mfaAviso` text).
2. `bash infra/compose/vijor.sh <env> exec -T clientes wget -qO- http://127.0.0.1:3000/api/v1/status` → `"portalMfa":true`
   (same for any other service's `/status` you check). Portal and services read the **same** env line; never switch
   one without the other.
3. Sign in to the portal with a test customer user: Keycloak asks for the password, then the OTP (or to configure it
   on first use). A token without `acr=mfa` gets `mfa_requerido` from the services.
4. `provision.sh --verify` still OK (flow `portal browser`, `acr.loa.map`).
5. Back to off (rollback): set `PORTAL_MFA_ENFORCED=false` and redeploy portal + services in the same run.

### 12. Regular releases

1. Release notes list the components and, for an added enum value or a behaviour-changing optional field, **its
   consumers first** (D38; `docs/events-catalog.md`). Keep the relative order of `order.txt`.
2. Staging first: build, transfer, `bash infra/deploy/deploy.sh staging <tag> --only <a,b> --yes`, smoke, 24 h.
3. Production: `bash infra/deploy/deploy.sh prod <tag> --only <a,b> --yes` (takes a backup first; type `prod`).
4. One service at a time is the default; `--only 2` deploys the group `clientes notificaciones`.

| Situation | Command |
|---|---|
| Only one app (e.g. erp) | `bash infra/deploy/deploy.sh prod <tag> --only erp --yes` |
| Only web (rebuilt for prod as `vijor/web:<tag>-prod`) | `bash infra/deploy/deploy.sh prod <tag> --only web --yes` (deploy.sh sets `TAG_WEB=<tag>-prod`), then Step 10 |
| reportes booted late (streams keep 30 days) | `bash infra/deploy/deploy.sh prod <tag> --only reportes --republish-clientes --yes` |
| Edge config change (new image; `admin off` = no hot reload) | `bash infra/deploy/deploy.sh prod <tag> --only edge --yes` |
| Vijor NetOps becomes real | set `NETOPS_MODE=real` + S12 values (`NETOPS_API_URL`, `NETOPS_API_TOKEN`, `NETOPS_WEBHOOK_SECRET`), then `--only integraciones` and the checklist of `adapters.md` S12 |
| Env-only change (no new image) | `bash infra/compose/vijor.sh prod up -d --no-deps <svc>` (recreates the container with the new env) |

### 12b. Phase 8 release note — retire the monitoring service, deploy integraciones (authoritative release order)

ADR-0016; `docs/phase-8-plan.md`; contract §13. **This section is the single source of the release order** (critique
m9): `infra/deploy/README.md` links here. Run it on staging first (owner's confirmation), then production (owner's
confirmation). Production never ran the monitoring service (it was absent until `RMM_MODE=real`): there the
retirement only removes the empty database, role and stream, but the order is the same. Never run the destructive
half (step 9) before every new consumer is healthy.

`infra/deploy/retire-monitoreo.sh` usage, as implemented: `--dev` (the WSL dev stack) **or** `--env <staging|prod>
--confirm <same env>`; `--plan` prints the steps and touches nothing; `--export-only` runs steps 0–3 and exits 0;
`--ignore-lag` (dev only) prints the pending counts of old durables and goes on; `--copied` confirms the export was
copied to OneDrive and runs the destructive steps 4–5. Exit codes: 0 ok · 1 a step failed · 2 usage/guard · 3 lag on a
`*-on-monitoreo` durable · 4 Docker missing (`WAIT_DOCKER`) · 5 a hand-over column is missing (nothing exported) · 6
stopped at `COPY_TO_ONEDRIVE <dir>` (copy the files, then re-run with `--copied`). The dev gate
(`tools/e2e/gates/run-p8-gate-b.sh`) treats 6 as its own copy stop (exit 6, re-run with `RETIRE_COPIED=1`) and 4 as
`WAIT_DOCKER`.

1. **Release content**: events (74 schemas, `integraciones.*`, `clientes.usuarios.actualizados {netops_count}`, optional
   `reporte_mensual.generado.technicalReport`), clientes, notificaciones, mesa (migration), facturacion (no code change),
   reportes (migration), integraciones (new), apps (erp, portal, tecnico), edge (webhook route
   `/integraciones/v1/webhooks/netops`, the RMM route removed), ops (KNOWN_METRICS, `netops_simulated`).
2. **Export first, nothing deleted**: `bash infra/deploy/retire-monitoreo.sh --env <staging|prod> --confirm <env> --export-only`
   (steps 0–3: leftovers, lag check of the four `*-on-monitoreo` durables = 0 — exit 3 otherwise; the `ops backup` of the
   last hour plus an age-encrypted dump; the hand-over CSVs `monitoreo-handover-<stamp>.csv` and `agents-<stamp>.csv`
   under `/srv/vijor/backups/p8-retire/`). Copy the CSVs to OneDrive `Proyectos\vijor-erp\retiro-monitoreo-<stamp>\`
   and hand them to Vijor NetOps (the only copy of the carrier data).
3. **Stop the old service**: `bash infra/compose/vijor.sh <env> stop monitoreo` (staging; prod has none running).
4. **Consumers first**: `bash infra/deploy/deploy.sh <env> <tag> --only clientes,notificaciones --yes` → `--only mesa`
   (migration: RMM rows `retirado`, serial index) → `--only facturacion` → `--only reportes` (migration). Each healthy
   before the next.
5. **Database and stream of integraciones**: created idempotently by the postgres init / `ops admin` (role and DB
   `vijor_integraciones`, `PG_PASS_INTEGRACIONES` in the env file) and `nats-init` (stream `VIJOR_INTEGRACIONES`; init never
   deletes a stream).
6. **The producer**: `bash infra/deploy/deploy.sh <env> <tag> --only integraciones --republish-clientes --yes` — its
   first boot replays ≤ 30 days of `VIJOR_CLIENTES` and the clientes republish rebuilds every account, so every
   customer is snapshotted (and, simulated, recorded locally — nothing sent).
7. **Apps, then the edge**: `--only erp,portal,tecnico` then `--only edge` (the API host now allows
   `POST /integraciones/v1/webhooks/netops`; `/monitoreo/v1/webhooks/rmm` answers 404). Re-render obs (`obs-config`) in
   prod: no absent component any more; re-import Kuma with "Skip existing" (internal monitor "Servicio integraciones").
8. **Check, do not assume, the flags**: `bash infra/compose/vijor.sh <env> exec -T catalogo wget -qO- http://127.0.0.1:3000/api/v1/flags`
   → `monitoreo_antivirus`, `respaldo_nube`, `respaldo_probado_mensual`, `internet_lo_resolvemos`,
   `confidencialidad_bitacora`, `usuario_adicional_automatico` and `reporte_mensual` are `"implemented":false` (their
   module is `integraciones` after the catalogue seed). A flag found ON goes OFF through the ERP (always allowed) before
   continuing. ERP → Catálogo shows "Requiere Vijor NetOps conectado: la integración está en modo simulado".
9. **Destructive half**: `bash infra/deploy/retire-monitoreo.sh --env <env> --confirm <env> --copied` (step 4: exports and
   purges the `dlq.monitoreo` dead letters and the `monitoreo.*` dead letters of the other DLQ subjects, deletes the
   durable `monitoreo-on-clientes` and the stream `VIJOR_MONITOREO`; step 5: `DROP DATABASE vijor_monitoreo`,
   `DROP ROLE monitoreo`; step 6 prints what a person removes by hand: `RMM_*` and `PG_PASS_MONITOREO` from the env
   file, the TRMM URL Actions re-pointed to NetOps).
10. **Smoke** (Step 11) plus: `STATUS integraciones` → `mode "simulated"`, `devTools false`; `curl -s -o /dev/null -w '%{http_code}' -X POST https://api.<apex>/integraciones/v1/webhooks/netops` → `401`
    (no signature); ERP → Integraciones shows "Modo simulado: nada sale hacia Vijor NetOps."; the DLQ has no new
    `dlq.integraciones` message after 30 minutes.

Rollback before step 9: the normal `rollback.md` (the Phase-7 facturacion also accepts `netops_count`). After step 9
the monitoring service cannot come back (data dropped; dump and CSVs kept) — see `rollback.md`.

### 12c. A3 release note — other products and services (ADR-0017)

No migration in any service (every kind and source column is plain `text`). `@vijor/events` changed (contract kind
`productos`, invoice line source `productos`, `priceTerms.items`), so every image built from a package that depends on
it is rebuilt: catalogo, clientes, contabilidad, facturacion, integraciones, mercadeo, mesa, notificaciones, reportes,
ventas (and service-kit inside them); apps erp and web changed. portal and tecnico did not change.

Order (consumers first; an old consumer would dead-letter `productos`):
1. mesa, integraciones, reportes, mercadeo, notificaciones, catalogo (any order; catalogo only for the events package).
2. contabilidad — on boot the chart upgrade adds account 4106 and the role `ingreso_productos`; check
   `GET /api/v1/status` → `unmappedRoles: []` (if 4106 was already used by the accountant, map the role by hand in
   «Plan de cuentas» before facturacion bills a product line).
3. clientes (consumer of ventas, producer of kind `productos`).
4. facturacion (consumer of clientes, producer of line source `productos`; after contabilidad, notificaciones,
   reportes and mercadeo).
5. ventas (producer of `priceTerms.items` and template 2026-11-A3) — last of the services.
6. apps: erp, then web.
No seed and no republish is needed. Smoke: ERP preview of a quote with one «Computadoras» line (one-time and monthly
parts shown apart), `dlq.*` empty after 30 minutes.

### 13. Daily operation notes

- Never `docker compose down -v` (deletes the data volumes). `vijor.sh prod down` without `-v` stops everything.
- Logs: `bash infra/compose/vijor.sh prod logs --tail 200 <component>`; in Grafana → Explore → Loki (prod).
- Container memory/CPU: `docker stats --no-stream`.

## Verification

- `deploy.sh` prints the summary table and exits 0 (every selected component healthy).
- `cat infra/compose/state/<env>.tags` shows the deployed tags; `state/<env>.tags.prev` the previous ones.
- Smoke table of Step 11 all as expected; Kuma public monitors green (prod); no alert firing 30 minutes after.
- Image revision: `docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' vijor/<name>:<tag>`
  equals the `git describe` of the release.

## Rollback/abort

- A failing component is rolled back automatically by `deploy.sh` (exit 1, summary says `rolled back`).
- Manual rollback of one component or everything: `rollback.md`.
- Data problems are not solved by a code rollback: `backup-restore.md` §Restore one database.
- Abort before anything started: Ctrl-C at the `prod` prompt (nothing changed). `vijor.sh` refuses to start anything on
  a host without `/etc/vijor-host`.

Last reviewed: 2026-11-08 (Phase 7, not yet executed)
