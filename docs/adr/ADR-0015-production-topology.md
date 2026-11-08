# ADR-0015 — Production topology: images, compose overlays, containerized edge, encrypted backups and observability, prepared without deploying

**Status:** accepted (2026-11-08, Phase 7; the owner's "aprobado hasta la fase final" covers every remaining phase) ·
**Deciders:** owner, Claude · **Supersedes:** ADR-0006 for the app hosts (no `/api/<module>` route on `erp.`,
`tecnico.` or the apex; portal already by ADR-0013) · **Amends:** ADR-0008 (backups now Postgres per database +
Garage + Keycloak realm, age-encrypted, local or Azure Blob)

## Context
Brief, Phase 7 (verbatim): "FASE 7 — Producción: staging y producción en el host Docker, respaldos a Azure Blob,
observabilidad, runbooks, corte del sitio viejo (el motor actual sigue sirviendo vijornetworks.com hasta ese corte; no
lo toques)." Hard limits (owner, verbatim): "No hagas deploy a ningún servidor sin mi confirmación." · "el motor actual
sigue sirviendo vijornetworks.com hasta ese corte; no lo toques." · "lajavrac.com ya redirige a vijornetworks.com (301).
No tocar."

The **hosting decision is still pending** (proposal §7: a new production host, or today's host resized). The only
server available is the 2-vCPU / 3.8 GB development host, which also serves the holding page and the seven redirects
through its host Caddy. Production needs ≈ 6 GB without the Tactical RMM. No credential exists for WhatsApp, SMTP,
Microsoft Graph, Tactical RMM, PAC, payment gateways or Azure. Therefore Phase 7 **prepares everything and proves it
locally, and deploys nothing**: no change to `/etc/caddy`, no DNS change, no Azure resource, no real credential, no new
VM, nothing installed globally, no staging/prod stack started anywhere.

## Decision (condensed from the Phase-7 contract, D1–D32)

### Topology and hosting (D1–D10)
- **Two supported topologies, one set of files.** **T1** (recommended): a new production host (4 vCPU / 16 GB) runs
  project `vijor-prod` with the containerized edge owning 80/443; a separate staging host (2 vCPU / 8 GB) runs
  `vijor-staging` without observability. **T2** (fallback, today's host after a resize): the host Caddy stays the TLS
  front and proxies the new hostnames to the edge container on `127.0.0.1:8088`; its other site blocks
  (lajavrac.com, vilmia.com, www) stay byte-for-byte unchanged (`ops caddy-diff`). T1 never touches the old host.
- **Compose = one base + overlays**: `infra/compose/stack.yml` (every component, hardening, networks, no ports, no
  limits) + `staging.yml` / `production.yml` (project name, limits, NATS byte caps, edge ports) + `topology-t1.yml`
  (edge network aliases for the public hostnames, so internal `https://id.<apex>` calls hairpin to the edge) or
  `topology-t2.yml` (`extra_hosts … :host-gateway`) + `rehearsal.yml` (loopback subset on the dev host).
  `infra/compose/vijor.sh <env>` pins files, project and env files, refuses an env file not in mode 600 and refuses
  anything but `config` unless `/etc/vijor-host` names the environment.
- **Networks**: `data` (internal: postgres, redis, nats, garage — no egress), `backend` (services, apps, Keycloak,
  Gotenberg, ops, obs), `edge` (edge, apps, Keycloak, webhook services, Grafana, Kuma; subnet pinned `172.30.70.0/24`).
- **Images by tag, never `latest`** (`${VIJOR_REGISTRY:-vijor}/<name>:${TAG_<NAME>:-${VIJOR_TAG}}`; third-party images
  by version and digest); the deploy script records deployed and previous tags in `infra/compose/state/<env>.tags*`.
- **Migrations on boot** stay in the kit under a Postgres advisory lock (proven in the rehearsal by two catalogo
  replicas on an empty database: one applied set).
- **Consumer-first order is encoded in `infra/deploy/deploy.sh` + `order.txt`**, not in `depends_on`: one component
  at a time with `--no-deps`, waiting for its health check (contabilidad and mercadeo also for `/status.lag == 0`),
  automatic rollback of a failing component to its previous tag, then the post-deploy republish calls through the
  `vijor-ops` Keycloak client. Production refuses simulated WhatsApp/e-mail (notificaciones) and simulated RMM
  (monitoreo is left absent until the RMM is real).
- **Hardened containers**: uid 10001, read-only root (web and erp writable: ISR), `cap_drop: [ALL]`,
  `no-new-privileges`, `init`, `pids_limit`, json-file log rotation, memory/CPU limits.
- **Dockerfiles are generated** from two templates (`tools/docker/templates/{service,next-app}.Dockerfile`,
  `tools/docker/gen-dockerfiles.mjs`, `--check` in CI and the gate); the workspace manifest COPY list comes from
  `pnpm-workspace.yaml`, so the importer drift of Phases 5–6 cannot return. Legacy builder only (the dev host has no
  buildx). apps/web is built per environment (`NEXT_PUBLIC_*` are inlined); the build script refuses Cloudflare test
  keys for staging/prod.

### Edge (D11–D14)
- **No service route on any app host**: browsers talk only to their app's route handlers; the only public service
  paths are four webhook routes on `api.<apex>` (WhatsApp, Tactical RMM, payment gateways, PAC), by allow-list.
  `/metrics`, `/health/*`, `/api/v1/dev/*` and API docs are never reachable from the internet.
- `vijor/edge` = Caddy + `caddy-ratelimit` (pinned commit), modes `tls` (T1), `behind_host` (T2), `internal`
  (rehearsal); security headers per host (HSTS without preload, enforced CSP proven by a Playwright smoke, XCTO, XFO,
  Referrer-Policy, COOP, Permissions-Policy); rate limits keyed by client IP; legacy URL redirects rendered from
  `infra/caddy/legacy-redirects.csv`. Optional DNS-01 module for the apex certificate before the switch.

### Backups (D15–D20)
- One image `vijor/ops` does backups, restores, drills and retention (`ops daemon` inside the stack: daily 02:00
  Panamá, monthly restore drill on day 1 at 04:00). Every module database + `keycloak` (`pg_dump -Fc`), roles, every
  Garage bucket, the Keycloak realm; **encrypted with `age` to public recipients** (the private key stays offline with
  the owner); targets `local` or `azure` (rclone from environment only; Azurite proves the Azure path locally);
  restores never overwrite by default (`drill_*` databases, always dropped); retention 7 daily / 4 weekly / 12 monthly
  / 5 yearly (fiscal records). NATS streams, Redis and metrics/logs are not backed up (outbox tables are the source of
  truth).

### Observability (D21–D24)
- Every service serves `GET /metrics` (kit registry; outbox, inbox, event handling, process, connectivity; sweep, SLA,
  billing, report and message gauges); NATS through `prometheus-nats-exporter`, host through `node-exporter`, uptime
  through Uptime Kuma, backups through the ops daemon. 25 Prometheus rules → Alertmanager → notificaciones
  `POST /api/v1/ops/alerts` (Bearer secret) → WhatsApp + e-mail to the internal recipients, with a direct e-mail
  fallback for critical alerts. Four Grafana dashboards. Logs from Docker's json-file through the OpenTelemetry
  collector to Loki. The `obs` profile runs on production only; never on the dev host (validated with one-shot
  `promtool` / `amtool`).

### Security (D25–D30)
- **Portal MFA through Keycloak step-up (LoA)**: flow `portal browser` (password level 1, OTP level 2), behind
  `PORTAL_MFA_ENFORCED` (portal + every service, default false; the owner switches it). `mfa_cuentas` stays without
  control: its copy promises MFA on the customers' Microsoft 365 accounts (Graph report not built); portal MFA is its
  prerequisite (`mfaLock`), not its control.
- Staff OTP for the `admin` role in the production realm; production realm committed as a sanitized export with
  `${…}` placeholders only (fresh keys, no users); `vijor-ops` confidential client for post-deploy calls and realm
  exports. CORS closed; NATS user/password in staging/prod; secrets only in `infra/compose/.env.<env>` (mode 600,
  gitignored) and `infra/compose/secrets/<env>/*`; a secret scanner runs in CI and the gate.

### Readiness (D31–D32)
- `pnpm demo:phase7` is a local readiness check that never builds and never deploys; `pnpm images:build` builds the
  17 images one at a time beforehand. The rehearsal is a loopback subset (`vijor-rehearsal`, `127.0.0.1:18080/18443`,
  tmpfs data) started only with enough free memory and always stopped.

## Consequences
- **Nothing is deployed until the owner decides the hosting and confirms each deploy**; the go-live checklist
  (`docs/runbooks/go-live-checklist.md`) lists every open decision with the default in force. `.github/workflows/
  deploy.yml` is inert (`workflow_dispatch`, `DEPLOY_ENABLED`, environment approvals) until the repository exists.
- The first production deploy needs real WhatsApp Cloud API and SMTP credentials (notificaciones refuses simulated
  adapters in prod and every alert goes through it) and the Turnstile secret.
- Staging is identical to production in code and topology; only sizing, hostnames and the absence of observability
  differ.
- The old host keeps serving `www.vijornetworks.com`, `lajavrac.com`, `vilmia.com` and their redirects in both
  topologies; the cutover of the apex (`docs/runbooks/cutover.md`) is an owner action with a rollback to the current
  engine.

### Capacity (limits, not usage; contract §7.3)

| Component | Production (4 vCPU / 16 GB) | Staging (2 vCPU / 8 GB, no obs) | Rehearsal (dev host) |
|---|---|---|---|
| postgres | 1536M / 1.5 | 768M / 1 | 256M / 0.5 |
| keycloak | 1024M / 1 | 768M / 0.75 | — |
| nats · redis · garage | 256M · 192M · 256M | 192M · 128M · 192M | 128M · 64M · — |
| gotenberg | 768M / 1 | 512M / 0.5 | — |
| 7 light services (each) | 320M / 0.5 | 256M / 0.25 | catalogo ×2, ventas: 192M |
| mesa, facturacion, reportes (each) | 384M / 0.75 | 288M / 0.5 | — |
| web · erp · portal · tecnico (each) | 384M / 0.75 | 320M / 0.5 | web 256M |
| edge | 128M | 96M | 64M |
| ops | 512M | 384M | 256M (one-shot) |
| observability (9 components) | ≈ 2.6 G | not started | — |
| **Total of limits** | **≈ 12.5 G** | **≈ 6.8 G** | **≈ 1.35 G + 256M** |

## Deferred (contract §0.3)
Any deploy, cutover, DNS change, Azure resource, VM or GitHub repository/registry creation (owner actions after the
hosting decision); real credentials and switching adapters to `real`; anonymised staging data; Keycloak branded theme;
Grafana single sign-on; NATS accounts per service; per-container memory metrics; log-based alerts; the Tactical RMM VM;
an ERP button to reset a customer's OTP; migration of the old VilmIA data.
