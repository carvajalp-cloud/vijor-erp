# apps/portal — Portal del cliente (Phase 5)

Customer portal of Vijor Networks (CONTRACT §12.1, ADR-0013): tickets, invoices, equipment, Microsoft 365 users, the
access log ("Bitácora de accesos") and the monthly reports. Next.js 15 (App Router), port **3102**, Keycloak client
`portal`, cookies `portal.*`. Every text a customer reads is in `messages/es-PA.json` (Spanish of Panamá, "tú").

## Security model (BFF)
- The browser talks only to this app. Server components and route handlers under `src/app/api/*` call the services
  with the session's access token (`src/lib/api.ts`); the browser never holds a token or a service URL
  (`GET /api/auth/session` is answered without tokens, `src/lib/auth-guards.ts`).
- The account is never chosen by the portal: every service takes it from the token (`@PortalAccount()`: role `cliente` +
  `accountId` claim, no staff role, `azp portal`) and answers **404** for another account's id. Bodies sent to the
  route handlers are `.strict()` Zod schemas (an `accountId` in a body is a 400).
- Middleware (`routeDecision`, pure and unit-tested): `/login`, `/sin-acceso`, `/api/auth/*` pass; `/api/*` without a
  usable session → 401 JSON `session_expired` (never a redirect); pages without a session → `/login?callbackUrl=`;
  a user that is not a portal customer (staff, no `accountId`) → `/sin-acceso` (API: 403).
- No route handler path starts with a service module name (`/api/descargas/reportes/[id]`, never `/api/reportes/…`), so
  no Caddy `api_route` can shadow one (§19 B3).
- The tokenized report link `/r/<id>?token=` is an HTML page without session that calls no service and records nothing;
  only its button `/r/<id>/pdf?token=` downloads (reportes records it as the `sistema` download). A wrong or expired
  token → "Este enlace no es válido o ya venció." (§19 M5).

## Pages and route handlers
| Page | Reads |
|---|---|
| `/` Inicio | clientes `/portal/me`, mesa `/portal/tickets?estado=abiertos`, facturacion `/portal/billing` + `/portal/invoices`, mesa `/portal/equipment`, reportes `/portal/reports` |
| `/tickets`, `/tickets/nuevo`, `/tickets/[id]` | mesa `/portal/tickets*` (timeline = messages and status changes only) |
| `/facturas` | facturacion `/portal/invoices`, `/portal/billing` ("Ver y pagar" opens the web's tokenized page) |
| `/equipos` | mesa `/portal/equipment` merged with monitoreo `/portal/monitoring` by `assetId` = `rmmAgentId`, then hostname |
| `/microsoft-365` (menu only when linked) | clientes `/portal/m365` |
| `/bitacora` | reportes `/portal/access-log` (filters Quién/Desde/Hasta, cursor "Cargar más"; sentences in `src/lib/bitacora.ts`) |
| `/reportes` | reportes `/portal/reports` |
| `/login`, `/sin-acceso`, `/r/[id]` | — |

| Route handler | Service |
|---|---|
| `POST /api/tickets` | mesa `POST /portal/tickets` |
| `POST /api/tickets/[id]/mensajes` | mesa `POST /portal/tickets/:id/messages` (409 `ticket_closed`) |
| `GET /api/facturas/[id]/pdf`, `GET /api/notas-credito/[id]/pdf` | facturacion `/portal/invoices/:id/pdf`, `/portal/credit-notes/:id/pdf` |
| `POST /api/medio-de-pago` | facturacion `POST /portal/payment-setups` → `{ url }` (the browser navigates there) |
| `POST /api/microsoft-365/usuarios` (35 s) | clientes `POST /portal/m365/users` (temporary password shown once, never stored) |
| `POST /api/microsoft-365/usuarios/[id]/baja` (45 s) | clientes `POST /portal/m365/users/:id/disable` |
| `GET /api/descargas/reportes/[id]` | reportes `GET /portal/reports/:id/pdf` |
| `GET /r/[id]/pdf?token=` (no session) | reportes `GET /public/reports/:id/pdf?token=` |

Mutations carry a `clientRequestId` generated in the browser and kept across retries of the same submission (mesa's
ledger and clientes' `m365_changes` answer a replay). A 409 `m365_en_proceso` (or a timeout) shows "Estamos aplicando el
cambio. Revisa la lista en unos segundos." and refreshes the list after 5 s.

## Environment (`.env.example`)
`AUTH_SECRET`, `AUTH_URL=http://localhost:3102`, `AUTH_TRUST_HOST=true`, `AUTH_KEYCLOAK_ISSUER`, `AUTH_KEYCLOAK_ID=portal`,
`CLIENTES_URL`, `MESA_URL`, `MONITOREO_URL`, `FACTURACION_URL`, `REPORTES_URL`, `PORTAL_DEV_IDENTITY`.

**Dev identity rule (D5).** The dev services run with `AUTH_DISABLED=true` and ignore bearer tokens. With
`PORTAL_DEV_IDENTITY=true` (dev server only) the portal also sends `x-vijor-dev-user` = base64url JSON
`{ sub, name, email, roles: ["cliente"], accountId, clientId: "portal" }` built from the session (`src/lib/dev-identity.ts`);
the kit honours it only under `AUTH_DISABLED`. Staging and prod never set it. The dev `.env` is created on the server
from `.env.example` with `AUTH_SECRET` generated there and `PORTAL_DEV_IDENTITY=true`, mode 600.

**Keycloak.** Client `portal` (public, PKCE, scope `openid profile email`; the `vijor-account` default scope adds the
`accountId` and `roles` claims). Its redirect URIs must contain `http://localhost:3102/*` in dev (realm imported with the
root `.env` `PORTAL_URL`); checked read-only on 2026-11-07 (`redirectUris`, `webOrigins`, `post.logout.redirect.uris` all
`http://localhost:3102…`), so `infra/keycloak/seed-dev-users.sh` needed no change. Portal users are created by clientes
onboarding (`ensureCustomerUser`) or, in dev, by `POST clientes /dev/fixtures/portal`. On sign-in the portal calls
reportes `POST /portal/sessions` (best effort, 3 s) so the access log shows "… entró al portal".

## Run
```bash
corepack pnpm turbo run build --filter=@vijor/portal --ui=stream   # Next apps one at a time on the dev server
cd apps/portal && corepack pnpm exec next start -p 3102            # never `next dev` on the shared server
```

## Tests
- Unit (`corepack pnpm --filter @vijor/portal test`): `auth-guards` (safe callback, session without tokens, middleware
  `routeDecision`, dev identity header), `bitacora` (every resource, source and app), `format` (Panamá dates, money in
  cents, alias rule, messages, equipment merge), `schemas` (service answers and browser bodies).
- e2e (`bash tools/e2e/run-e2e.sh portal`, Playwright container, base `http://localhost:3102`; needs notificaciones and
  facturacion simulated and clientes `graphMode simulated`; tecnico stopped for RAM): `portal.spec.ts`,
  `isolation.spec.ts`, `session.spec.ts`. Fixtures (`e2e/fixtures.ts`) hold `TEST E2E` in reportes and facturacion first,
  then create accounts A (with a simulated Microsoft 365) and B through clientes `/dev/fixtures/portal` (password
  `E2E_PASSWORD`, default `vijor-dev-2026`), A's invoice (facturacion `/dev/fixtures/billing {accountId}`), a staff ticket
  of B, and both previous-month reports (`/dev/reports/run` at day 1 08:00 PA). Idempotent: reruns reuse them.
