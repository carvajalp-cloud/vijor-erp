import type { MetadataRoute } from "next";

import { CONTENT_UPDATED, contentDate } from "@/lib/content-dates";
import { publicEnv } from "@/lib/env";
import { listAllGuides } from "@/lib/guides";

export const revalidate = 3600;

/** lastmod = the date the page's content changed (content-dates.ts, guide frontmatter), never the request time. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = publicEnv.siteUrl;
  const guides = await listAllGuides();
  return [
    ...Object.keys(CONTENT_UPDATED).map((p) => ({ url: `${base}${p === "/" ? "" : p}`, lastModified: contentDate(p), priority: p === "/" ? 1 : 0.8 })),
    ...guides.map((g) => ({ url: `${base}/${g.section}/${g.slug}`, lastModified: new Date(`${g.updated}T00:00:00-05:00`), priority: 0.5 })),
  ];
}
