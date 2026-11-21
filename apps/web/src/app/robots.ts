import type { MetadataRoute } from "next";

import { publicEnv } from "@/lib/env";

/**
 * Every crawler is welcome, AI and search alike (named explicitly so a future default rule never shuts them out).
 * /agenda (the public booking page, in the sitemap) is allowed; only the per-visit token pages under /agenda/ are not.
 */
const BOTS = ["*", "GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "Claude-SearchBot", "PerplexityBot", "Google-Extended", "Googlebot", "Bingbot"];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: BOTS,
        allow: ["/", "/agenda$"],
        disallow: ["/api/", "/agenda/", "/cotizacion/", "/firma/", "/factura/", "/cobro-automatico/"],
      },
    ],
    sitemap: `${publicEnv.siteUrl}/sitemap.xml`,
  };
}
