import type { NextConfig } from "next";

/**
 * Permanent (301) redirects of retired URLs. "Otros servicios" and the flat /catalogo became "Equipos y licencias"
 * (2026-11-20); product URLs keep their slug under their line. Old VilmIA index pages point to their closest page.
 */
const EQ = "/equipos-y-licencias";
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
  ["/otros-servicios", EQ],
  ["/otros-servicios/microsoft-365", `${EQ}/microsoft-365`],
  ["/otros-servicios/equipos", `${EQ}/computadoras`],
  ["/otros-servicios/camaras", `${EQ}/camaras`],
  ["/otros-servicios/impresion", `${EQ}/impresoras`],
  ["/otros-servicios/:rest*", EQ],
  ["/catalogo", EQ],
  ...Object.entries(PRODUCT_LINE).map(([slug, line]): [string, string] => [`/catalogo/${slug}`, `${EQ}/${line}/${slug}`]),
  ["/catalogo/:rest*", EQ],
  // VilmIA-era index pages (their guides are restored at the original URLs)
  ["/internet-empresarial", "/internet"],
  ["/wifi-administrado", "/internet"],
  ["/microsoft", `${EQ}/microsoft-365`],
  ["/equipos", `${EQ}/computadoras`],
  ["/soluciones-de-impresion", `${EQ}/impresoras`],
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
  images: { formats: ["image/avif", "image/webp"] },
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
