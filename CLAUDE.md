# Vijor Networks ERP — working conventions

Read `docs/phase-0-proposal.md` and the ADRs in `docs/adr/` first; they are the contract. This file is the short operating manual and is kept current at every phase.

## Language
- Code, identifiers, commits, technical docs: **English**.
- Anything a person reads in the product (UI copy, emails, WhatsApp, PDFs): **Spanish of Panamá, "tú"**, no technical acronyms on public pages. Copy lives in `apps/*/messages/es-PA.json`, never hard-coded in components.

## Layout
- `apps/*` Next.js 15 front ends · `services/*` NestJS 11 modules (one database each) · `packages/*` shared code · `infra/*` runtime config · `tools/*` scripts.
- A service **never imports another service or app**; only `@vijor/*` packages. Enforced by eslint (`import/no-restricted-paths`). Modules talk through NATS events (ADR-0003) and read others' data only from their own read models (ADR-0004).
- Inside a service: `src/domain` (pure rules, no I/O, unit-tested) → `src/application` (use cases) → `src/infrastructure` (Drizzle, NATS, HTTP clients) → `src/http` (controllers, Zod DTOs) → `src/events` (consumers). Dependencies point inward.

## Events
- Contracts only in `packages/events` (Zod). Subject `<module>.<entity>.<event>.v<N>`; stream `VIJOR_<MODULE>`.
- Producers write to `outbox` in the same transaction; consumers insert into `inbox` first (idempotent). Never publish from a controller directly.
- Breaking payload change = new version `.vN+1`; keep the old one for one release.

## Data
- Drizzle ORM; schema in `src/infrastructure/db/schema.ts`; migrations generated with `pnpm --filter <svc> db:generate` and committed under `services/<svc>/drizzle/`; applied on boot (advisory lock).
- Every table: `tenant_id`, `created_at`, `updated_at` (+ `created_by/updated_by` on mutable rows). Money = `numeric(12,2)` + currency; arithmetic only in `domain/` with `decimal.js`.

## Running things
- **Everything runs on the server `20.1.179.127`** (ADR-0008): repo at `/data/vijor-erp` (symlink `~/vijor-erp`), VS Code Remote-SSH, user `vilmai`. The PC is a thin client.
- Toolchain on the server (nothing global beyond what was there): Node 22 via nvm (`.nvmrc`), `corepack pnpm` (aliased as `pnpm` below), Docker 29 + Compose. Over non-interactive SSH, prefix `export PATH="$HOME/.nvm/versions/node/v22.23.1/bin:$PATH"`.
- `pnpm install` → `pnpm stack:up` (profiles core+auth+pdf; **never `edge` on the server** — the host Caddy serves the holding page and is the only edge) → `pnpm --filter @vijor/<svc> dev`.
- Reach dev ports through VS Code port forwarding: Postgres 5432, NATS 4222/8222, Redis 6379, Garage S3 3900 / admin 3903, Keycloak 8080, Gotenberg 3005, apps 3100–3103, Grafana 3200 (obs profile, on demand only — RAM).
- Secrets only in `.env` files (ignored, mode 600) — each service documents its variables in `.env.example`. Line endings LF (`.gitattributes`).

## Phase 1 specifics (apps/web)
- Public copy only in `apps/web/messages/es-PA.json`; promise blocks only through `components/promise.tsx` (`IfFlag` / `flagOn`) — never hard-code a promise.
- The site talks to `catalogo` and `ventas` server-side only (`src/lib/*.ts`, route handlers under `src/app/api`); responses are validated with Zod.
- Booking = saga: web → ventas `POST /visit-requests` → `ventas.visita.solicitada` → mesa reserves → `mesa.visita.confirmada` → ventas; availability comes from ventas' `slot_rm` fed by `mesa.agenda.cupos`.
- Services: catalogo 3010 · ventas 3011 · mesa 3013 · web 3100. e2e + Lighthouse run in the Playwright container (`pnpm e2e`, `pnpm lighthouse`).

## Phase 2 specifics (ventas, clientes, notificaciones, apps/erp)
- Read models are fed by events only (`ventas` ← `catalogo.*`, `notificaciones` ← `ventas.lead.*` / `clientes.cuenta.creada`); `POST /api/v1/admin/republish` in catalogo (or its seed) rebuilds them. Never call another service's API to "fetch" data.
- Money paths: `services/ventas/src/domain/quote.ts` is the only place that computes a quote; PDFs are HTML in `src/infrastructure/pdf/*.html.ts` → Gotenberg → Garage bucket `contratos`.
- Outbound messages are queued in a `messages` row inside the consumer's transaction and sent by the dispatcher after commit; adapters honour `WHATSAPP_MODE` / `EMAIL_MODE` (`simulated` outside prod until credentials exist).
- Onboarding is `clientes` consuming `ventas.contrato.firmado`; portal users are created through the kit's `KeycloakAdminClient` (`KEYCLOAK_ADMIN_MODE=simulated` in tests).
- apps/erp: server components + server actions call services with the session token (`src/lib/api.ts`, `src/lib/actions.ts`); no business rules in the UI. Ports: clientes 3012 · notificaciones 3015 · erp 3101.
- Scheduled work goes through `JobsService` (BullMQ): `define` the handler, then `schedule`/`every`; handlers are idempotent.
- Keycloak: after any realm import run `bash infra/keycloak/seed-dev-users.sh` (client scope `vijor-account`, service-account scope mappings for `clientes-service`, user-profile attribute `accountId`, dev users); see `infra/keycloak/README.md` for the traps (built-in scopes, `fullScopeAllowed`, PUT = replace).

## Testing
- `pnpm test` (Vitest unit + Supertest API) must be green before any commit on a phase branch; `pnpm test:e2e` (Playwright) before a phase is declared done.
- Business rules (SLA, prices, discounts, proration, guarantee, visits) live in `domain/` with ≥ 90 % line coverage.

## Git
- Conventional Commits (`feat(mesa): …`, `fix(facturacion): …`, `chore(infra): …`); small commits; one branch per phase `phase/<n>-<name>`; PR with the phase checklist.
- Never commit `.env`, keys, dumps or generated SDK drift; CI fails on it.

## Phase gates (brief §5/§8)
Each phase ends with tests green, `docker compose up` healthy, a README per touched module and a guided demo (`pnpm demo:phase<N>`), then **waits for the owner's "aprobado"** before the next phase starts. No deploy to any server without explicit confirmation.
