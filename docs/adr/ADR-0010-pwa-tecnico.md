# ADR-0010 — Technician PWA: hand-written service worker, manifest route, `next/og` icons, raw IndexedDB

**Status:** accepted (2026-11-07, Phase 3; decision 11 of the Phase-3 contract) · **Deciders:** owner, Claude

## Context
Technicians record visits where the signal is weak or absent (basements, rural sites, server rooms): check-in with
the position, check-out with a summary, customer no-show, notes, photos, equipment, ticket notes and resolution. The
brief asks for an installable PWA (`apps/tecnico`) on port 3103 with Keycloak SSO. Constraints that shaped the design:

- **No new third-party dependency** in Phase 3 (contract C15): the lockfile, the Dockerfiles and the 2-vCPU dev server
  stay as they are.
- **Shared devices**: one tablet may serve several technicians, so nothing personal may be cached by URL, sign-in
  always asks for credentials, and logging out must not lose or leak unsent work.
- **One upstream**: the PWA talks only to mesa (trap #37); the browser must never hold a Keycloak token or a service
  URL (decision 23, no CORS).
- **Idempotent replay**: a queued change may be sent several times (timeouts, retries, two tabs) and hours late.

## Decision
1. **Hand-written `public/sw.js`** (no Workbox, Serwist or `next-pwa`), version constant `VERSION = "tecnico-v1"`,
   bumped on every release (`activate` deletes every other cache; `skipWaiting` + `clients.claim`). ESLint knows its
   globals through an override in `apps/tecnico/eslint.config.mjs` (trap #50). Registered by
   `src/components/sw-register.tsx` with scope `/`, only in production builds (`next start`).
2. **Manifest and icons from routes**: `src/app/manifest.ts` (`MetadataRoute.Manifest`: "Vijor Técnico",
   `standalone`, `start_url`/`scope` `/`, theme `#2E5BFF`, `lang` `es-PA`) and `src/app/icons/[size]/route.tsx`
   drawing 192 and 512 px PNGs with `next/og` at build time — no binary files in the repository.
3. **Static shells, data on the device**: the pages `/`, `/visita`, `/tickets`, `/ticket`, `/pendientes`, `/cuenta` and
   `/offline` are `force-static`, read no session on the server, carry no personal data and get the response header
   `x-vijor-shell: 1` (`next.config.ts`). The detail pages read `?id=` on the client inside a Suspense boundary, so one
   prerendered HTML serves every visit. Data lives in IndexedDB and is refreshed from `GET /api/sync/bootstrap`.
   Links are plain `<a>` elements: every navigation is a document load the worker can answer offline.
4. **Caching rules** (the only things the worker stores):
   - precache at install: `/offline`, `/manifest.webmanifest`, `/icons/192`, `/icons/512`;
   - `/_next/static/*`, `/icons/*`, the manifest: cache-first, filled at runtime;
   - navigations: network-first with a 4-s timeout; an `ok`, non-redirected response with `x-vijor-shell: 1` is stored
     under its **pathname** (query stripped); on failure the stored pathname, else `/offline`;
   - `/api/*` (incl. `/api/auth/*`), `/login*` and RSC requests are **never intercepted** (no `respondWith`), so the
     browser's own network stack applies and no session-rendered response is ever stored (trap #55, N26);
   - message `{type: "clear"}` (logout) deletes every cache, then restores the four user-independent precache entries.
5. **Raw IndexedDB** (`src/lib/idb.ts`, promise wrappers, database `vijor-tecnico` v1): `outbox` (queue items keyed by
   `clientEventId`, indexes `bySeq` and `byScope`), `cache` (`me`, `visits`, `tickets`, `bootstrapAt`), `blobs`
   (compressed photos waiting in the queue) and `meta` (the persistent `seq` counter, `needsLogin`).
6. **Write queue rules** (`src/lib/queue.ts`, pure and unit-tested Q1–Q10; triggers in `src/lib/sync.ts`):
   - each change carries `clientEventId` and the device time `at`; every attempt adds `sentAt`; mesa claims the
     command in its `client_commands` ledger first (N3: a replay returns the stored answer with
     `Idempotent-Replayed: true`) and corrects the device clock with `receivedAt − sentAt`, clamped (N4);
   - order by the persistent `seq`, never the device clock; strictly sequential per scope (`visit:`, `ticket:`,
     `account:`, `equipment:`), scopes independent;
   - 2xx and `409 already_done` remove the item; `409 checkin_required|dependency_pending` block it until the next
     round; other 4xx fail it (the technician retries or discards in `/pendientes`); **401 stops the replay and keeps
     the queue** (re-login banner); 5xx, network errors, timeouts (15 s), redirects and non-JSON answers retry with
     backoff `min(300 s, 2^attempts s)`;
   - one queued check-in / check-out / no-show per visit; notes, photos and equipment are never deduplicated;
   - triggers: app start, `online` (plus a connectivity poll), after every change, every 30 s while changes wait, the
     earliest backoff time, `visibilitychange`; single flight per tab and a `navigator.locks` lock across tabs;
   - only the signed-in technician's items are replayed; after a technician switch the cache is replaced and the
     previous technician's items stay visible as "de otro usuario" (discard only). The sync of the app start, `online`
     and "Actualizar" therefore refreshes the bootstrap (who is signed in, per mesa) before it replays, and no round
     picks its candidates while a bootstrap is in flight, so the previous technician's changes are never sent with
     the new session (when that bootstrap fails without a 401, the round falls back to the cached technician);
   - "Salir" is refused while the technician has queued changes; otherwise it clears the cache, the unreferenced
     photo blobs, `needsLogin` and the worker caches, then calls the Auth.js `signOut` server action.
7. **Auth**: Auth.js 5 with the Keycloak public client `tecnico` (PKCE, `prompt=login`). Route handlers under
   `/api/sync/*` read the session server-side and forward its access token to mesa; without a usable session (none,
   expired, failed refresh) the middleware and the handlers answer `401 {code: "session_expired"}` JSON, never a
   redirect, so a queued request can never "succeed" on the login page. Cookies are named `tecnico.session-token`,
   `tecnico.callback-url`, `tecnico.csrf-token`, `tecnico.pkce.code_verifier`, `tecnico.state`, `tecnico.nonce`
   (erp and tecnico share the host `localhost` in dev and cookies ignore ports, trap #35), with the `__Secure-` prefix
   whenever `AUTH_URL` is `https://`.
8. **Secure context**: the service worker, geolocation and the camera need HTTPS on every device other than
   `localhost`; `next.config.ts` sends `Permissions-Policy: geolocation=(self), camera=(self)` (never apps/web's
   deny-all policy, trap #51).

## Alternatives considered
- **Serwist / `next-pwa` / Workbox**: a new dependency and a build plugin around the Next.js compiler, generated
  precache manifests that change with every build, and caching defaults (e.g. `NetworkFirst` on pages) that would store
  session-rendered HTML unless carefully overridden. The rules above fit in about a hundred lines that can be read in
  full during a review.
- **Workbox from a CDN** (`importScripts`): a runtime dependency on a third-party host and a CSP exception.
- **Background Sync API**: not available in Safari or Firefox; the foreground queue is needed anyway, so it would only
  add a second path.
- **`localStorage` / Cache API for data**: synchronous and size-limited, no blobs, no indexes; IndexedDB holds the
  photos and the queue transactionally.
- **Dexie or `idb`**: pleasant APIs, but a new dependency for four object stores and a dozen calls.
- **Server-rendered pages with the session** (like apps/erp): simplest online, but they cannot be cached safely on a
  shared device and do not render offline.
- **PNG files in `public/`**: binary files in the repository and a second source of truth for the brand colour.

## Consequences
- The service worker is our code: every change to its rules is reviewed with this ADR and `VERSION` must be bumped on
  each release, or devices keep the previous caches until the next byte change of `sw.js` (served `no-cache`).
- Offline fidelity is bounded by the last sync: the read window is the 7-day bootstrap (decision 34); the screens show
  "Actualizado: …" and the badge so the technician knows. Ticket creation and visit scheduling stay online-only.
- Late replays are safe because mesa enforces idempotency (`client_commands`) and ordering per entity; the PWA only
  orders and retries. Conflicts surface as Spanish errors in `/pendientes` instead of being resolved silently.
- Installability is proven by Playwright assertions (manifest, icons, a controlling worker, an offline reload) because
  Lighthouse 12 no longer has a PWA category (N27, amended REQ-18 acceptance).
- Browsers may evict IndexedDB of sites not used for a while (notably Safari after weeks without use); unsent changes
  are always visible in the badge and `/pendientes`, and logout is refused while they exist.
- Phones on the LAN cannot use the offline features over plain HTTP; staging and production serve the PWA over HTTPS.
