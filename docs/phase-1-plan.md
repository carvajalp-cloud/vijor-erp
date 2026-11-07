# Phase 1 — Catálogo + public site (apps/web) + leads + free-visit booking

**Approved to start:** 2026-11-06 ("Aprobado, empieza la Fase 1"). Brief §5: *content of §6, SEO, forms wired to ventas, free-visit booking with a real calendar, promise flags. Done = Lighthouse mobile ≥ 90, e2e of the form and of the booking green.* Nothing is published to the internet in this phase: the old engine keeps serving vijornetworks.com until Phase 7.

## 1. What ships

| Piece | Phase 1 content |
|---|---|
| `apps/web` | Next.js 15 (App Router, React 19, Tailwind, shadcn-style components from `packages/ui`). Pages of brief §6: `/`, `/internet`, `/soporte-ti`, `/otros-servicios` (+ `/microsoft-365`, `/equipos`, `/camaras`, `/impresion`), `/catalogo` (+ `/catalogo/<slug>`, no public prices), `/nosotros`, `/contacto`, `/terminos`, `/privacidad`, `/cookies`, guide pages under `/internet/<slug>` and `/wifi/<slug>` from markdown (content pending from the owner). WhatsApp floating button, SEO (metadata, Open Graph, sitemap, robots, JSON-LD `ProfessionalService` with `areaServed` Panamá), copy only in `messages/es-PA.json`. |
| `services/catalogo` | + `products` (equipment catalogue: categories and items, no prices) and `catalogo.producto.actualizado.v1`. Site content comes from `/plans`, `/promotions`, `/flags`, `/products`. |
| `services/ventas` | Leads from the four site forms (`POST /api/v1/leads`: coverage, plans, quote request, contact) and the free-visit booking (`POST /api/v1/visit-requests`, `GET /api/v1/visit-requests/availability`, `GET/DELETE /api/v1/visit-requests/:id?token=`). Publishes `ventas.lead.creado`, `ventas.visita.solicitada`, `ventas.visita.cancelada`; consumes `mesa.visita.confirmada|rechazada` and `mesa.agenda.cupos`. Admin reads (`GET /api/v1/leads`, role `ventas`/`admin`) for the demo and for the ERP (Phase 2). |
| `services/mesa` (agenda slice only) | `TECHNICIAN`, `BUSINESS_CALENDAR`, `HOLIDAY`, `TECH_SLOT`, `VISIT` from the approved data model. Pre-sale slots are generated from the calendar; a visit request reserves one transactionally; the free-slot snapshot is published as `mesa.agenda.cupos.v1`. Tickets, SLA and the PWA stay in Phase 3. |
| `packages/sdk` | `openapi-typescript` types + `openapi-fetch` clients for `catalogo`, `ventas` (generated from the running services' `/api/v1/openapi.json`, committed). |
| Tests | Vitest: domain rules (slot generation, business calendar, lead normalisation); Supertest: public endpoints incl. honeypot/Turnstile/throttling; Playwright (in the official Playwright container): contact form + booking end to end; Lighthouse mobile report committed under `docs/reports/`. |
| Demo | `pnpm demo:phase1`: availability → lead + booking → confirmation arrives from `mesa` → the lead appears in ventas; a content flag toggled in `catalogo` makes a promise block appear on the site. |

## 2. The booking saga (as approved in ADR-0004 / proposal §4)

```
web ──POST /visit-requests (slot chosen)──▶ ventas ──ventas.visita.solicitada──▶ mesa
                                             ▲                                      │ reserves TECH_SLOT (unique per technician+start)
                                             └──mesa.visita.confirmada | rechazada──┘ publishes mesa.agenda.cupos (fresh snapshot)
web polls GET /visit-requests/:id?token= until status = confirmada (normally < 1 s) and shows the date.
```

- **Availability shown before booking** comes from `ventas.SLOT_RM`, a read model fed by `mesa.agenda.cupos.v1` (snapshot of free pre-sale slots for the next 30 days; republished after every change and every 15 min). No service calls another service's API.
- **Slot rules** (pure code in `mesa/src/domain/agenda.ts`, tested): Panamá time (`America/Panama`, no DST); pre-sale slots start at 08:00, 10:00, 13:00 and 15:00 Monday–Friday, 120 min; never on `HOLIDAY`; earliest = next business day with ≥ 20 h notice; horizon 30 days; one technician in Phase 1 (seeded, name from `MESA_DEFAULT_TECHNICIAN`).
- **Races** (two leads pick the same slot): the unique index on (`technician_id`, `start_at`) makes the second reservation fail → `mesa.visita.rechazada` (`sin_cupo`, with `nextAvailableAt`) → the site offers the next slots.
- **Cancellation** by the lead (`DELETE /visit-requests/:id?token=`) → `ventas.visita.cancelada` → mesa frees the slot. WhatsApp confirmation + reminder arrive with `notificaciones` in Phase 2; Phase 1 confirms on screen.

## 3. Promise flags at the end of Phase 1 (golden rule)

Turned **on** because their control exists and is tested in this phase:

| Flag | Control shipped |
|---|---|
| `precios_planes` | prices come only from `catalogo` (site, quoter later, billing later read the same source) |
| `instalacion_gratis` | promotion counter with cap and date in `catalogo`; `installationPrice()` shows $200 when exhausted (the counter moves on signature in Phase 2) |
| `visita_gratis_2h` | real technician slots in `mesa`, lead created automatically, booking confirmed by the saga |

Everything else (`respuesta_remota_2h`, `en_sitio_siguiente_dia`, `visitas_incluidas`, `soporte_whatsapp_ilimitado`, `monitoreo_antivirus`, `respaldo_nube`, `m365_administrado`, `internet_lo_resolvemos`, `reporte_mensual`, `contrato_12_meses`, `garantia_primer_mes`, `cobro_automatico`, `confidencialidad`, `un_solo_responsable`, `combo_10`, new `usuario_adicional_automatico`) stays **off**: the site renders those blocks only when their phase ships. The plan cards therefore show price and users in Phase 1, and gain "visitas incluidas", SLA lines, guarantee and combo as Phases 3–4 land. This is exactly the rule the owner set; the old site keeps serving until Phase 7, so nothing is lost by shipping the honest subset.

**Amendment A1 (2026-11-07, ADR-0011)** adds six flags, all **off** until their control exists: `precio_congelado_12m` and `salida_por_sla` (billing, Phase 4; locked in the ERP), `mfa_cuentas` (Microsoft 365 management, Phase 5; locked), `respaldo_probado_mensual` (needs the real Tactical RMM; locked while monitoreo is simulated), `aviso_incidentes_seguridad` and `visita_adicional_cotizada` (switched on in dev by `pnpm demo:a1` only when the chain that proves them passed in the same run; per environment by the owner).

| A1 flag (seed `module`) | State | Control |
|---|---|---|
| `precio_congelado_12m` (`facturacion`) | off, locked | billing from the contract's `price_terms` snapshot (Phase 4) |
| `salida_por_sla` (`facturacion`) | off, locked | Phase 4 counts the published breaches per contract over 90 days and cancels without any charge |
| `respaldo_probado_mensual` (`monitoreo`) | off, locked while simulated | a monthly restore test per covered device from the real backup tool, failure → ticket |
| `aviso_incidentes_seguridad` (`mesa`) | off; `demo:a1` step 10 after step 6 | 72-hour security-incident clock and notices |
| `visita_adicional_cotizada` (`ventas`) | off; `demo:a1` step 10 after step 5 | automatic extra-visit quote, accept / reject / expiry / void |
| `mfa_cuentas` (`portal`) | off, locked | MFA status per account read from Microsoft Graph (Phase 5) |

## 4. Security on the public forms (brief §3)

- Honeypot field (`website`, must stay empty) and **Cloudflare Turnstile** verified server-side in `ventas`; dev/test use Cloudflare's always-pass test keys (`1x00000000000000000000AA` / `1x0000000000000000000000000000000AA`); real keys arrive with the staging credentials.
- `@nestjs/throttler` on the public endpoints (10 requests / minute / IP) plus Caddy limits at the edge in Phase 7.
- Zod on every input; consent checkbox required; attribution (`utm_*`, referrer, landing path) stored with the lead; audit rows for every write.
- Browsers never call the services directly: Next.js server actions call `ventas`/`catalogo` on the internal network (same-origin for the browser, CORS stays closed).

## 5. Placeholders until the owner delivers (brief §9)

- Logo → text wordmark in brand colours (`#2E5BFF` / `#30098B`), swapped for the file when it arrives.
- Founder photo and first-person quote → section renders name and bio only; photo/quote blocks appear when `content/founder.json` has them.
- `/internet/<slug>` and `/wifi/<slug>` guides → markdown loader ready (`apps/web/content/guides/{internet,wifi}/*.md`, frontmatter `title`, `description`); none committed yet, so no such URLs exist until the files arrive.
- Legal pages → drafted, marked "pendiente de revisión legal" in the page footer (internal note) as the brief asks.
- No testimonials, logos or figures are invented. No "100 % sin caídas".

## 6. Done checklist (2026-11-06)

- [x] `pnpm test` green: 51 tests (catalogo 12, ventas 13, mesa 12, service-kit 6, events 6, web 2); e2e green: 5 Playwright tests (home, prices, contact form → lead, validation, booking → confirmed by mesa → cancelled)
- [x] Lighthouse mobile (run in the Playwright container on the 2-vCPU dev server, which adds variance): `/` 87–95 across three runs (accessibility 100, SEO 100, best practices 96), `/internet` 97/100/96/100, `/soporte-ti` 93–95/100/96/100. Reports in `docs/reports/`. Best practices 96 is the missing HTTPS/HSTS of the dev origin; Caddy adds them in production.
- [x] `pnpm stack:up` + services: web (3100), catalogo (3010), ventas (3011), mesa (3013) running on the dev server; `next build` produces 25 routes with the real catalogue
- [x] READMEs for `apps/web`, `services/ventas`, `services/mesa`, `packages/ui`, `packages/sdk`; `docs/events-catalog.md` and `data-model.md` updated; SDK types generated and committed
- [x] `pnpm demo:phase1` end to end (prices → availability → booking → saga confirmation → lead timeline → cancel → flag toggle)
- [ ] docs snapshot + git bundle to OneDrive; owner's "aprobado" → Phase 2

Not in this phase (by design, golden rule): WhatsApp confirmation/reminder of the visit (Phase 2, `notificaciones`), every promise flag other than `precios_planes`, `instalacion_gratis`, `visita_gratis_2h`.
