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

## Portal MFA (Phase 7, CONTRACT D25, F6, §13.3, §16)
`PORTAL_MFA_ENFORCED` (default `false`; the same variable every service reads in the kit's `portalAccountOf`) is read
from `process.env` at run time (`mfaEnforced()` in `src/lib/route-decision.ts`), never inlined at build time, so the
same image serves both values.
- **Off (default, dev):** nothing changes — no `acr_values`, no check, password only (Keycloak's portal client has
  `default.acr.values` = `pwd`); the login page renders exactly as in Phase 6.
- **On:** every sign-in asks Keycloak for `acr_values=mfa` (`authorizationParams()` in `src/auth.ts` and the login
  page's `signIn`), so the flow `portal browser` adds the OTP step (level 2; the first time Keycloak shows the QR code
  and the manual key). The `jwt` callback keeps the access token's `acr` at sign-in and after every refresh;
  `session.acr` is server-only (dropped from `GET /api/auth/session` like the token) and travels in the dev identity
  header. The middleware (`routeDecision(…, { mfaEnforced })`) sends a customer session whose `acr` is not `mfa` to
  `/login?mfa=1&callbackUrl=…` (pages) or answers 401 `{ code: "mfa_requerido", message, status, detail, errors }`
  (`mfaRequired()` in `src/lib/problem.ts`; `/api/*`); login and access checks come first. The `(portal)` layout
  repeats the check with `requireMfa(session)` (defence in depth). The login page shows `login.mfaAviso`,
  `login.mfaPrimeraVez`, `login.mfaAyuda` and, with `?mfa=1`, `login.mfaRequerida`; a signed-in customer without
  `acr=mfa` stays on it and steps up (Keycloak keeps the password session and asks only for the code).
- Switching it on in an environment: set `PORTAL_MFA_ENFORCED=true` on the portal **and** every service (the services
  then refuse portal tokens without `acr=mfa` with 403 `mfa_requerido`), restart them; smoke: `/login` shows the MFA
  notice. The owner switches it in production (go-live checklist); it stays `false` in dev.

## Pages and route handlers
| Page | Reads |
|---|---|
| `/` Inicio | clientes `/portal/me`, mesa `/portal/tickets?estado=abiertos`, facturacion `/portal/billing` + `/portal/invoices`, mesa `/portal/equipment`, reportes `/portal/reports` |
| `/tickets`, `/tickets/nuevo`, `/tickets/[id]` | mesa `/portal/tickets*` (timeline = messages and status changes only) |
| `/facturas` | facturacion `/portal/invoices`, `/portal/billing` ("Ver y pagar" opens the web's tokenized page) |
| `/equipos` | mesa `/portal/equipment` only (Phase 8: the register — Equipo, Tipo, Sistema, Sede, Estado; live state, backups and links are Vijor NetOps's, ADR-0016) |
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

## Message preferences (Phase 6, CONTRACT D25, F7, §5.5, §13.2)
Every mercadeo e-mail ends with `PORTAL_URL/preferencias/<token>` and carries
`List-Unsubscribe: <PORTAL_URL/api/preferencias/<token>>` + `List-Unsubscribe-Post: List-Unsubscribe=One-Click`.
Both routes are public: they sit outside the middleware matcher
(`/((?!_next/|favicon.ico|r/|preferencias/|api/preferencias/).*)`; `src/lib/route-decision.ts` unchanged), read no
session and set no cookie.

| Route | Behaviour |
|---|---|
| `/preferencias/[token]` (page) | token `/^[0-9a-f]{48}$/` checked first; mercadeo `GET /public/preferences/:token` server-side (`src/lib/mercadeo.ts`, Zod, 5 s); shows the masked address and a "Confirmar" form (POST — a link scanner's GET never unsubscribes); `?listo=1` → done text, already `baja` → "Ya no recibes…", unknown token → invalid text (never `/login`), mercadeo down → error text |
| `POST /api/preferencias/[token]` | mercadeo `POST /public/preferences/:token/opt-out` (idempotent); form → 303 `/preferencias/<token>?listo=1` (`?error=1` on failure); RFC 8058 body `List-Unsubscribe=One-Click` → 200 text `Listo.` (503 on failure); bad/unknown token → 404 invalid text; no GET handler (405) |

**Failed-lookup throttle (M8, `src/lib/failed-lookups.ts`).** In memory, per client IP (first `x-forwarded-for`
address set by Caddy, else `x-real-ip`, else one `local` bucket — Next 15 does not expose the socket address). Only
failures count (bad format, mercadeo 404): an IP with 30 failures in the last 60 s gets 429 + the invalid text (the page
shows the invalid text) without calling mercadeo until the window slides. A valid token never records anything, so a
burst of one-click POSTs from a mail provider's servers always gets 200. Bounded to 10 000 IPs × 30 timestamps; one
limiter per process (restarts reset it). mercadeo itself has no IP limit (every call arrives from the portal's IP).

## Environment (`.env.example`)
`AUTH_SECRET`, `AUTH_URL=http://localhost:3102`, `AUTH_TRUST_HOST=true`, `AUTH_KEYCLOAK_ISSUER`, `AUTH_KEYCLOAK_ID=portal`,
`CLIENTES_URL`, `MESA_URL`, `FACTURACION_URL`, `REPORTES_URL`, `MERCADEO_URL` (Phase 6, default
`http://localhost:3018`), `PORTAL_DEV_IDENTITY`, `PORTAL_MFA_ENFORCED` (Phase 7, default `false`, read at run time). `ENV_NAME` (optional, read at run time): any value other than `prod`
shows the internal "Texto pendiente de revisión de abogado." marker on `/preferencias/<token>`.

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
- Unit (`corepack pnpm --filter @vijor/portal test`): `auth-guards` (safe callback, session without tokens or `acr`,
  middleware `routeDecision`, dev identity header with `acr`, `requireMfa`), `route-decision` (Phase 7 T-RD-M1…8,
  `mfaEnforced`), `bitacora` (every resource, source and app), `format` (Panamá dates, money in
  cents, alias rule, messages), `equipment` (Phase 8 plain mapper of mesa's register), `schemas` (service answers and browser bodies), `failed-lookups`
  (throttle window, per-IP, memory bound, client IP, mercadeo client mapping); `auth-guards` also proves the matcher
  leaves `/preferencias/*` and `/api/preferencias/*` public.
- e2e (`bash tools/e2e/run-e2e.sh portal`, Playwright container, base `http://localhost:3102`; needs notificaciones and
  facturacion simulated and clientes `graphMode simulated`; tecnico stopped for RAM): `portal.spec.ts`,
  `isolation.spec.ts`, `session.spec.ts`, `preferencias.spec.ts` (Phase 6, 3 tests; needs mercadeo ready on 3018 —
  `MERCADEO_URL` passed by `run-e2e.sh` — and uses its `/dev/fixtures/contact-point`). Fixtures (`e2e/fixtures.ts`) hold `TEST E2E` in reportes and facturacion first,
  then create accounts A (with a simulated Microsoft 365) and B through clientes `/dev/fixtures/portal` (password
  `E2E_PASSWORD`, default `vijor-dev-2026`), A's invoice (facturacion `/dev/fixtures/billing {accountId}`), a staff ticket
  of B, and both previous-month reports (`/dev/reports/run` at day 1 08:00 PA). Idempotent: reruns reuse them.
- MFA e2e (Phase 7, `e2e/mfa.spec.ts`, 2 tests, skipped unless `E2E_PORTAL_MFA=1`; run by `pnpm e2e:portal-mfa` /
  `run-e2e.sh portal-mfa` against a portal restarted with `PORTAL_MFA_ENFORCED=true`, then restarted with `false`):
  the caller creates a portal customer without OTP (clientes `/dev/fixtures/portal`, company `TEST E2E Portal MFA
  <stamp>`, e-mail `mfa-wp7-<stamp>@vijor.test`) and passes `E2E_MFA_USER` / `E2E_MFA_PASSWORD`; it deletes the
  Keycloak user afterwards. Test 1 signs in, reads the OTP setup key (`#kc-totp-secret-key`), sends a code
  (`e2e/totp.ts`, RFC 6238) and reaches the portal; test 2 (fresh context) sends a wrong code (refused) and then the
  right one. Keycloak refuses a code reused in the same 30-s period, so the spec waits for the next period before every
  correct code (test timeout 150 s). The default `run-e2e.sh portal` run counts 18 passed + 2 skipped.
