# apps/tecnico — technician PWA (port 3103)

Next.js 15 app for Vijor's field technicians: today's and the week's visits, check-in with geolocation, check-out
with a summary, customer no-show, notes, photos, the account's equipment and the technician's open tickets. It
works **offline-first**: every change goes to an IndexedDB write queue and is replayed to mesa when the signal comes
back. Design record: [ADR-0010](../../docs/adr/ADR-0010-pwa-tecnico.md); contract: Phase-3 CONTRACT §10.

## Install

On the dev server (everything runs there, ADR-0008), from the repository root:

```bash
export PATH="$HOME/.nvm/versions/node/v22.23.1/bin:$PATH"
corepack pnpm install
cd apps/tecnico && grep -v '^AUTH_SECRET=' .env.example > .env
printf 'AUTH_SECRET=%s\n' "$(openssl rand -base64 32)" >> .env && chmod 600 .env   # never print the .env
```

| Variable | Meaning |
|---|---|
| `AUTH_SECRET` | Auth.js cookie encryption secret (`openssl rand -base64 32`); never reuse the dev value elsewhere |
| `AUTH_URL` | public URL of the app (`http://localhost:3103` in dev); an `https://` URL switches the cookies to `__Secure-tecnico.*` |
| `AUTH_TRUST_HOST` | `true` (behind Caddy or a port forward) |
| `AUTH_KEYCLOAK_ISSUER` | the realm **as the browser reaches it** (`http://localhost:8080/realms/vijor` with the 8080 forward) |
| `AUTH_KEYCLOAK_ID` | Keycloak client `tecnico` (public, PKCE; redirect `http://localhost:3103/*`) |
| `MESA_URL` | mesa, called server-side only by the route handlers |
| `AUTH_DEBUG` | `true` only while debugging the login: Auth.js debug output contains tokens |

Dev users come from `bash infra/keycloak/seed-dev-users.sh` (`tecnico@vijor.test`; roles `tecnico`, `admin` or
`coordinador` may enter). Every sign-in asks for the password (`prompt=login`, shared devices).

## Run

The service worker is registered only by a production build, so run the PWA with `next start`, never `next dev`:

```bash
corepack pnpm turbo run build --filter=@vijor/tecnico --concurrency=1 --ui=stream   # under the build lock on the dev server
cd apps/tecnico && corepack pnpm exec next start -p 3103
```

Forward **3103 and 8080** to your PC (VS Code port forwarding) and open `http://localhost:3103`. mesa (3013) must be
running; on the dev server it runs with `AUTH_DISABLED=true` and resolves every request to the default technician
(`MESA_DEFAULT_TECHNICIAN_EMAIL`, decision 24).

| Script | |
|---|---|
| `corepack pnpm --filter @vijor/tecnico build` / `start` | production build / `next start -p 3103` |
| `typecheck`, `lint` | `tsc --noEmit`, ESLint (incl. the service-worker globals of `public/sw.js`) |
| `test` | Vitest: queue rules Q1–Q10 (`src/lib/queue.test.ts`), route bodies and copy (`ops.test.ts`), Panamá time and links (`format.test.ts`) |
| `test:e2e` | Playwright (see below) |

## How it works

- **The browser talks only to this app.** Route handlers under `src/app/api/` read the Auth.js session and call mesa
  with the technician's Keycloak token (`src/lib/api.ts`); the browser never holds a token or a service URL. Without
  a usable session every `/api/*` answers `401 {code: "session_expired"}` as JSON — never a redirect.

  | Route | mesa |
  |---|---|
  | `GET /api/session` | — (name, e-mail, roles; never a token) |
  | `GET /api/sync/bootstrap` | `GET /me`, `/me/visits` (today 00:00 Panamá → +7 days), `/me/tickets` |
  | `POST /api/sync/visits/{id}/{checkin\|checkout\|no-show\|notes}` | `POST /visits/:id/<op>` |
  | `POST /api/sync/visits/{id}/photos?clientEventId&at` | `POST /visits/:id/photos` (raw JPEG/PNG/WebP ≤ 5 MiB; 413/415 checked here first) |
  | `POST /api/sync/tickets/{id}/{status\|resolve\|notes}` | `/tickets/:id/status`, `/resolve`, `/events {kind: "nota"}` |
  | `POST /api/sync/accounts/{id}/equipment`, `PATCH /api/sync/equipment/{id}` | `POST /accounts/:id/equipment`, `PATCH /equipment/:id` |

- **Static shells.** `/`, `/visita?id=`, `/tickets`, `/ticket?id=`, `/pendientes`, `/cuenta` and `/offline` are
  prerendered (`force-static`), identical for every user and marked `x-vijor-shell: 1`. Their data comes from
  IndexedDB, refreshed from `/api/sync/bootstrap`. Navigation uses plain links, so every tab is a document load the
  service worker can answer offline.

## Offline behaviour

- **What is available offline:** the visits of today and the next 7 days with contacts, address, ticket summary and
  the account's equipment, and the open tickets assigned to the technician — as of the last sync ("Actualizado: …").
- **What can be done offline:** check-in (with the position, 5-s timeout, without it on error), check-out with
  summary, customer no-show, visit note, photo (compressed to JPEG ≤ 1600 px, quality 0.7, ≤ 5 MiB, kept as a blob),
  ticket note, ticket "En proceso", ticket resolve, equipment add/edit/retire. **Not offline:** creating tickets and
  scheduling visits (ERP only).
- **The write queue** (`src/lib/queue.ts`, IndexedDB `vijor-tecnico` v1: `outbox`, `cache`, `blobs`, `meta`):
  each change gets a `clientEventId` and the device time `at`; mesa stores the command in its idempotency ledger, so
  a replay never applies twice, and corrects the device clock with the `sentAt` of each attempt (N4).
  - Replay on app start, `online`, after each change, every 30 s while changes wait, when the app becomes visible,
    and at the backoff time; one round at a time across tabs (Web Lock).
  - Order by a persistent sequence number; per visit/ticket/account/equipment strictly in order, different ones
    independent.
  - 2xx and `409 already_done` → removed; `409 checkin_required|dependency_pending` → waits ("En espera"); other
    4xx → "No se pudo enviar" with the Spanish reason in **Pendientes** ("Reintentar" / "Descartar"); 401 → the
    replay stops, the queue is kept and the banner asks to sign in again; 5xx, timeouts, network errors, redirects or
    non-JSON answers → retried with backoff 2, 4, 8 … s (at most 5 min).
  - One queued check-in / check-out / no-show per visit (the button is disabled after the tap).
- **The badge** in the header: `login` > `offline` > `error` > `pending` > `synced`, with "Todo enviado",
  "1 cambio pendiente" or "N cambios pendientes".
- **Shared devices:** "Salir" (Cuenta) is refused while the technician has unsent changes; otherwise it clears the
  cached data, the photos and the service worker caches, then signs out. If another technician signs in on the same
  device, the cache is replaced and the previous technician's unsent changes stay visible in Pendientes as
  "de otro usuario" (discard only; they are never sent with another person's session: every sync started by the app
  start, the returning signal or "Actualizar" first asks mesa who is signed in, then replays).
- **The service worker** (`public/sw.js`, hand-written) precaches `/offline`, the manifest and the icons; serves
  `/_next/static/*`, icons and the manifest cache-first; navigations network-first (4-s timeout), storing only
  responses marked `x-vijor-shell: 1` by pathname, falling back to the stored shell and then to `/offline`. It never
  intercepts `/api/*`, `/login*` or RSC requests. Bump `VERSION` in `sw.js` on every release.

## HTTPS requirement

Service workers, geolocation and the camera only work in a **secure context**: `https://` on every device, or
`http://localhost` / `127.0.0.1` on the machine itself. On the dev server use the VS Code port forward to
`localhost:3103` (and `localhost:8080` for Keycloak); a phone on the LAN needs the app behind HTTPS (Caddy in
staging/production, `AUTH_URL=https://…`, which also switches the cookies to `__Secure-tecnico.*`). Over plain HTTP
on another host the app still loads and talks to mesa online, but there is no offline shell, no position at check-in
and the photo picker may not open the camera.

## e2e

```bash
corepack pnpm e2e:tecnico        # = bash tools/e2e/run-e2e.sh tecnico (Playwright container v1.52.0, --network host)
```

Prerequisites: the dev stack and Keycloak (with the seeded users), mesa, clientes and notificaciones running their
Phase-3 builds (notificaciones in `simulated` WhatsApp/e-mail mode — the suite aborts otherwise, N30), and this app on
3103 with `next start`. Device profile: Pixel 7 Chromium, geolocation granted, `es-PA`, `America/Panama`.

- `e2e/tecnico.spec.ts` (CONTRACT §10.7): seeds a visit with mesa's `POST /dev/visits/seed`, logs in as
  `tecnico@vijor.test`, opens the visit, checks in **offline** (badge `offline`, "1 cambio pendiente"), goes back
  online (badge `synced`), verifies `en_sitio` and `checkinAt` in mesa, registers a router from the visit (mesa
  `source "manual"` + `mesa.equipo.inventariado.v1` in the outbox), then the installability checks (manifest fields,
  PNG icons, a controlling service worker, the cached shell offline; CDP installability errors as an annotation).
  `afterAll` checks the visit out (frees the slot) and retires the router.
- `e2e/shell.spec.ts`: the shell without mesa data — headers of shells vs `/api`, what the service worker caches
  (never `/api/*` or `/login`), the offline shell, and "Salir" emptying the caches and the session.
- `e2e/shared-device.spec.ts` (§10.4 rules 1 and 7): another technician's cached data and queued change are planted in
  IndexedDB (on the dev server every session is the default technician); after the app starts again the change was
  not sent with the new session, stays queued and is listed in Pendientes as "de otro usuario" (discard only).
- Test data left by each run, on purpose (CONTRACT §10.7): one SLA-exempt `TEST E2E visita` ticket per seeded visit (it
  never notifies the customer), the checked-out visit of `tecnico.spec.ts`, the cancelled visit of
  `shared-device.spec.ts` and one `TEST E2E router <stamp>` row marked `retirado`. The checked-out visit is a
  real `soporte` visit of the first active account (`GET /accounts?status=activo`), so each run also counts as one used
  included visit of that account's current month. On the dev server that quota fills up over many runs (the account's
  real bookings later that month are then billable extra visits, which ventas quotes automatically since A1); this is
  accepted, and `pnpm demo:phase3` is not affected because it creates its own new customer.

## Amendment A1
- Ticket kind `incidente_seguridad` ("Incidente de seguridad", `tickets.kind`).
- A billable extra visit shows a badge from `MeVisit.extraQuote.status` on the visit card and on `/visita`:
  "Visita adicional: aceptada por el cliente" (`aceptada`) or "Visita adicional: esperando aceptación" (`pendiente`,
  `enviada`); nothing for `rechazada`/`anulada` (mesa cancels those visits). Check-in stays possible either way (an
  unaccepted extra visit is simply not billed, N34/P2). No banner, no new offline operation, no service-worker change.
