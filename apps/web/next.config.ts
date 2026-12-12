import type { NextConfig } from "next";

/**
 * Permanent (301) redirects of retired URLs. "Otros servicios" and the flat /catalogo became "Equipos y licencias"
 * (2026-11-20); product URLs keep their slug under their line. Old VilmIA index pages point to their closest page.
 */
/** 2026 offer pages (support plans, Conecta, equipment catalogue) were retired by the 2027 offer (2026-12-09). */
const SERVICES = "/nuestros-servicios";
const EQ = SERVICES;
const PRODUCT_LINE: Record<string, string> = {
  "ups-respaldo-energia": "redes",
  "telefono-ip-escritorio": "redes",
  "camara-ip-interior": "camaras",
  "camara-ip-exterior": "camaras",
  "grabador-nvr": "camaras",
  "computadora-de-escritorio-oficina": "computadoras",
  "laptop-empresarial": "computadoras",
  "monitor-oficina": "computadoras",
  "impresora-multifuncional-laser": "impresoras",
  "router-empresarial-respaldo-4g": "redes",
  "switch-administrable-24-puertos": "redes",
  "punto-de-acceso-wifi": "redes",
};
export const LEGACY_REDIRECTS: [string, string][] = [
  ["/soporte-ti", SERVICES],
  ["/internet", SERVICES],
  ["/equipos-y-licencias", SERVICES],
  ["/equipos-y-licencias/:rest*", SERVICES],
  ["/nosotros", "/"],
  ["/contacto", "/cotizar"],
  ["/otros-servicios", EQ],
  ["/otros-servicios/microsoft-365", SERVICES],
  ["/otros-servicios/equipos", SERVICES],
  ["/otros-servicios/camaras", SERVICES],
  ["/otros-servicios/impresion", SERVICES],
  ["/otros-servicios/:rest*", EQ],
  ["/catalogo", EQ],
  ...Object.keys(PRODUCT_LINE).map((slug): [string, string] => [`/catalogo/${slug}`, SERVICES]),
  ["/catalogo/:rest*", EQ],
  // VilmIA-era index pages (their guides are restored at the original URLs)
  ["/internet-empresarial", "/internet-para-empresas"],
  ["/wifi-administrado", SERVICES],
  ["/microsoft", SERVICES],
  ["/equipos", SERVICES],
  ["/soluciones-de-impresion", SERVICES],
  ["/agentes-de-ia", "/"],
  ["/soluciones", "/guias"],
  // the monitoring service moved out of the ERP (2026-11-10); its guide points to the support plans
  ["/redes/monitoreo-de-red-y-network-guardian", SERVICES],
  // Phase 13: the legacy redirects Caddy served (infra/caddy/legacy-redirects.csv) now live here, straight to the final page
  ["/legal/privacidad", "/privacidad"],
  ["/legal/terminos", "/terminos"],
  ["/legal/cookies", "/cookies"],
  ["/agentes", "/"],
  ["/agentes/:rest*", "/"],
  ["/plataforma", "/"],
  ["/servicios", SERVICES],
  ["/soporte", SERVICES],
  ["/planes", SERVICES],
  ["/precios", SERVICES],
  ["/index.html", "/"],
];

/**
 * Phase 13: the public booking page /agenda was retired (its menu entry and sitemap line with it): it goes to the
 * contact form (/cotizar is the contact page; /contacto itself 301s there, so pointing at it would chain two hops).
 * The tokenized document pages moved to the portal (they need the ERP services; the site runs on Cloudflare Workers
 * without a private network). Old links in sent WhatsApp messages and e-mails keep working: the query string (the
 * token) is kept by the redirect. Pages answer 301; the route handlers 308, which keeps the method and the body.
 */
const PORTAL_URL = (process.env["PORTAL_URL"] ?? "https://portal.vijornetworks.com").replace(/\/+$/, "");
const MOVED_PAGES = ["/agenda/:id", "/cotizacion/:id", "/factura/:id", "/cobro-automatico/:id", "/firma/:id"];
const MOVED_API = ["/api/cotizaciones/:id", "/api/contratos/:id", "/api/facturas/:id", "/api/cobro-automatico/:id", "/api/visitas/:id", "/api/visitas", "/api/disponibilidad"];

export const PHASE13_REDIRECTS: { source: string; destination: string; statusCode: 301 | 308 }[] = [
  { source: "/agenda", destination: "/cotizar", statusCode: 301 },
  ...MOVED_PAGES.map((source) => ({ source, destination: `${PORTAL_URL}${source}`, statusCode: 301 as const })),
  ...MOVED_API.map((source) => ({ source, destination: `${PORTAL_URL}${source}`, statusCode: 308 as const })),
];

const nextConfig: NextConfig = {
  output: "standalone",
  transpilePackages: ["@vijor/ui"],
  poweredByHeader: false,
  reactStrictMode: true,
  images: { formats: ["image/webp"] },
  redirects() {
    return Promise.resolve([...PHASE13_REDIRECTS, ...LEGACY_REDIRECTS.map(([source, destination]) => ({ source, destination, statusCode: 301 as const }))]);
  },
  headers() {
    return Promise.resolve([
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
          // phase 13: on Cloudflare Workers no edge Caddy fronts the site, so its headers move here (csp_web, HSTS
          // without preload, includeSubDomains as the edge sent it — runbook cutover.md §2 checks the zone first)
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          {
            key: "Content-Security-Policy",
            value:
              "default-src 'self'; script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; connect-src 'self' https://challenges.cloudflare.com; img-src 'self' data: blob:; media-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests",
          },
        ],
      },
    ]);
  },
};

export default nextConfig;
