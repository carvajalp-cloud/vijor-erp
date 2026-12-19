---
paths:
  - "apps/web/**"
  - "tools/e2e/run-web-cf.sh"
  - "services/catalogo/src/**/site-rebuild*"
---
# Sitio público vijornetworks.com (apps/web).

Movido tal cual desde el CLAUDE.md anterior (19-12-2026). Texto técnico en inglés. **Histórico**: menciona el servidor de Azure, el WSL y «staging/prod no desplegados»; si algo choca con `CLAUDE.md` o con `/desplegar`, mandan esos.

## Phase 1 specifics (apps/web)
- Public copy only in `apps/web/messages/es-PA.json`; promise blocks only through `components/promise.tsx` (`IfFlag` / `flagOn`) — never hard-code a promise.
- The site talks to `catalogo` and `ventas` server-side only (`src/lib/*.ts`, route handlers under `src/app/api`); responses are validated with Zod.
- Booking = saga: web → ventas `POST /visit-requests` → `ventas.visita.solicitada` → mesa reserves → `mesa.visita.confirmada` → ventas; availability comes from ventas' `slot_rm` fed by `mesa.agenda.cupos`.
- Services: catalogo 3010 · ventas 3011 · mesa 3013 · web 3100. e2e + Lighthouse run in the Playwright container (`pnpm e2e`, `pnpm lighthouse`).

## Phase 13 specifics (web on Cloudflare Workers; `apps/web/README.md`, `docs/runbooks/cutover-cloudflare.md`)
- apps/web runs on Cloudflare Workers (OpenNext 1.21, wrangler 4.173, both local devDeps; nothing global). It calls no ERP service at run time: the catalogue is a build-time snapshot (`scripts/catalog-snapshot.mjs` → `src/generated/catalog-snapshot.json`, gitignored; a failed fetch fails the build), no ISR, no `revalidate`. catalogo's `SiteRebuildLoop` (table `site_rebuilds`, advisory lock 7013013) POSTs `SITE_DEPLOY_HOOK_URL` (Workers Builds deploy hook, a secret: never log it) 2 min after the last `catalogo.*` outbox event, at most one per 5 min, and at promotion boundaries.
- `/api/leads` verifies Turnstile in the Worker and relays to `https://api.<apex>/leads` (Caddy allow-list → ventas `POST /api/v1/site/leads`, @Public) signed `X-Vijor-Signature: t=,v1=` HMAC-SHA256 over `"<t>.<raw body>"` (300 s) with `X-Vijor-Delivery` (uuid, idempotent through `webhook_inbox` source `site_leads`). Worker `LEADS_HMAC_SECRET` = ventas `SITE_LEADS_HMAC_SECRET`. ERP down/slow (8 s) → 503 `fallback: "whatsapp"`. Change the vector in `apps/web/src/lib/lead-relay.test.ts` and `services/ventas/src/domain/site-lead.test.ts` together.
- The tokenized pages (`/cotizacion`, `/firma`, `/factura`, `/cobro-automatico`, `/agenda/[id]`) and their handlers live in apps/portal `(documentos)` (public through `isPublicDocument()` in `route-decision.ts`); the site 301s pages / 308s handlers to `PORTAL_URL`. `/agenda` is retired (301 → `/cotizar`).
- Secrets go only through `wrangler secret put`, never in `wrangler.jsonc`. The top-level config carries the Custom Domains: its first deploy is the DNS cutover; `wrangler deploy --env check` publishes a workers.dev copy only. The vijor/web Docker image is not built from Phase 13 on.
- Tests: `bash tools/e2e/run-web-cf.sh [--no-build]` (Worker preview + mock ERP, 9 tests), `bash tools/e2e/run-portal-docs.sh` (8), demo `pnpm demo:phase13`. Both runners and the demo take the build lock themselves only if wrapped: `flock -o /tmp/vijor-build.lock …`.
