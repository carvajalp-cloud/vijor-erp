# Deployment record — staging stack on the current server + cutover of vijornetworks.com (2026-11-08)

Owner decision (2026-11-08): "puedes desplegar todo cuando termines y luego vemos la qa"; staging on the current
server 20.1.179.127 (the dev stack stopped while it runs), cutover of `vijornetworks.com` at once, QA afterwards.
This record lists what was executed from `docs/runbooks/deploy.md` and `cutover.md`, and every deviation.

## What runs

- Host `20.1.179.127` marked `staging` (`/etc/vijor-host`). Project `vijor-staging` = `stack.yml` + `staging.yml` +
  `topology-t2.yml`, images `vijor/*:p7` (built from `17a250e-dirty` = the Phase-7 tree, committed as `fdec4de`),
  `vijor/web:p7-staging` built with `NEXT_PUBLIC_SITE_URL=https://vijornetworks.com`.
- **Topology T2**: the host Caddy (2.11.4) terminates TLS and proxies `vijornetworks.com`, `erp.`, `portal.`,
  `tecnico.`, `id.`, `api.` to the edge container on `127.0.0.1:8088` (`CADDY_MODE=behind_host`). Installed file:
  `infra/caddy/host/Caddyfile.live-20261108-staging` (= `Caddyfile.cutover` without `grafana.`/`status.`, which belong
  to the obs profile that staging does not run). Rollback copy on the host: `/etc/caddy/Caddyfile.pre-cutover-20261108`.
  The `www`/`vilmia`/`lajavrac` redirect block and the `http://` block are unchanged (`ops caddy-diff` 0 findings).
- `ufw allow from 172.16.0.0/12 to any port 443 proto tcp` (containers → host Caddy, T2 rule of `deploy.md`).
- `deploy.sh staging p7 --yes`: every component healthy on the first run (Keycloak 90 s, services 23–31 s); catalogue
  seed → 26 flags, **0 ON**; `--only post` republish OK; first `ops backup` + `verify` OK (local target).

## Deviations from the runbooks (all deliberate, owner-approved context)

| Item | Runbook | Here | Why / follow-up |
|---|---|---|---|
| Apex of the staging env | `staging.vijornetworks.com` | `vijornetworks.com` (production names, staging compose) | the owner wanted the real site live now; `production.yml` cannot run without real WhatsApp + SMTP (B4) |
| Host | separate 8 GB host | the 3.8 GB dev server, dev stack stopped | hosting decision (O1) still open; MemAvailable ≈ 1.3 GB with the full stack up |
| Turnstile (S17) | real widget | Cloudflare **test keys** (site `1x…AA`, secret `1x…AA`, always pass) | forms rely on honeypot + 10/min/IP until the owner creates the widget; swap = env `TURNSTILE_SECRET` + rebuild `vijor/web:p7-staging` with the real site key |
| `ADMIN_ALLOW_CIDRS` (O10) | owner decision | `172.16.0.0/12,186.72.55.98/32` | the Docker range is **required** in T2: clientes' Keycloak admin client reaches `/admin/realms/vijor` through the edge allow-list; the /32 is the owner's IP at deploy time |
| obs placeholders | n/a | `ALERT_SMTP_SMARTHOST=smtp.invalid:587`, `ALERT_SMTP_USER=unused-in-staging` | `config -q` requires them even though the obs profile is not started |
| Backup key (S19/O5) | owner creates offline | generated on the host (`age-keygen` from `vijor/ops`), identity in `secrets/staging/`, public key in the env file | staging only; production needs the owner's key per `backup-restore.md` |
| `id.`/`api.` DNS | created T−3 d | **not yet created** at T0 (owner asked at 15:10) | the host Caddy retries their certificates; logins need `id.` |
| Internal contacts (O7) | owner's | `soporte@`, `contabilidad@`, `ventas@vijornetworks.com`, WhatsApp 6112-4242 | simulated adapters: nothing is sent |
| Staff users | Keycloak console | `kcadm` inside the container: `pablo` (admin, temporary password, OTP at first login), `tecnico` (role tecnico) | credentials in `~vilmai/vijor-staging-credenciales.txt` (600), never in chat or OneDrive |

## Verification at T0 (15:24 Panamá)

`https://vijornetworks.com/` 200 with one HSTS and one CSP header, no `Server`; `erp.`/`portal.`/`tecnico.` `/login` 200
with valid certificates; `www.` and `lajavrac.com` still 301 → `https://vijornetworks.com/`; `/metrics` and
`/api/catalogo/api/v1/plans` 404; `ops parity --sitemap` 27 pages 0 errors; `ops redirects-check` 11 redirects 0
errors; Keycloak issuer `https://id.vijornetworks.com/realms/vijor`.

## Open after this deployment

DNS `id`/`api` (owner); real Turnstile widget; every content flag OFF until the owner switches it in the ERP
(`go-live-checklist.md` G); the dev stack is stopped — bring it back only after `vijor.sh staging down` (never
both at once on this host); `infra/caddy/host/Caddyfile.current` is now the **pre-cutover** reference, the live file
is `Caddyfile.live-20261108-staging`; the Phase-7 gate's "live Caddyfile = repo copy" check no longer applies here.

## Post-deploy fixes (same day)

- **First `ops backup` failed on the realm export (HTTP 403).** Keycloak's `partial-export?exportClients=true&exportGroupsAndRoles=true`
  also requires `realm-management` `view-clients` and `query-groups`; the `vijor-ops` service account only held
  `view-realm`/`manage-realm` (the dev fallback to the master admin had hidden it). Fixed in the staging realm by hand
  (role mappings **and** client scope mappings, `fullScopeAllowed=false`), then in the repo (`21f6dee`: production
  realm, dev seed, `tools/ops` realm sanitizer and realm checks; 205 ops tests green) and `vijor/keycloak:p7` rebuilt
  with the fixed realm for future first installs. Second backup: `19 items, 647 KB, partial=false`; `ops verify
  --set latest --no-decrypt` 0 errors. The ops daemon runs the nightly backup at 02:00 Panamá (local target).
- **Turnstile real (S17) — 18:25 Panamá.** The owner created the widget for `vijornetworks.com`; `vijor/web:p7-staging` was
  rebuilt with the real site key (`0x4AAAAAAEqyJC4SXujasJqZ`, public) and deployed with `deploy.sh staging p7 --only web`
  + warm-up; the secret went into `.env.staging` from a file the owner left on the host (shredded afterwards) and
  ventas was recreated (`up -d --no-deps ventas`, healthy). The test keys are gone from the served chunks. To rebuild a
  Next image while the staging stack runs on this 3.8 GB host, `build-images.sh` needs `MemAvailable ≥ 1800 MB`: pause
  `tecnico portal mercadeo contabilidad reportes monitoreo gotenberg` (`vijor.sh staging stop …`), build, `start` them
  and wait for health (script pattern `/tmp/run-webstaging-3.sh`; ≈ 7 min, public site and ERP stay up).
- DNS: `id` created by the owner at ≈ 18:10 Panamá, certificate obtained on the first Caddy reload; `api` still absent
  at 18:30 (webhooks only, every adapter simulated — not blocking).
- **18:45 Panamá — ERP home and sidebar by module** (owner QA feedback: "no lo veo por módulos"). `apps/erp` now has
  `lib/modules.ts` (modules, pages, role gates), a grouped `ModuleNav` and a home with one card per module; image
  `vijor/erp:p7` rebuilt with the pause pattern and deployed with `deploy.sh staging p7 --only erp` (healthy, 8 s).
  Typecheck and lint green on the host; the Playwright erp suite could not run (dev stack stopped) — the selectors it
  uses (`aside nav` links "Contabilidad"/"Mercadeo", heading "Pipeline", `helpdesk-stats`) were kept on purpose.
- **19:40 Panamá — phone-first pass** (owner QA from the phone: "botones grandes, sin opciones desplegables"). `@vijor/ui`
  `Select` renders up to 12 options as big radio buttons (longer lists stay native), buttons ≥ 44 px and fields ≥ 48 px
  on small screens; the ERP drops the phone drop-down menu for a header with Inicio/Salir, a module page bar, a fixed
  bottom bar and filters applied on tap. Images erp, tecnico, portal (`:p7`) and web (`:p7-staging`) rebuilt and
  deployed (`deploy.sh staging p7 --only erp,tecnico,portal,web`), all healthy. Phone screenshots before/after in
  OneDrive `Proyectos/vijor-erp/QA-movil-2026-11-08/` (`v2`, `v3`), taken with a throwaway `qa-movil` user deleted
  afterwards. Four erp e2e specs changed from `selectOption` to checking the radio by value — not run yet (dev stack
  stopped); run every Playwright suite in the next dev cycle.
