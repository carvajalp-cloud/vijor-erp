import type { NextConfig } from "next";

/**
 * Customer portal (Phase 5, CONTRACT §12.1): a BFF — server components and route handlers call the services with the
 * session token; the browser never holds a token or a service URL (tecnico pattern, ADR-0010). No service worker.
 */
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
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ]);
  },
};

export default nextConfig;
