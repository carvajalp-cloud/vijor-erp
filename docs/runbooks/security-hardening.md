# Runbook — security hardening checklist

Contract: Phase 7 CONTRACT §11, D9, D11–D13, D25–D30. Status legend: **Done (P7)** = built and proven in Phase 7 on the
dev server (rehearsal, demo:phase7, gate); **Owner** = an owner action before or at go-live; **Deferred** = consciously
left for later (CONTRACT §0.3).

## When to use

- Before the first staging deploy and again before the production go-live (tick the "Owner" lines).
- Quarterly review (go-live J) and after any security incident.

## Who

The owner, with the person who operates the hosts. Lawyer for the Ley 81 items.

## Prerequisites

`deploy.md` Steps 1–6 understood; access to the hosts, the DNS provider, Keycloak admin console (allow-listed IP),
Cloudflare and the password manager.

## Steps

Work through the table; record date and evidence for each Owner line in `go-live-checklist.md`.

| # | Control | Status | How / evidence |
|---|---|---|---|
| H1 | Edge security headers (HSTS without preload, XCTO, XFO/frame-ancestors, Referrer-Policy, COOP, Permissions-Policy; `Server`/`X-Powered-By` removed) — one line each | Done (P7) | `infra/caddy/prod/snippets/security.caddy` (`header { defer … }`); rehearsal check; prod: `curl -sI https://<apex>/` |
| H2 | CSP enforced per host (`csp_web`, `csp_app`, `csp_tecnico`, `csp_id`) | Done (P7) | rehearsal Playwright smoke `tools/e2e/edge-csp.spec.ts` (no `securitypolicyviolation`). Note: `script-src 'unsafe-inline'` is required by the Next.js inline bootstrap without nonces; moving to nonces is **Deferred** |
| H3 | Rate limits at the edge: forms 10/min/IP, auth POST 30/min/IP (never `GET /api/auth/session`), general 600 (apex) / 1200 (apps) per min/IP, webhooks 600/min/IP, Keycloak login actions 30/min/IP; in-service limits kept (ventas throttler, portal failed lookups) | Done (P7) | `ratelimit.caddy`; rehearsal: 11th form POST → 429, 60 session GETs → no 429 |
| H4 | Request body limits (apex `/api/*` 64 KB, apps 10 MB, tecnico 12 MB, webhooks 1 MB, PAC 5 MB) | Done (P7) | edge behaviour test |
| H5 | No service route on any app host; `/metrics`, `/health/*`, `/api/v1/dev/*`, OpenAPI never public | Done (P7) | ADR-0015; rehearsal → 404 |
| H6 | CORS closed (no service calls `enableCors`) | Done (P7) | demo:phase7 step 13: preflight from `https://evil.example` → no `Access-Control-Allow-Origin` |
| H7 | Webhooks only on `api.<apex>` by allow-list (WhatsApp, Vijor NetOps — Phase 8, replaced the RMM route —, gateways `tarjeta`/`ach`/`yappy`, PAC); each verified by signature/secret in the service | Done (P7) for the edge; Owner: set the real secrets (S9, S12–S16) | `adapters.md` per provider |
| H8 | Keycloak production realm: sanitized export, no users/keys/secrets, placeholders only | Done (P7) | `infra/keycloak/realm-vijor.production.json`; `findSecrets` = 0; throwaway import check (`check-realm.sh`) |
| H9 | Password policy `length(12) and notUsername and notEmail and passwordHistory(3) and maxLength(128)` | Done (P7) in the realm file | `provision.sh --verify` after import |
| H10 | Brute-force protection (8 failures, wait 60 s increasing to 15 min, no permanent lockout) | Done (P7) in the realm file | `provision.sh --verify` |
| H11 | Staff OTP: admins must use OTP (flow `vijor browser`) | Done (P7) in the realm; Owner: first admin with OTP, remove the bootstrap admin; O9 (extend to all staff?) | `deploy.md` Step 8 |
| H12 | Portal MFA (`PORTAL_MFA_ENFORCED`): portal asks `acr_values=mfa`, services refuse portal tokens without `acr=mfa` (403 `mfa_requerido`) | Done (P7) and proven in dev (demo:phase7 step 12, `mfa.spec.ts`); **OFF** in every environment | Owner (O8): choose the date, send the customer notice, switch the one shared env line, recreate portal + services, run the MFA smoke (`deploy.md` Step 11 #11) |
| H13 | Keycloak admin console (`/admin`, master realm), Grafana and Uptime Kuma admin only from allow-listed IPs | Done (P7) in the edge (`admin_only`); **`ADMIN_ALLOW_CIDRS` empty = nobody** can reach Grafana, the Kuma admin UI or the Keycloak console. The list matches **`client_ip`, not `remote_ip`**: in T1/internal mode that is the TCP peer; in T2 (`behind_host`) it is the `X-Forwarded-For` value set by the host Caddy (the peer is always the Docker bridge) | Owner (O10): `ADMIN_ALLOW_CIDRS` = office public IPs (space- or comma-separated CIDRs); changing it = new edge deploy (see H41) |
| H14 | Keycloak events and admin events on (90 days) | Done (P7) in the realm | console → Events |
| H15 | NATS authentication (one shared user/password in staging/prod) | Done (P7) | `NATS_USER`/`NATS_PASSWORD` (S4); per-service NATS accounts **Deferred** |
| H16 | Redis `requirepass` | Done (P7) | S3 |
| H17 | Postgres: one role per module, least privilege; scram-sha-256; admin role only for ops | Done (P7) | `infra/postgres/prod/postgresql.conf`; R16 (all 11 `PG_PASS_*` set, none = dev fallback) |
| H18 | Network `data` internal (postgres, redis, nats, garage have no egress and no published port) | Done (P7) | compose rule R11, R7 |
| H19 | Containers non-root (uid 10001 for ours), `read_only` root (except web, erp and data writers), `cap_drop: [ALL]`, `no-new-privileges`, `init`, `pids_limit`, memory/CPU limits, log rotation | Done (P7) | compose-check R1–R6, R9, R10, R12; image `Config.User` checked by demo:phase7 step 4 |
| H20 | Image pins: third-party images by version **and** digest; ours by tag, never `latest` | Done (P7) | R8; `deploy.sh` refuses `latest` |
| H21 | Secret scanning of the repository (templates, realm, Caddyfiles, docs) | Done (P7) | `node tools/ops/dist/cli.js secret-scan` = 0 in the gate; CI job |
| H22 | No `.env` inside any image; `.env` files mode 600, untracked; templates without values | Done (P7) | demo:phase7 steps 4 and 13 |
| H23 | Backups encrypted with age to public recipients; identity offline (O5) | Done (P7) (local + Azurite drill) | Owner: create the key pair, custody, Azure account (`backup-restore.md`) |
| H24 | Turnstile on public forms (ventas refuses to boot without the secret outside dev/test) | Done (P7) (test secrets in the rehearsal) | Owner: real widget per environment (S17) |
| H25 | Dev simulators (`/dev/*`) refused outside dev/test (403 `dev_only`) | Done (P7) | rehearsal (`ENV_NAME=staging`) → 403/404 |
| H26 | `AUTH_DISABLED` refused outside dev/test (kit boot check) | Done (P7) | `packages/service-kit/src/env.ts` |
| H27 | `PORTAL_DEV_IDENTITY` never set in staging/prod (the kit honours the dev header only under `AUTH_DISABLED`) | Done (P7) | not present in `stack.yml`; check: `grep -c PORTAL_DEV_IDENTITY infra/compose/stack.yml` = 0 |
| H28 | Production notificaciones only with real WhatsApp + SMTP (boot refusal) | Done (P7) | `adapters.md` boot-refusal table |
| H29 | Host SSH: key only, no root login, allow-listed source IPs; fail2ban | Owner | `deploy.md` Step 1: `PasswordAuthentication no`, `PermitRootLogin no`, ufw rule for 22 |
| H30 | Host firewall: T1 only 80/443 public; T2 bridge → host 443 allowed | Owner | `deploy.md` Step 1 |
| H31 | OS updates: `unattended-upgrades` for security updates; monthly reboot window; Docker updates planned (staging first) | Owner | go-live A "OS update policy" |
| H32 | Time sync (NTP) — TOTP and token expiry depend on it | Owner | `timedatectl` |
| H33 | `/etc/vijor-host` on each host (vijor.sh refuses to start anything elsewhere) | Owner | `deploy.md` Step 1 |
| H34 | Credentials inventory complete, each with a rotation period and expiry tracking (Graph secret, SAS, tokens) | Owner | `secrets-inventory.md`, `credential-rotation.md` |
| H35 | Azure storage account: private container, SAS scoped to the container (`racwdl`, ≤ 1 year), soft delete 14 d, optional immutability, region per Ley 81 annex | Owner (O4) | `backup-restore.md` §Azure checklist |
| H36 | DNS: CAA allowing only `letsencrypt.org`; DNS provider account with MFA | Owner | `cutover.md` §2 |
| H37 | HSTS `includeSubDomains`: no HTTP-only subdomain in the zone | Owner | `cutover.md` §2 zone inventory |
| H38 | Customer OTP reset only after verifying the person by the WhatsApp number on file | Owner (procedure) | `credential-rotation.md` §Customer OTP reset |
| H39 | Grafana single sign-on through Keycloak; Keycloak branded theme; cAdvisor; log-based alerts | Deferred | CONTRACT §0.3 |
| H40 | A narrower `ops` realm role for the `vijor-ops` client (today realm role `admin`) | Deferred | CONTRACT D27 |
| H41 | Edge Caddy admin API off (`admin off`): no runtime config changes; any edge config change (allow-list, redirects, headers, DNS-01) = a new edge image tag + restart of the edge | Done (P7) | `infra/caddy/prod/Caddyfile`; `deploy.md` §12 "Edge config change" (`deploy.sh <env> <tag> --only edge`) |
| H42 | `www.vijornetworks.com` stays on the old host (its 301 lands on the apex); the `www` block in `infra/caddy/prod/Caddyfile` is commented out | Done (P7) | `cutover.md` §1 |

## Verification

- Every "Done (P7)" line re-checked on staging after its first deploy (headers, rate limits, CORS, dev endpoints,
  `provision.sh --verify`, `vijor.sh staging config -q`).
- Every "Owner" line has a date and evidence in `go-live-checklist.md` before the production go-live.
- External check after the cutover: `https://securityheaders.com` (grade A expected; CSP `unsafe-inline` noted) and
  `https://www.ssllabs.com/ssltest/` (A).

## Rollback/abort

A hardening change that breaks a function is undone like any release (`rollback.md`: edge image, env value); never by
disabling a whole control (e.g. emptying `ADMIN_ALLOW_CIDRS` opens nothing — it denies everyone; switching
`PORTAL_MFA_ENFORCED` off is a documented configuration rollback).

Last reviewed: 2026-11-08 (Phase 7, not yet executed)
