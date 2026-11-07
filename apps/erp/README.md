# apps/erp — ERP interno

Next.js 15 (App Router) with Keycloak SSO (Auth.js, client `erp`, PKCE). Server components call the modules with the user's access token (`src/lib/api.ts`); mutations are server actions (`src/lib/actions.ts`). No business rule lives here: every number comes from a service.

## Screens (Phase 2)
`/` dashboard (pipeline, contracts, messages) · `/leads` (by stage), `/leads/new`, `/leads/[id]` (data, visit, timeline, stage/owner/notes, **quoter** with live totals from ventas, quotes and contracts) · `/cotizaciones` + detail (send/resend, public link) · `/contratos` (in signature + in force) + detail (legal data, signature evidence, resend link) · `/clientes` + detail (contacts, sites, contracts, cancellation with guarantee) · `/mensajes` (WhatsApp/email log, simulated mode notice) · `/agenda` (visits, free slots, block ranges) · `/catalogo` (plan prices, promise flags, equipment).

## Roles
Keycloak realm roles decide what the services allow (`admin`, `ventas`, `coordinador`, `contador`, `tecnico`); the UI only hides admin-only actions. Dev users: `infra/keycloak/seed-dev-users.sh` (`admin@vijor.test` … password `vijor-dev-2026`).

## Run
```
cp .env.example .env     # AUTH_SECRET (openssl rand -base64 32); the issuer must be the URL the browser uses (port-forward 8080)
pnpm --filter @vijor/erp dev     # http://localhost:3101
pnpm --filter @vijor/erp build && pnpm --filter @vijor/erp start
pnpm --filter @vijor/erp test:e2e   # Playwright: login through Keycloak + lead + quote (needs the services and Keycloak up)
```
