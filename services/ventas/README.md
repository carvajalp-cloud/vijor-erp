# services/ventas

Leads, pipeline, quoter, contracts and the free pre-sale visit (data-model.md § ventas). **Phase 1 ships:** leads from the public site and the free-visit booking (saga with `mesa`). Pipeline, quoter, contract PDF and signature arrive in Phase 2.

## Public API (`/api/v1`, no token — the only paths the public host mounts, ADR-0006)
| Method | Path | Purpose |
|---|---|---|
| POST | `/leads` | a form (`kind`: cobertura, planes, cotizacion, contacto) → lead. Needs `consent: true` and a valid phone or email. |
| GET | `/visit-requests/availability` | free 2-hour slots (Panamá time), from mesa's last `mesa.agenda.cupos` snapshot |
| POST | `/visit-requests` | book a slot → `{ visitRequestId, leadId, token, status: "solicitada" }` |
| GET | `/visit-requests/:id?token=` | status: `solicitada` → `confirmada` (technician, date) or `rechazada` (`nextAvailableAt`) |
| DELETE | `/visit-requests/:id?token=` | the lead cancels (`{ reason? }`) |

Protection (brief §3): honeypot field `website` (bots get a 201 and nothing is stored), Cloudflare Turnstile verified server-side (`TURNSTILE_SECRET`; unset = skipped in dev/test only), `@nestjs/throttler` (`THROTTLE_LIMIT`/min/IP), Zod on everything, audit rows.

## Internal API (Keycloak roles `admin`, `ventas`)
`GET /leads?stage&limit`, `GET /leads/:id` (timeline + visit requests).

## Events
Publishes `ventas.lead.creado.v1`, `ventas.visita.solicitada.v1`, `ventas.visita.cancelada.v1`. Consumes `mesa.visita.confirmada.v1`, `mesa.visita.rechazada.v1` (visit request status, lead stage `visita`) and `mesa.agenda.cupos.v1` (read model `slot_rm`).

## Rules (`src/domain/lead.ts`, tested)
Panamá phone normalisation to E.164 (+507 mobiles/landlines, international), spam heuristics (honeypot, link-stuffed messages), form → need/channel mapping, attribution whitelist.

## Run
```
cp .env.example .env
pnpm --filter @vijor/ventas db:generate
pnpm --filter @vijor/ventas dev     # http://localhost:3011/api/v1/docs
pnpm --filter @vijor/ventas test
```
