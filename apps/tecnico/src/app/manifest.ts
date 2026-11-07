import type { MetadataRoute } from "next";

import { t } from "@/lib/t";

/** `/manifest.webmanifest` (CONTRACT §10.1, N27): static, outside the middleware, precached by the service worker. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: t.app.name,
    short_name: t.app.shortName,
    description: t.app.description,
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#2E5BFF",
    lang: "es-PA",
    icons: [
      { src: "/icons/192", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/512", sizes: "512x512", type: "image/png", purpose: "any" },
    ],
  };
}
