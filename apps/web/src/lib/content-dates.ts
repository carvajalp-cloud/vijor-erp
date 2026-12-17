/**
 * Date each public page's CONTENT last changed (sitemap <lastmod>) — not the deploy date.
 * Update the entry in the same commit that changes the page's copy. Guides carry their own `updated` frontmatter.
 */
export const CONTENT_UPDATED: Record<string, string> = {
  "/": "2026-12-11",
  "/como-funciona": "2026-12-11",
  "/nuestros-servicios": "2026-12-17",
  "/servicios/internet-vigilado": "2026-12-17",
  "/servicios/siempre-en-linea": "2026-12-17",
  "/servicios/seguridad-administrada": "2026-12-17",
  "/servicios/asistente-microsoft-365": "2026-12-17",
  "/servicios/wifi-portal-resenas": "2026-12-17",
  "/servicios/internet-vijor": "2026-12-17",
  "/servicios/servidores-vigilados": "2026-12-17",
  "/tu-negocio": "2026-12-11",
  "/contrato": "2026-12-11",
  "/preguntas": "2026-12-11",
  "/cotizar": "2026-12-17",
  "/internet-para-empresas": "2026-12-11",
  "/terminos": "2026-11-20",
  "/privacidad": "2026-11-20",
  "/cookies": "2026-11-20",
  "/guias": "2026-11-20",
  "/problemas": "2026-11-20",
};

/** Products moved under "Equipos y licencias" on this date; their data lives in catalogo. */
export const PRODUCTS_UPDATED = "2026-11-20";

export function contentDate(path: string): Date {
  return new Date(`${CONTENT_UPDATED[path] ?? PRODUCTS_UPDATED}T00:00:00-05:00`);
}
