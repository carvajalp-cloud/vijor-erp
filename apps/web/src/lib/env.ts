/**
 * Configuration of the site. Phase 13: the site runs on Cloudflare Workers and talks to no ERP service at run time:
 * the catalogue is a build-time snapshot (src/generated/catalog-snapshot.json) and leads are relayed by
 * src/lib/lead-relay.ts (TURNSTILE_SECRET, LEADS_HMAC_SECRET, LEADS_ENDPOINT, read there). Public values are inlined
 * from NEXT_PUBLIC_* at build time.
 */
export const publicEnv = {
  siteUrl: process.env["NEXT_PUBLIC_SITE_URL"] ?? "http://localhost:3100",
  whatsapp: process.env["NEXT_PUBLIC_WHATSAPP"] ?? "50765690050",
  turnstileSiteKey: process.env["NEXT_PUBLIC_TURNSTILE_SITE_KEY"] ?? "1x00000000000000000000AA",
};
