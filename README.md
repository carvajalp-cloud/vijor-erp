# Vijor Networks — ERP modular + sitio público

Modular ERP for an IT services company in Panamá: managed support plans, managed internet, help desk, monitoring, billing and a public site that only promises what the system can measure. Built from scratch as a pnpm/Turborepo monorepo: Next.js 15 apps, NestJS 11 services (one Postgres database each), NATS JetStream events, Keycloak SSO, Garage (S3), Caddy edge.

**Start here:** [`docs/phase-0-proposal.md`](docs/phase-0-proposal.md) (the contract), the ADRs in [`docs/adr/`](docs/adr/), the module/event diagrams in [`docs/diagrams/`](docs/diagrams/), the events catalogue and data model in [`docs/`](docs/), and the working conventions in [`CLAUDE.md`](CLAUDE.md).

## Layout
```
apps/        Next.js front ends: web (public site, 3100) · erp (staff, 3101) · tecnico (technician PWA, 3103)
             · portal (customers, Phase 5)
services/    NestJS modules: catalogo · ventas · clientes · mesa (agenda + help desk) · monitoreo (RMM, backups,
             link monitors) · notificaciones — built; facturacion · contabilidad · mercadeo · reportes — later phases
packages/    config · events (Zod contracts) · service-kit (shared NestJS bootstrap) · sdk · ui
infra/       postgres init · nats streams · keycloak realm · garage · caddy · grafana
tools/       gen-service (scaffold a module) · demo (guided demos per phase) · e2e (Playwright container runner)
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
pnpm e2e && pnpm e2e:erp && pnpm e2e:tecnico   # Playwright in the official container (web, ERP, technician PWA)
```

## Phases
Each phase ends with tests green, the stack healthy, a README per touched module and a guided demo, then waits for the owner's **"aprobado"** (brief §5/§8). Phase 0 = foundations (this repo); Phase 1 = public site + catálogo + leads; Phase 2 = sales pipeline, quotes, e-signature and onboarding; Phase 3 = help desk (single ticket queue, SLA clock, on-site visits), monitoring (RMM, backups, link monitors) and the technician PWA; … Phase 7 = production hardening and go-live.

## Content flags (the golden rule)
The public site shows a promise only when its flag in `catalogo` is `implemented` (`PUT /api/v1/flags/:key`, admin). Flags are **per environment**: in dev `pnpm demo:phase3` switches the Phase-3 promises ON only when the steps that prove them passed in the same run. In staging and production `soporte_whatsapp_ilimitado`, `internet_lo_resolvemos` and `en_sitio_siguiente_dia` go ON only with `WHATSAPP_MODE=real` and `EMAIL_MODE=real` configured and Meta-approved templates for the proactive messages; `internet_lo_resolvemos` only while monitoreo `GET /api/v1/status` lists no `unmonitoredInternetSites`; `respuesta_remota_2h` promises the clock and the breach record only (the SLA credit arrives with billing, Phase 4). The RMM-dependent flags (`monitoreo_antivirus`, `respaldo_nube`, `usuario_adicional_automatico`, `confidencialidad_bitacora`) stay OFF until a real Tactical RMM is verified. Switching a flag in staging or production needs the owner's approval.

No deploy to any server without explicit confirmation. Secrets only in `.env` files (never committed).
