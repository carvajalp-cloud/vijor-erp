import type { MetadataRoute } from "next";

import { publicEnv } from "@/lib/env";

/**
 * Every crawler is welcome, AI and search alike (named explicitly so a future default rule never shuts them out).
 * The tokenized document paths now answer a 301 to the portal (phase 13); they stay disallowed so no token is crawled.
 */
const BOTS = ["*", "GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "Claude-SearchBot", "PerplexityBot", "Google-Extended", "Googlebot", "Bingbot"];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: BOTS,
        allow: ["/"],
        disallow: ["/api/", "/agenda/", "/cotizacion/", "/firma/", "/factura/", "/cobro-automatico/"],
      },
    ],
    sitemap: `${publicEnv.siteUrl}/sitemap.xml`,
  };
}
