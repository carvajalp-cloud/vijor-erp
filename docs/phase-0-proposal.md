# Vijor Networks ERP — Phase 0 proposal (awaiting approval)

Status: **proposal — no code written yet.** This document, the diagrams, the data model and the ADRs are what §8.1 of the brief asks to see before any implementation. Approve, amend, or reject each item in the checklist at the end.

Read in this order: this file → `diagrams/modules-and-events.md` → `events-catalog.md` → `data-model.md` → `adr/`.

---

## 1. What we are building (one paragraph)

A modular ERP for Vijor Networks, S.A. (Panamá) that sells business internet and fixed-fee managed IT support, designed so that software — not people — drives the customer lifecycle. Ten NestJS services, one Postgres database each, talking **only through NATS JetStream events**; four Next.js front ends (public site, internal ERP, customer portal, technician PWA); Keycloak SSO; Caddy at the edge. The public site is the first module and it only shows a promise once the control that measures it and the automation that fulfils it exist (the "golden rule").

## 2. Repository layout

```
vijor-erp/
├── apps/
│   ├── web/            Next.js 15 — public site (SSG/ISR, SEO). Talks ONLY to catalogo (read) and ventas (leads, visits).
│   ├── erp/            Next.js 15 — internal UI (sales, helpdesk, billing, accounting, marketing, settings).
│   ├── portal/         Next.js 15 — customer portal.
│   └── tecnico/        Next.js 15 PWA — field technicians, offline-first (sync queue).
├── services/           NestJS 11 — one service, one database, one Dockerfile, one README each
│   ├── catalogo/       plans, prices, promotions, discount rules, content flags
│   ├── ventas/         leads, pipeline, quotes, contracts + signature, free visit booking
│   ├── clientes/       source of truth: who is a customer of what (account, active contract, users, SLA)
│   ├── mesa/           tickets, SLA on business hours, visits, check-in/out, equipment inventory, single queue
│   ├── monitoreo/      Tactical RMM integration: alerts→tickets, monthly device count, backups, link monitoring
│   ├── notificaciones/ WhatsApp Cloud API, transactional email, templates, inbox→tickets/leads
│   ├── facturacion/    subscriptions, proration, recurring charge, dunning, suspension, credit notes, e-invoice (PAC)
│   ├── contabilidad/   journal entries from billing events, accountant export
│   ├── mercadeo/       campaigns, sequences, attribution
│   └── reportes/       monthly PDF per customer, dashboards (read models)
├── packages/
│   ├── events/         versioned event contracts (Zod schemas + TS types) — the ONLY shared business vocabulary
│   ├── ui/             shadcn/ui components, Tailwind preset, brand tokens (#2E5BFF, #30098B)
│   ├── config/         eslint, tsconfig, prettier, vitest presets
│   ├── sdk/            typed clients per service, generated from each service's OpenAPI
│   └── service-kit/    (proposed, ADR-0007) shared NestJS bootstrap: env (Zod), health, OTel, Keycloak JWT guard,
│                       outbox relay + inbox idempotency, audit interceptor, Zod pipe — so 10 services stay identical
├── infra/
│   ├── caddy/          Caddyfile.dev / .staging / .prod
│   ├── keycloak/       realm export (clients, roles, mappers)
│   ├── nats/           JetStream stream definitions (one stream per module)
│   ├── grafana/        datasources, dashboards; loki/prometheus/tempo/otel-collector configs
│   ├── postgres/       init: one database + one role per module, least privilege
│   └── backups/        pg_dump per DB + MinIO mirror → Azure Blob; monthly restore drill
├── tools/
│   └── gen-service/    scaffolds services/<name> from the template (ADR-0007)
├── docker-compose.yml  base; compose.dev.yml / compose.staging.yml / compose.prod.yml overlays; profiles for dev
├── .github/workflows/  ci.yml (lint, test, build images → GHCR) · deploy-staging.yml (auto) · deploy-prod.yml (manual approval)
├── docs/               this proposal, ADRs, diagrams, data model, events catalog, runbooks
├── CLAUDE.md           conventions (created in Phase 0 after approval)
├── turbo.json · pnpm-workspace.yaml · package.json · .nvmrc (22) · .env.example
```

Conventions (full version goes to `CLAUDE.md`): code, commits, technical docs in English; UI copy in Panamanian Spanish ("tú"); Conventional Commits; one branch per phase (`phase/0-foundations`); a service never imports another service; the only cross-service imports are `packages/*`.

## 3. Hosts and routing (Caddy)

One host per app, APIs path-routed under each host so browsers stay same-origin (no CORS gymnastics) and the public host exposes the least surface:

| Host | Serves | `/api/<module>/*` exposed on this host |
|---|---|---|
| `vijornetworks.com` | apps/web | `catalogo` (read-only), `ventas` (leads, visit booking) — nothing else |
| `erp.vijornetworks.com` | apps/erp | all ten modules |
| `portal.vijornetworks.com` | apps/portal | `clientes`, `mesa`, `facturacion`, `reportes`, `notificaciones` (customer-scoped) |
| `tecnico.vijornetworks.com` | apps/tecnico | `mesa`, `clientes` (technician-scoped) |
| `id.vijornetworks.com` | Keycloak | — |
| `grafana.vijornetworks.com`, `status.vijornetworks.com` | Grafana, Uptime Kuma | admin only (Keycloak + IP allow-list) |
| `rmm.vijornetworks.com` (+ `mesh.`, `rmm-api.`) | Tactical RMM (its own stack) | — |
| `s3`, NATS, Redis, Postgres | **never published** | internal Docker network only |

Staging mirrors this under `*.staging.vijornetworks.com`. `lajavrac.com`, `vilmia.com` and their subdomains keep the existing 301 to `vijornetworks.com` (untouched). The current static holding page keeps serving `vijornetworks.com` until the Phase 7 cut-over.

## 4. The module map in one glance

Full diagrams in `diagrams/modules-and-events.md`; every event with producer/consumers/payload in `events-catalog.md`.

- **Only events between modules.** No service calls another service's API, ever. Infrastructure (Keycloak Admin API, MinIO, Gotenberg, NATS, Redis) may be called directly.
- **Reads that cross modules become read models** fed by events (e.g. `facturacion` keeps its own copy of "does this account have an active internet contract" from `clientes.contrato.*` events).
- **Multi-step workflows are choreographed sagas** over events, with compensation events (ADR-0004). Example — the free 2-hour visit: `web → ventas` (REST) → `ventas.visita.solicitada` → `mesa` reserves a real technician slot → `mesa.visita.confirmada` → `ventas` marks the lead, `notificaciones` sends the WhatsApp confirmation and schedules the reminder.
- **Idempotent everything**: every consumer and every inbound webhook (RMM, WhatsApp, gateway, PAC) records the event/webhook id in an `inbox` table before acting.

## 5. How each golden-rule promise maps to code (summary of §7 of the brief)

| Promise | Where the control lives | Where the automation lives |
|---|---|---|
| Free 2-h visit | `mesa`: technician slots (capacity) | saga above; `notificaciones` confirm + remind |
| $150/$300/$450, +$15/user (pricing v2 since A1: $150/$375/$550, +$20/user, extra visit $40 — ADR-0011) | `catalogo`: prices; `monitoreo`: monthly device count | `clientes` updates contracted users → `facturacion` adjusts next invoice |
| Free installation with cap | `catalogo`: promotion counter + date | `ventas` consumes the promo on signature → `catalogo.promocion.agotada` → web ISR shows $200 |
| 10% combo | `facturacion` read model of internet contracts | discount applied/removed on `clientes.contrato.activado/cancelado` |
| Remote response in 2 business hours | `mesa`: SLA clock over business calendar (Mon–Fri 08–18, Sat 08–12 remote only, Panamá holidays) | BullMQ delayed jobs escalate at 60/90 min; `mesa.sla.incumplido` → `facturacion` credit |
| On-site next business day | `mesa`: visit takes first slot; check-in/out from the PWA | missing check-in → alert |
| Included visits (1–2/month) | `mesa`: counter per contract | preventive visit auto-booked; extras → `ventas` quote (extras quoted by ventas, done only if accepted (A1)) |
| Unlimited WhatsApp support | `notificaciones` inbox → `mesa` ticket per thread | auto-reply with ticket number; classification |
| Monitoring / antivirus / patches / inventory | `monitoreo` ← Tactical RMM webhooks | critical alert → ticket; patches scheduled; inventory synced |
| Cloud backup | `monitoreo`: backup status per device | failure → ticket; status → monthly report |
| Microsoft 365 managed | `portal` → Microsoft Graph | changes logged as `mesa` tickets |
| Internet down → we handle it | `monitoreo`: link monitors | outage → ticket + customer notice + carrier claim template (claim number, carrier account, > 6 h credit request (A1)) |
| Monthly report to the owner | `reportes` read models | PDF on day 1 (Gotenberg) → `notificaciones` |
| 12-month contract | `ventas`: digital signature; `clientes`: term | 60-day notice; auto-renewal unless cancelled |
| First-month guarantee | `facturacion`: first invoice flagged | cancellation ≤ 30 days → automatic credit note |
| Automatic charge | `facturacion`: gateway adapters | retries; reminders D+3/7/15; suspension with notice; e-invoice via PAC |
| Confidentiality | `ventas`: NDA attached; `monitoreo`: access log | visible in `portal` |
| One responsible party | `mesa`: single queue, single ticket number | every channel ends there |

Each promise ships behind a **content flag** in `catalogo` (`ContentFlag.implemented`); `apps/web` renders the block only when the flag is on. Phase 1 ships with the flags of promises whose controls are not yet built set to `false`.

## 6. Environments

| | dev (server 20.1.179.127, VS Code Remote-SSH) | staging | prod |
|---|---|---|---|
| Compose | `docker-compose.yml` + `compose.dev.yml`, **profiles**: `core` (Postgres, NATS, Redis, Garage), `edge` (Caddy, never on the server), `auth` (Keycloak), `pdf` (Gotenberg), `obs` (Grafana stack) — run only what you work on | `compose.staging.yml`, images from GHCR by commit tag, project `vijor-staging` | `compose.prod.yml`, images pinned by tag, project `vijor` |
| Data | seeded | anonymised copy of prod (restore drill doubles as staging refresh) | real |
| Deploy | — | automatic on `main` | manual approval, one service at a time, health gate, rollback to previous tag |

Node: images on `node:22-alpine`; `.nvmrc` = 22; your PC has Node 24, which runs it fine (`engines: >=22`). pnpm via `corepack pnpm` (ships with Node — **nothing installed globally**, per §8.6).

## 7. Capacity — the one blocking constraint (please decide)

Measured today: the host `20.1.179.127` is **2 vCPU / 3.8 GB RAM**. This stack, at rest, needs roughly:

| Component group | RAM (approx.) |
|---|---|
| Postgres, NATS, Redis, MinIO, Caddy, Gotenberg | 1.0–1.3 GB |
| Keycloak (JVM) | 0.7–1.0 GB |
| Observability (Grafana, Loki, Prometheus, Tempo, OTel collector, Uptime Kuma) | 1.2–1.5 GB |
| 10 NestJS services (~130–180 MB each) | 1.5 GB |
| 4 Next.js apps | 0.8 GB |
| **Production total (without RMM)** | **≈ 5.5–6.5 GB, 4 vCPU recommended** |
| Tactical RMM (own stack: Postgres, MeshCentral, NATS, nginx) | +2–3 GB — Tactical recommends its own VM |
| Staging "identical to production" | ×2 |

**It does not fit on 3.8 GB, not even production alone.** Options (my recommendation first):

1. **Prod host 4 vCPU / 16 GB** (e.g. Azure `B4ms` or `D4s_v5`) running prod + observability; **staging on a second small host 2 vCPU / 8 GB** without the observability stack (identical code and compose, smaller limits); **Tactical RMM on its own 2 vCPU / 4 GB VM**. Cleanest, matches "one module at a time" deploys.
2. One 8 vCPU / 32 GB host running prod + staging + RMM side by side (project names and ports separated). Cheaper to run, single point of failure, noisy neighbour between staging and prod.
3. Keep 3.8 GB and **cut scope**: drop Tempo/Loki in prod (Grafana + Prometheus only), run Keycloak in dev mode, merge small services. Possible for Phase 0–2 development only; not for a production ERP.

Until this is decided, Phases 0–2 run **on the server itself** (owner's decision, ADR-0008) with compose profiles `core` + `auth` + `pdf` only (≈2.6 GB at the dev limits) and the observability profile started on demand — which is exactly why the 3.8 GB limit will bite early and the hosting decision should come before Phase 3, not Phase 7.

## 8. Other things I need from you before Phase 0 starts (checklist)

- [x] **Repository and dev environment location — decided by the owner: the server `20.1.179.127`, not the PC.** Repo at `/data/vijor-erp`, VS Code via Remote-SSH, GitHub `carvajalp-cloud/vijor-erp` as durable copy, `docs/` snapshotted to OneDrive at each approval, host Caddy stays the edge (ADR-0008, amended).
- [ ] **ORM = Drizzle** (ADR-0002). Prisma is the alternative; the ADR explains the trade-off (no query engine binary per service, lighter images, SQL you can read).
- [ ] **`packages/service-kit`** as an addition to the four packages in the brief (ADR-0007). Without it the ten services drift apart.
- [ ] **Event bus layout**: one JetStream stream per module, durable consumer per (consumer, stream), subjects `<module>.<entity>.<event>.v1` (ADR-0003).
- [ ] **Hosting decision** from §7 (option 1, 2 or 3) — needed for Phase 7, not for Phase 0.
- [ ] **DNS** (needed for Phase 7): `erp`, `portal`, `tecnico`, `id`, `grafana`, `status`, `rmm`/`mesh`/`rmm-api`, and `*.staging` under `vijornetworks.com`.
- [ ] **Single tenant id** for now: `vijor` (every table carries `tenant_id`).
- [ ] **ITBMS** 7 % on invoices by default (configurable in `catalogo` per plan).
- [ ] **SLA credit amount** for breaches (brief says "automatic credit" without a figure): proposal — 10 % of that month's support fee per breached ticket, capped at 100 %. Parameter in `catalogo.DiscountRule`.

## 9. What "done" means for Phase 0 (after your approval)

1. Monorepo scaffolded (pnpm + Turborepo, TS strict, eslint/prettier/vitest presets).
2. `docker compose --profile core --profile auth --profile pdf up` → Postgres (10 databases, 10 roles), NATS JetStream (10 streams), Redis, MinIO (buckets), Keycloak (realm `vijor` imported: clients `erp`, `portal`, `tecnico`; roles `admin, ventas, tecnico, coordinador, contador, cliente`), Caddy (dev hosts), Gotenberg, Grafana stack under `obs` — **all healthchecks green**.
3. `packages/events` with the Phase-0/1 events (catalogo.*, ventas.lead.*, ventas.visita.*, mesa.visita.*, notificaciones.mensaje.*) as Zod schemas + an envelope.
4. `packages/service-kit` + `tools/gen-service`; `services/catalogo` generated from it as the reference service: health, OTel, JWT guard, outbox relay, inbox, audit, Drizzle migrations — with Vitest + Supertest proving the kit.
5. CI: lint + test + build one image for `catalogo` → GHCR, on every push.
6. `CLAUDE.md`, ADRs 0001–0008 accepted, `docs/runbooks/dev.md` (how to run and test every module).
7. Guided demo: `pnpm demo:phase0` boots the stack, publishes a `catalogo.plan.actualizado` event and shows it consumed by a probe, and opens Grafana with the trace.

### Amendments made during Phase 0 (after the 2026-11-06 approval)

- **Object storage: Garage instead of MinIO** (ADR-0009). On the first `docker compose up` the pulls failed: `minio/minio` and `minio/mc` no longer exist on Docker Hub and `quay.io/minio/minio` answers 401 — MinIO stopped publishing community images in 2025. Garage (`dxflrs/garage:v2.1.0`) is S3-compatible, lighter (~50 MB RAM) and pinned; application code only uses the S3 API, so a later swap is a compose change. Read `MinIO` as `Garage` wherever this document and the diagrams say it. **Please confirm or veto at the Phase 0 gate.**
- **Keycloak on Postgres in dev too** (database `keycloak` from `infra/postgres/init`), instead of the dev-mode H2 file: one less difference between dev and staging/prod.
- **Repository and toolchain on the server** `20.1.179.127` (`/data/vijor-erp`), not on the PC (ADR-0008 amended).

### Amendment A1 (market study, approved by the owner on 2026-11-07; built after Phase 3)

- **Prices v2** (ADR-0011): Negocio $375, Empresa $550, extra user $20/month, extra on-site visit $40 (one-time,
  quoted automatically, done only if the customer accepts it before the visit); Básico $150, Conecta $79/site,
  combo −10 %, installation $200 after the capped promotion and ITBMS 7 % unchanged. Included visits 1/1/2 were
  applied in Phase 3; the preventive visit counts as one of them. Prices are versions in `plan_prices` /
  `addon_prices`, and every contract freezes its own (`price_terms`).
- **Conecta = managed link** (no internet resale): the customer contracts and pays its ISP; Vijor manages the
  equipment in comodato, monitors the link and claims before the ISP under an express mandate, including a
  prorated-credit request for outages over 6 hours (ADR-0011).
- **Contract template 2026-11-A1** (pending the owner's lawyer): early termination only as a prorated waived
  installation and on the date the customer chooses, informed automatic renewal with a 60-day notice and a free
  exit, penalty-free exit after repeated SLA breaches, price frozen for the term, no unilateral modification and
  no liability limitation (Ley 45 arts. 74 and 77), data-processing annex (Ley 81 / DE 285 arts. 47–49),
  remote-access authorization (Ley 478 de 2025). Signatures are "firma electrónica simple" with complete evidence
  (document, role, three declarations, verified phone, two SHA-256, IP, browser, validated code) and the signed
  copy is sent to the customer.
- **Operations**: security-incident tickets with an immediate notice and a 72-hour clock; carrier claim number,
  carrier account and credit request; KPI capture and the breach record; extra visits quoted by ventas.
- **New promise flags, OFF until their controls exist**: `precio_congelado_12m`, `salida_por_sla`,
  `respaldo_probado_mensual`, `mfa_cuentas` (locked), `aviso_incidentes_seguridad` and `visita_adicional_cotizada`
  (switched by `pnpm demo:a1` when proven).
- Not approved and therefore not built: managed server, extra site, Protección+, 4G failover, month-to-month,
  vertical pages, renaming the free visit. Phase-4 notes: PAC, collection costs, never invoice the carrier, bill
  from the contract snapshot (rules P1–P6 of the A1 contract).
- Before the first real signature: lawyer review, password manager, real Tactical RMM with session audit, named
  subprocessors, WhatsApp templates or real e-mail.

### Phase 4 delivered (billing and collections, 2026-11-07; ADR-0012, `docs/phase-4-plan.md`)

Checklist note, not an amendment: nothing approved in this proposal changes. `services/facturacion` (port 3016) bills
from each contract's signed snapshot (never the catalogue, never the carrier's service), with the combo, the
installation promotion, counted users, accepted extra visits, SLA credits, the first-month guarantee, early
termination, retries, reminders 3/7/15, suspension with a notice on both channels, and simulated gateway (Yappy, card,
ACH) and PAC adapters behind real interfaces. The §8 checklist item on the SLA credit (10 % of the month's support
fee per breached ticket, cap 100 %) is implemented as proposed. The owner decisions in force by default (O1–O13), the lawyer items (L1–L5) and the flags
are listed in the Phase-4 plan; real providers and their credentials remain for the credentials phase.

### Phase 5 delivered (customer portal and reports, 2026-11-07; ADR-0013, `docs/phase-5-plan.md`)

Checklist note, not an amendment. `apps/portal` (port 3102) is a server-side portal for customers (tickets, invoices
with "Ver y pagar" and the payment-method page, equipment, Microsoft 365 users, bitácora, monthly reports); each
service answers only the signed-in customer's own account (proved per service). `services/reportes` (port 3019) keeps
event-fed read models, the access log (two years) and the monthly report of the previous month, generated on day 1 at
08:00 Panamá, stored in Garage and sent by WhatsApp and e-mail with a 45-day link, once per account and month.
Microsoft 365 altas/bajas run in `clientes` behind a Microsoft Graph adapter (simulated until credentials exist; the
temporary password is shown once and never stored). One deviation from the Phase-0 map: Microsoft 365 lives in
clientes instead of portal + mesa (mesa receives a ticket for every change), and the portal host proxies no service
route (ADR-0013 supersedes ADR-0006 there). `reporte_mensual` goes ON in dev only through `pnpm demo:phase5`;
`m365_administrado`, `confidencialidad_bitacora` and `mfa_cuentas` stay OFF. Portal two-step verification is planned
for Phase 7. Owner decisions O1–O10, lawyer items L1–L3 and the flags are listed in the Phase-5 plan.

### Phase 7 delivered (production prepared, not deployed, 2026-11-08; ADR-0015, `docs/phase-7-plan.md`)

Checklist note, not an amendment. Because the hosting decision of §7 is still open, Phase 7 prepares production and
proves it on the development server without deploying anything: no change to the host Caddy that serves the holding
page and the redirects, no DNS change, no Azure resource, no new server; `vijornetworks.com` keeps being served by the
current engine and `lajavrac.com` keeps its 301 until the owner runs the cutover runbook. Delivered: 17 production
images (generated service/app Dockerfiles, edge, Keycloak, ops), compose for staging and production in the two hosting
layouts of §7 (own host recommended; behind today's host as fallback), a consumer-first deploy script with automatic
rollback, the edge configuration as files, encrypted backups with a monthly automatic restore test (local or Azure
Blob), metrics, 25 alerts by WhatsApp and e-mail, dashboards and uptime checks, portal two-step verification behind
`PORTAL_MFA_ENFORCED` (off until the owner switches it), the production Keycloak realm, eleven runbooks, the secret
inventory and the go-live checklist. Deviations from this proposal: ADR-0015 supersedes ADR-0006 for the app hosts (no
service route on any public host; only webhooks on `api.`); `mfa_cuentas` stays without control (its copy promises MFA
on the customer's Microsoft 365 accounts, whose Graph report is not built; portal MFA is its prerequisite only). No
event, migration or flag was added or switched.

Rough effort (one engineer, your approvals in between): Phase 0 ≈ 1 week · Phase 1 ≈ 2–3 weeks · Phase 2 ≈ 3–4 weeks · Phase 3 ≈ 4–5 weeks · Phase 4 ≈ 3–4 weeks · Phase 5 ≈ 2–3 weeks · Phase 6 ≈ 2–3 weeks · Phase 7 ≈ 1–2 weeks. This is a multi-month programme; the first visible result is the public site at the end of Phase 1.
