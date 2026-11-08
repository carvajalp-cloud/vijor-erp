# Vijor Networks — ERP modular + sitio público

Modular ERP for an IT services company in Panamá: managed support plans, managed internet, help desk, monitoring, billing and a public site that only promises what the system can measure. Built from scratch as a pnpm/Turborepo monorepo: Next.js 15 apps, NestJS 11 services (one Postgres database each), NATS JetStream events, Keycloak SSO, Garage (S3), Caddy edge.

**Start here:** [`docs/phase-0-proposal.md`](docs/phase-0-proposal.md) (the contract), the ADRs in [`docs/adr/`](docs/adr/), the module/event diagrams in [`docs/diagrams/`](docs/diagrams/), the events catalogue and data model in [`docs/`](docs/), and the working conventions in [`CLAUDE.md`](CLAUDE.md).

## Layout
```
apps/        Next.js front ends: web (public site, 3100) · erp (staff, 3101) · portal (customers, 3102)
             · tecnico (technician PWA, 3103)
services/    NestJS modules, all built: catalogo 3010 · ventas 3011 · clientes 3012 · mesa 3013 (agenda + help desk)
             · monitoreo 3014 (RMM, backups, link monitors) · notificaciones 3015 · facturacion 3016 (Phase 4)
             · contabilidad 3017 (journal entries from billing, periods, accountant CSV exports; Phase 6)
             · mercadeo 3018 (sequences, campaigns, consent, attribution; Phase 6) · reportes 3019 (Phase 5)
packages/    config · events (Zod contracts) · service-kit (shared NestJS bootstrap) · sdk · ui
infra/       postgres init · nats streams · keycloak realm · garage · caddy · grafana · compose (staging/production/rehearsal)
             · deploy (consumer-first deploy/rollback) · ops (backup image) · uptime-kuma
tools/       gen-service (scaffold a module) · demo (guided demos per phase) · e2e (Playwright container runner)
             · docker (generated Dockerfiles, image build, compose checks) · ops (backups, restore drills, checks)
docs/        proposal, phase plans, ADRs, diagrams, events catalogue, data model, runbooks
```

## Run (on the dev server — see `docs/runbooks/dev.md`)
```
corepack pnpm install
pnpm stack:up                          # Postgres, NATS, Redis, Garage, Keycloak, Gotenberg — all healthchecks green
pnpm build && pnpm test                # unit + integration (Vitest/Supertest)
pnpm --filter @vijor/catalogo db:seed  # the real catalogue
pnpm --filter @vijor/catalogo dev      # http://localhost:3010/api/v1/docs
pnpm demo:phase0                       # guided demo: public read → admin write → event on JetStream
pnpm demo:phase3                       # help desk + monitoring end to end (runbook §5d; demos 1–2 in §5b–§5c)
pnpm demo:phase4 / demo:phase5 / demo:phase6   # billing · portal + reports · accounting + marketing (runbook §5f–§5h)
pnpm e2e && pnpm e2e:erp && pnpm e2e:tecnico && pnpm e2e:portal   # Playwright in the official container
pnpm images:build && pnpm compose:check && pnpm demo:phase7   # production readiness (runbook §5i) — never a deploy
```

## Phases
Each phase ends with tests green, the stack healthy, a README per touched module and a guided demo, then waits for the owner's **"aprobado"** (brief §5/§8). Phase 0 = foundations (this repo); Phase 1 = public site + catálogo + leads; Phase 2 = sales pipeline, quotes, e-signature and onboarding; Phase 3 = help desk (single ticket queue, SLA clock, on-site visits), monitoring (RMM, backups, link monitors) and the technician PWA; amendment A1 = pricing v2 from the market study; Phase 4 = billing and collections (ADR-0012); Phase 5 = customer portal and monthly reports (ADR-0013); Phase 6 = accounting (automatic, balanced, idempotent entries from billing events with a configurable chart, Panamá-month close, reversal-only corrections, reproducible CSV exports for the accountant) and marketing (follow-up sequences, approved campaigns with consent per address, opt-out by WhatsApp keyword or e-mail link, first/last-touch attribution through contracts and payments; ADR-0014) — Phase 6 adds and switches no content flag; Phase 7 = production **prepared, not deployed** (ADR-0015): 17 images, staging/production compose in two hosting layouts, consumer-first deploy with automatic rollback, the edge as files, age-encrypted backups to Azure Blob with a monthly restore drill, metrics/alerts/dashboards/uptime checks, portal two-step verification (off until the owner switches it), runbooks incl. the vijornetworks.com cutover, and the go-live checklist of every open owner decision ([docs/runbooks/go-live-checklist.md](docs/runbooks/go-live-checklist.md)). **Status (2026-11-08): Phases 0–7 delivered; nothing deployed — the hosting decision and the credentials are the owner's next steps.**

## Content flags (the golden rule)
The public site shows a promise only when its flag in `catalogo` is `implemented` (`PUT /api/v1/flags/:key`, admin). Flags are **per environment**: in dev `pnpm demo:phase3` switches the Phase-3 promises ON only when the steps that prove them passed in the same run. In staging and production `soporte_whatsapp_ilimitado`, `internet_lo_resolvemos` and `en_sitio_siguiente_dia` go ON only with `WHATSAPP_MODE=real` and `EMAIL_MODE=real` configured and Meta-approved templates for the proactive messages; `internet_lo_resolvemos` only while monitoreo `GET /api/v1/status` lists no `unmonitoredInternetSites`; `respuesta_remota_2h` promises the clock and the breach record only (the SLA credit arrives with billing, Phase 4). The RMM-dependent flags (`monitoreo_antivirus`, `respaldo_nube`, `usuario_adicional_automatico`, `confidencialidad_bitacora`) stay OFF until a real Tactical RMM is verified. Switching a flag in staging or production needs the owner's approval.

No deploy to any server without explicit confirmation. Secrets only in `.env` files (never committed).
