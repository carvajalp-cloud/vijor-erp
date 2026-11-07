import type { NextConfig } from "next";

/** Static shell pages (CONTRACT N26): identical for every user, the only HTML the service worker may cache. */
const SHELL_PATHS = ["/", "/visita", "/tickets", "/ticket", "/pendientes", "/cuenta", "/offline"];

const nextConfig: NextConfig = {
  output: "standalone",
  transpilePackages: ["@vijor/ui"],
  poweredByHeader: false,
  reactStrictMode: true,
  headers() {
    return Promise.resolve([
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          // Check-in reads the position and "Tomar foto" opens the camera: never apps/web's deny-all policy (trap #51).
          { key: "Permissions-Policy", value: "geolocation=(self), camera=(self)" },
        ],
      },
      ...SHELL_PATHS.map((source) => ({ source, headers: [{ key: "x-vijor-shell", value: "1" }] })),
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
    ]);
  },
};

export default nextConfig;
