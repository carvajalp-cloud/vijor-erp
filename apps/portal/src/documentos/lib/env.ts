/**
 * Server-side configuration of the public document pages (moved from apps/web in phase 13): the tokenized quote,
 * contract, invoice, payment-method and visit pages. Read at run time (never inlined at build time), so the portal
 * image stays one image for every environment.
 */
export const docsEnv = {
  ventasUrl: process.env["VENTAS_URL"] || "http://localhost:3011",
  facturacionUrl: process.env["FACTURACION_URL"] || "http://localhost:3016",
  /** Cloudflare Turnstile site key of the quote acceptance (the dev/test key always passes). */
  turnstileSiteKey: process.env["TURNSTILE_SITE_KEY"] || "1x00000000000000000000AA",
  /** Vijor's WhatsApp, digits only (wa.me). */
  whatsapp: process.env["WHATSAPP_NUMBER"] || "50765690050",
  /** The public site, for links back to it (contact, privacy). */
  siteUrl: process.env["PUBLIC_SITE_URL"] || "https://vijornetworks.com",
};
