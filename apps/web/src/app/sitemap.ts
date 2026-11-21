import type { MetadataRoute } from "next";

import { getProducts } from "@/lib/catalogo";
import { publicEnv } from "@/lib/env";
import { BASE_PATH, LINES, linePath, productPath } from "@/lib/equipment";
import { listGuides } from "@/lib/guides";

export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = publicEnv.siteUrl;
  const now = new Date();
  const fixed = ["", "/internet", "/soporte-ti", BASE_PATH, "/nosotros", "/contacto", "/agenda", "/terminos", "/privacidad", "/cookies"];
  const [products, internet, wifi] = await Promise.all([getProducts(), listGuides("internet"), listGuides("wifi")]);
  return [
    ...fixed.map((p) => ({ url: `${base}${p}`, lastModified: now, changeFrequency: "weekly" as const, priority: p === "" ? 1 : 0.8 })),
    ...LINES.map((l) => ({ url: `${base}${linePath(l)}`, lastModified: now, changeFrequency: "monthly" as const, priority: 0.6 })),
    ...products.filter((p) => p.active).map((p) => ({ url: `${base}${productPath(p)}`, lastModified: now, changeFrequency: "monthly" as const, priority: 0.5 })),
    ...internet.map((g) => ({ url: `${base}/internet/${g.slug}`, lastModified: now, changeFrequency: "monthly" as const, priority: 0.5 })),
    ...wifi.map((g) => ({ url: `${base}/wifi/${g.slug}`, lastModified: now, changeFrequency: "monthly" as const, priority: 0.5 })),
  ];
}
