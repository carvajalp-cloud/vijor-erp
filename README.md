# Vijor Networks — ERP modular + sitio público

Modular ERP for an IT services company in Panamá: managed support plans, managed internet, help desk, monitoring, billing and a public site that only promises what the system can measure. Built from scratch as a pnpm/Turborepo monorepo: Next.js 15 apps, NestJS 11 services (one Postgres database each), NATS JetStream events, Keycloak SSO, Garage (S3), Caddy edge.

**Start here:** [`docs/phase-0-proposal.md`](docs/phase-0-proposal.md) (the contract), the ADRs in [`docs/adr/`](docs/adr/), the module/event diagrams in [`docs/diagrams/`](docs/diagrams/), the events catalogue and data model in [`docs/`](docs/), and the working conventions in [`CLAUDE.md`](CLAUDE.md).

## Layout
```
apps/        Next.js front ends (web, erp, portal, tecnico)        — from Phase 1
services/    NestJS modules: catalogo (Phase 0), ventas, clientes, mesa, monitoreo,
             notificaciones, facturacion, contabilidad, mercadeo, reportes
packages/    config · events (Zod contracts) · service-kit (shared NestJS bootstrap) · sdk (Phase 1)
infra/       postgres init · nats streams · keycloak realm · garage · caddy · grafana
tools/       gen-service (scaffold a module) · demo (guided demos per phase)
docs/        proposal, ADRs, diagrams, events catalogue, data model, runbooks
```

## Run (on the dev server — see `docs/runbooks/dev.md`)
```
corepack pnpm install
pnpm stack:up                          # Postgres, NATS, Redis, Garage, Keycloak, Gotenberg — all healthchecks green
pnpm build && pnpm test                # unit + integration (Vitest/Supertest)
pnpm --filter @vijor/catalogo db:seed  # the real catalogue
pnpm --filter @vijor/catalogo dev      # http://localhost:3010/api/v1/docs
pnpm demo:phase0                       # guided demo: public read → admin write → event on JetStream
```

## Phases
Each phase ends with tests green, the stack healthy, a README per touched module and a guided demo, then waits for the owner's **"aprobado"** (brief §5/§8). Phase 0 = foundations (this repo); Phase 1 = public site + catálogo + leads; … Phase 7 = production hardening and go-live.

No deploy to any server without explicit confirmation. Secrets only in `.env` files (never committed).
