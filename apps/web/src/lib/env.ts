/** Server-side configuration of the site. Public values are read from NEXT_PUBLIC_* by the components that need them. */
export const serverEnv = {
  catalogoUrl: process.env["CATALOGO_URL"] ?? "http://localhost:3010",
  ventasUrl: process.env["VENTAS_URL"] ?? "http://localhost:3011",
  /** Phase 4: the tokenized invoice and payment-method pages (`/factura/<id>`, `/cobro-automatico/<id>`). */
  facturacionUrl: process.env["FACTURACION_URL"] ?? "http://localhost:3016",
  revalidateSeconds: Number(process.env["REVALIDATE_SECONDS"] ?? 300),
};

export const publicEnv = {
  siteUrl: process.env["NEXT_PUBLIC_SITE_URL"] ?? "http://localhost:3100",
  whatsapp: process.env["NEXT_PUBLIC_WHATSAPP"] ?? "50761124242",
  turnstileSiteKey: process.env["NEXT_PUBLIC_TURNSTILE_SITE_KEY"] ?? "1x00000000000000000000AA",
};
