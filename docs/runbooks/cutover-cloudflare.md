# Runbook — moving vijornetworks.com to Cloudflare Workers (Phase 13)

Every step that touches DNS, Caddy, the running stack or Cloudflare needs the owner's explicit "aprobado".
Rollback is the same at every step: the `web` container (`vijor/web:p34-staging`) keeps running until §6.

## 0. Before (nothing visible changes)
1. Secrets in the server's `.env` (600): `SITE_LEADS_HMAC_SECRET=$(openssl rand -hex 32)` (ventas) and
   `TURNSTILE_SITE_KEY` (portal, the same widget as the site). `SITE_DEPLOY_HOOK_URL` comes in §3.
2. Turnstile widget: hostnames `vijornetworks.com`, `www.vijornetworks.com`, `portal.vijornetworks.com`.
3. Build and deploy, one at a time: `catalogo` (migration 0005 `site_rebuilds`), `ventas`, `portal`, then `edge`
   (Caddy: `api.<apex>/leads`, `/catalogo/v1/*` read-only, the portal's public document pages).
4. Check from outside:
   - `curl -s https://api.vijornetworks.com/catalogo/v1/plans | head -c 200` → JSON
   - `curl -s -o /dev/null -w '%{http_code}' -X POST https://api.vijornetworks.com/leads` → 401 (unsigned)
   - `https://portal.vijornetworks.com/factura/<id>?token=<t>` of a real invoice → it opens
   The current site still serves everything: the portal pages are only reached from §5 on.

## 1. Check copy, without domains
The production config (`wrangler.jsonc` top level) carries the two Custom Domains: **its first deploy is the
cutover** (Cloudflare replaces the apex and www records). So first deploy the `check` environment, from the server
or any machine with the repo, after `wrangler login`:
```
CATALOG_SNAPSHOT_URL=https://api.vijornetworks.com/catalogo/v1 NEXT_PUBLIC_SITE_URL=https://vijornetworks.com \
NEXT_PUBLIC_TURNSTILE_SITE_KEY=<site key> corepack pnpm --filter @vijor/web run cf:build
corepack pnpm --filter @vijor/web exec wrangler secret put TURNSTILE_SECRET --env check
corepack pnpm --filter @vijor/web exec wrangler secret put LEADS_HMAC_SECRET --env check
corepack pnpm --filter @vijor/web exec wrangler deploy --env check
```
Add `vijor-web-check.<account>.workers.dev` to the Turnstile widget while checking.

## 2. Check on workers.dev
`bash tools/demo/phase13-web-cf.sh` covers the same list locally. On workers.dev: prices on the home page, a test lead
reaches ventas (`Leads` in the ERP, source web, then mark it as a test), `/agenda` → `/cotizar`,
`/factura/x?token=y` → portal.

## 3. Workers Builds and deploy hook
Connect the repository only now (its first build deploys the production config, i.e. it is §4): Cloudflare →
Workers & Pages → `vijor-web` → Settings → Builds → Connect: `carvajalp-cloud/vijor-erp`, branch `main`, root `/`,
commands and build variables as in `apps/web/README.md`, plus the two secrets on `vijor-web`.
Then Worker → Settings → Builds → Deploy Hooks → Create (branch `main`). Put the URL in `.env` as `SITE_DEPLOY_HOOK_URL`,
redeploy `catalogo`. Test: switch a content flag in the ERP and back; within ~2–5 min a new build appears in Workers
Builds. The URL is a secret: never paste it in a ticket or a log.

## 4. Cutover (the DNS changes here)
`corepack pnpm --filter @vijor/web run cf:deploy` (or the first Workers Builds build on `main`): the Custom Domains
in `wrangler.jsonc` are attached, Cloudflare replaces the records and issues the certificates. Check:
`curl -sI https://vijornetworks.com | grep -i -E 'server|cf-ray'`, `curl -sI https://www.vijornetworks.com` → 301.

## 5. After
- Search Console: nothing to change (same URLs). Old document links in sent e-mails and WhatsApp work through the
  301 to the portal.
- Watch for a day: Workers Logs (`observability` is on), ventas `site_leads` deliveries, Caddy `api` 4xx.

## 6. Cleanup (a week later, with "aprobado")
Remove the `web` service and the apex/www site blocks from Caddy; keep the `vijor/web:p34-staging` image a month.

## Rollback
Remove the two Custom Domains (Worker → Domains & Routes) and restore the apex and `www` A records to the server's
IP (proxied as before). Caddy still has the site blocks until §6, and `web` still runs, so the site is back as soon
as DNS answers. The portal pages, `/leads` and the snapshot route can stay: they do not affect the old site.
