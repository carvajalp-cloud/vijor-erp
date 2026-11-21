import type { MetadataRoute } from "next";

import { getProducts } from "@/lib/catalogo";
import { CONTENT_UPDATED, PRODUCTS_UPDATED, contentDate } from "@/lib/content-dates";
import { publicEnv } from "@/lib/env";
import { productPath } from "@/lib/equipment";
import { listAllGuides } from "@/lib/guides";

export const revalidate = 3600;

/** lastmod = the date the page's content changed (content-dates.ts, guide frontmatter), never the request time. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = publicEnv.siteUrl;
  const [products, guides] = await Promise.all([getProducts(), listAllGuides()]);
  return [
    ...Object.keys(CONTENT_UPDATED).map((p) => ({ url: `${base}${p === "/" ? "" : p}`, lastModified: contentDate(p), priority: p === "/" ? 1 : 0.8 })),
    ...products.filter((p) => p.active).map((p) => ({ url: `${base}${productPath(p)}`, lastModified: new Date(`${PRODUCTS_UPDATED}T00:00:00-05:00`), priority: 0.5 })),
    ...guides.map((g) => ({ url: `${base}/${g.section}/${g.slug}`, lastModified: new Date(`${g.updated}T00:00:00-05:00`), priority: 0.5 })),
  ];
}
