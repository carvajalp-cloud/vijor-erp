# apps/web — vijornetworks.com

Public site (Next.js 15 App Router, React 19, Tailwind 4, `@vijor/ui`). **Since phase 13 it runs on Cloudflare
Workers** (OpenNext, `@opennextjs/cloudflare`) and depends on **no ERP service at run time**:

| What | How (phase 13) |
|---|---|
| Catalogue (prices, promotions, flags, products) | snapshot taken **at build time** (`scripts/catalog-snapshot.mjs` → `src/generated/catalog-snapshot.json`, gitignored); every page is static, no ISR |
| A catalogue change | catalogo calls the **Workers Builds deploy hook** (`SITE_DEPLOY_HOOK_URL`) → new build → new snapshot |
| Forms (`/api/leads`) | the Worker verifies **Turnstile**, signs the lead with **HMAC** and POSTs it to `https://api.vijornetworks.com/leads` (edge allow-list → ventas `POST /api/v1/site/leads`); ERP down → the form offers **WhatsApp** |
| Quote, contract, invoice, payment method, visit status | moved to **apps/portal** (`portal.vijornetworks.com`); the site answers 301 (pages) / 308 (handlers), keeping `?token=` |
| `/agenda` (free-visit booking) | retired; 301 to `/cotizar` (the contact page; `/contacto` already 301s there) |
| `www.vijornetworks.com` | Custom Domain of the same Worker; `worker.ts` answers 301 to the apex |

## Files of the Cloudflare part
- `wrangler.jsonc` — Worker `vijor-web`, `main: worker.ts`, static assets (`.open-next/assets`), Cloudflare Images
  binding (`IMAGES`, next/image), Custom Domains `vijornetworks.com` and `www.vijornetworks.com`, vars `ENV_NAME`,
  `LEADS_ENDPOINT`. Secrets are never in the file.
- `open-next.config.ts` — static-assets incremental cache (no R2/KV/D1: nothing revalidates at run time).
- `worker.ts` — wraps `.open-next/worker.js` with the www → apex 301 (`src/lib/canonical.ts`).
- `next.config.ts` — redirects (`PHASE13_REDIRECTS` + legacy) and the security headers the edge Caddy used to add
  (CSP with Turnstile, HSTS, XFO, nosniff, Referrer-Policy, Permissions-Policy, COOP).
- `scripts/catalog-snapshot.mjs` — `prebuild`; `--ensure` (empty snapshot for typecheck/tests), `--fixture <f>` or
  `CATALOG_SNAPSHOT_FIXTURE` (e2e), `CATALOG_SNAPSHOT_OPTIONAL=1` (empty instead of failing). Default: a failed fetch
  stops the build, so the published site never loses its prices.
- `src/lib/lead-relay.ts` — Turnstile siteverify, Web Crypto HMAC (`X-Vijor-Signature: t=…,v1=…`,
  `X-Vijor-Delivery: <uuid>`), 8 s timeout, outcome for the form. Same vector as `services/ventas/src/domain/site-lead.ts`.

## Configuration
Build time (Workers Builds → Settings → Build → Variables, or the shell): `CATALOG_SNAPSHOT_URL=https://api.vijornetworks.com/catalogo/v1`,
`NEXT_PUBLIC_SITE_URL=https://vijornetworks.com`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY=<site key>`, `NEXT_PUBLIC_WHATSAPP`,
`NEXT_PUBLIC_ATTRIBUTION_STORAGE` (optional), `PORTAL_URL` (default `https://portal.vijornetworks.com`).

Run time (Worker): vars in `wrangler.jsonc` (`ENV_NAME=prod`, `LEADS_ENDPOINT`) and two secrets:
```
corepack pnpm --filter @vijor/web exec wrangler secret put TURNSTILE_SECRET     # Turnstile secret of the same widget
corepack pnpm --filter @vijor/web exec wrangler secret put LEADS_HMAC_SECRET    # = SITE_LEADS_HMAC_SECRET of ventas (openssl rand -hex 32)
```
Without `TURNSTILE_SECRET` (outside dev/test) or without `LEADS_HMAC_SECRET`, every form shows WhatsApp: nothing is
accepted unverified.

Order and checks: `docs/runbooks/cutover-cloudflare.md`. The first deploy of the top-level config attaches the
Custom Domains (that is the DNS cutover); `wrangler deploy --env check` publishes a copy on workers.dev only.
Workers Builds (Git integration, repository `carvajalp-cloud/vijor-erp`): root directory `/`; build command
`corepack pnpm install --frozen-lockfile --filter @vijor/web... && corepack pnpm --filter @vijor/web run cf:build`;
deploy command `corepack pnpm --filter @vijor/web exec wrangler deploy`; production branch `main`. Then
**Settings → Builds → Deploy Hooks → Create** (branch `main`) and put the URL in the server's `.env` as
`SITE_DEPLOY_HOOK_URL` (catalogo). The hook URL is a secret.

## Run and test
```
corepack pnpm --filter @vijor/web test                # unit: format, security list, attribution, redirects, relay, canonical
corepack pnpm --filter @vijor/web typecheck
corepack pnpm --filter @vijor/web run cf:build        # OpenNext build (needs CATALOG_SNAPSHOT_URL or a fixture)
bash tools/e2e/run-web-cf.sh [--no-build]             # e2e on the Worker preview (workerd) + mock ERP, no service needed
corepack pnpm --filter @vijor/web run cf:deploy       # deploy — only with the owner's "aprobado" (creates the DNS records)
```
`bash tools/demo/phase13-web-cf.sh` is the guided demo (build, preview, form relayed and signed, ERP down → WhatsApp,
redirects); it deploys nothing.

## The golden rule in code
`components/promise.tsx` (`IfFlag`, `flagOn`) reads the flags of the snapshot; a promise renders only when its flag is
implemented, and an empty or unreadable snapshot hides them all (fail-closed). **Prices come only from catalogo**
(through the snapshot): no price is written in copy or components. Content flags are still switched only through
catalogo `PUT /api/v1/flags/:key`; the switch reaches the site with the next build (deploy hook, ≤ 2–5 min).

## Copy
All visitor-facing text lives in `messages/es-PA.json` (`lib/t.ts`). Spanish of Panamá, "tú", no technical acronyms.
The document pages' texts moved with them to `apps/portal/messages/documentos.es-PA.json`.

## Forms
`components/lead-form.tsx` (four kinds) posts to `/api/leads`. Honeypot `website` (answered as a success, nothing
sent), Turnstile (`NEXT_PUBLIC_TURNSTILE_SITE_KEY`; dev uses the always-pass test key), consent checkbox,
first-party attribution (below). Answers: 201 → thanks; 400 → the field is marked (phone, e-mail, captcha);
503 `fallback: "whatsapp"` → "No pudimos recibir tu mensaje…" with a WhatsApp link carrying what the visitor typed.

## Attribution (Phase 6, CONTRACT D28)
First-party only: no cookie, no third-party script. `components/attribution-capture.tsx` emits one inline script that
stores first and last non-direct touch under `vijor_atr_v1` (90 days); `lead-form.tsx` sends
`attribution = { ...last, at, clickIdKind, firstTouch: first }`; ventas passes it through, mercadeo classifies it.
`NEXT_PUBLIC_ATTRIBUTION_STORAGE=session` switches to `sessionStorage` (inlined at build time).

## Rollback
Until the cutover the site keeps running as the `web` container of the server (image `vijor/web:p34-staging`, built
from phase 12). After the cutover, rollback = remove the two Custom Domains in Cloudflare and restore the apex A record
to the server (see `docs/runbooks/cutover-cloudflare.md`). The phase-13 code is not meant for the Docker image: its
build needs the public catalogue and no longer has the document pages.

## Pending from the owner
Real Turnstile widget listing `vijornetworks.com`, `www.vijornetworks.com` and `portal.vijornetworks.com`; the
Cloudflare account steps above; logo, founder photo, lawyer-reviewed legal texts (unchanged from earlier phases).
