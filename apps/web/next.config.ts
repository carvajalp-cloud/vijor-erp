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
const LEGACY_REDIRECTS: [string, string][] = [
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
  ["/redes/monitoreo-de-red-y-network-guardian", "/soporte-ti"],
];

const nextConfig: NextConfig = {
  output: "standalone",
  transpilePackages: ["@vijor/ui"],
  poweredByHeader: false,
  reactStrictMode: true,
  images: { formats: ["image/webp"] },
  redirects() {
    return Promise.resolve(LEGACY_REDIRECTS.map(([source, destination]) => ({ source, destination, statusCode: 301 as const })));
  },
  headers() {
    return Promise.resolve([
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ]);
  },
};

export default nextConfig;
