# Vijor Networks — ERP modular + sitio público

Modular ERP for an IT services company in Panamá: managed support plans, managed internet links, help desk, billing, accounting, marketing, customer portal and a public site that only promises what the system can measure. Built from scratch as a pnpm/Turborepo monorepo: Next.js 15 apps, NestJS 11 services (one Postgres database each), NATS JetStream events, Keycloak SSO, Garage (S3), Caddy edge.

**Start here:** [`docs/phase-0-proposal.md`](docs/phase-0-proposal.md) (the contract), the ADRs in [`docs/adr/`](docs/adr/), the module/event diagrams in [`docs/diagrams/`](docs/diagrams/), the events catalogue and data model in [`docs/`](docs/), and the working conventions in [`CLAUDE.md`](CLAUDE.md).

## Layout
```
apps/        Next.js front ends: web (public site, 3100) · erp (staff, 3101) · portal (customers, 3102)
             · tecnico (technician PWA, 3103)
services/    NestJS modules, all built: catalogo 3010 · ventas 3011 · clientes 3012 · mesa 3013 (agenda + help desk)
             · integraciones 3014 (Vijor NetOps integration: signed webhook, customer sync, controls; Phase 8)
             · notificaciones 3015 · facturacion 3016 (Phase 4)
             · contabilidad 3017 (journal entries from billing, periods, accountant CSV exports; Phase 6)
             · mercadeo 3018 (sequences, campaigns, consent, attribution; Phase 6) · reportes 3019 (Phase 5)
packages/    config · events (Zod contracts) · service-kit (shared NestJS bootstrap) · sdk · ui
infra/       postgres init · nats streams · keycloak realm · garage · caddy · grafana · compose (staging/production/rehearsal)
             · deploy (consumer-first deploy/rollback) · ops (backup image) · uptime-kuma
tools/       gen-service (scaffold a module) · demo (guided demos per phase) · e2e (Playwright container runner)
             · docker (generated Dockerfiles, image build, compose checks) · ops (backups, restore drills, checks)
docs/        proposal, phase plans, ADRs, diagrams, events catalogue, data model, runbooks
```

## Run (in the WSL distro `vijor-erp` since Phase 8 — see `docs/runbooks/dev.md` §5j)
```
corepack pnpm install
pnpm stack:up                          # Postgres, NATS, Redis, Garage, Keycloak, Gotenberg — all healthchecks green
pnpm build && pnpm test                # unit + integration (Vitest/Supertest)
pnpm --filter @vijor/catalogo db:seed  # the real catalogue
pnpm --filter @vijor/catalogo dev      # http://localhost:3010/api/v1/docs
pnpm demo:phase0                       # guided demo: public read → admin write → event on JetStream
pnpm demo:phase3                       # help desk + technical notices end to end (runbook §5d; demos 1–2 in §5b–§5c)
pnpm demo:phase4 / demo:phase5 / demo:phase6   # billing · portal + reports · accounting + marketing (runbook §5f–§5h)
pnpm e2e && pnpm e2e:erp && pnpm e2e:tecnico && pnpm e2e:portal   # Playwright in the official container
pnpm images:build && pnpm compose:check && pnpm demo:phase7   # production readiness (runbook §5i) — never a deploy
pnpm demo:phase8                       # ERP puro: monitoring retired, Vijor NetOps through integraciones (runbook §5j)
```

## Phases
Each phase ends with tests green, the stack healthy, a README per touched module and a guided demo, then waits for the owner's **"aprobado"** (brief §5/§8). Phase 0 = foundations (this repo); Phase 1 = public site + catálogo + leads; Phase 2 = sales pipeline, quotes, e-signature and onboarding; Phase 3 = help desk (single ticket queue, SLA clock, on-site visits), monitoring (RMM, backups, link monitors) and the technician PWA; amendment A1 = pricing v2 from the market study; Phase 4 = billing and collections (ADR-0012); Phase 5 = customer portal and monthly reports (ADR-0013); Phase 6 = accounting (automatic, balanced, idempotent entries from billing events with a configurable chart, Panamá-month close, reversal-only corrections, reproducible CSV exports for the accountant) and marketing (follow-up sequences, approved campaigns with consent per address, opt-out by WhatsApp keyword or e-mail link, first/last-touch attribution through contracts and payments; ADR-0014) — Phase 6 adds and switches no content flag; Phase 7 = production **prepared, not deployed** (ADR-0015): 17 images, staging/production compose in two hosting layouts, consumer-first deploy with automatic rollback, the edge as files, age-encrypted backups to Azure Blob with a monthly restore drill, metrics/alerts/dashboards/uptime checks, portal two-step verification (off until the owner switches it), runbooks incl. the vijornetworks.com cutover, and the go-live checklist of every open owner decision ([docs/runbooks/go-live-checklist.md](docs/runbooks/go-live-checklist.md)). Phase 8 = **ERP puro** (ADR-0016, owner decision of 2026-11-10): the technical monitoring (Tactical RMM, link probes, backups, technical inventory, carrier claims and the customer's technical notices) left the ERP for **Vijor NetOps**, the owner's network-operations product with its own WhatsApp number; the monitoring service was deleted and `services/integraciones` is the single, HMAC-signed boundary to NetOps (tickets into the single queue, monthly usage → counted users on the device count, remote-session audit → access log, technical report link in the now commercial monthly report, NetOps controls → content-flag locks); no flag switched ON. **Status (2026-11-10): Phases 0–7 delivered, Phase 8 in its gate; nothing deployed — the hosting decision, the credentials and Vijor NetOps going live are the owner's next steps.**

## Content flags (the golden rule)
The public site shows a promise only when its flag in `catalogo` is `implemented` (`PUT /api/v1/flags/:key`, admin). Flags are **per environment**: in dev `pnpm demo:phase3` switches the Phase-3 promises ON only when the steps that prove them passed in the same run. In staging and production `soporte_whatsapp_ilimitado`, `internet_lo_resolvemos` and `en_sitio_siguiente_dia` go ON only with `WHATSAPP_MODE=real` and `EMAIL_MODE=real` configured and Meta-approved templates for the proactive messages; `respuesta_remota_2h` promises the clock and the breach record only (the SLA credit arrives with billing, Phase 4). Since Phase 8 the promises whose control is technical (`monitoreo_antivirus`, `respaldo_nube`, `respaldo_probado_mensual`, `internet_lo_resolvemos`, `confidencialidad_bitacora`, `usuario_adicional_automatico`, and the technical part of `reporte_mensual`) stay OFF until **Vijor NetOps** reports each control as active and real through integraciones `GET /api/v1/controls` (the ERP locks their switch otherwise). Switching a flag in staging or production needs the owner's approval.

No deploy to any server without explicit confirmation. Secrets only in `.env` files (never committed).
