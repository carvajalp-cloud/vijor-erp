/**
 * Date each public page's CONTENT last changed (sitemap <lastmod>) — not the deploy date.
 * Update the entry in the same commit that changes the page's copy. Guides carry their own `updated` frontmatter.
 */
export const CONTENT_UPDATED: Record<string, string> = {
  "/": "2026-12-09",
  "/como-funciona": "2026-12-09",
  "/nuestros-servicios": "2026-12-09",
  "/tu-negocio": "2026-12-09",
  "/contrato": "2026-12-09",
  "/preguntas": "2026-12-09",
  "/cotizar": "2026-12-09",
  "/internet": "2026-11-20",
  "/soporte-ti": "2026-11-20",
  "/equipos-y-licencias": "2026-11-20",
  "/equipos-y-licencias/microsoft-365": "2026-11-20",
  "/equipos-y-licencias/computadoras": "2026-11-20",
  "/equipos-y-licencias/impresoras": "2026-11-20",
  "/equipos-y-licencias/redes": "2026-11-20",
  "/equipos-y-licencias/camaras": "2026-11-20",
  "/nosotros": "2026-11-20",
  "/contacto": "2026-11-20",
  "/agenda": "2026-11-20",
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
