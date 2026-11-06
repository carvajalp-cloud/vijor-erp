import type { MetadataRoute } from "next";

import { getProducts } from "@/lib/catalogo";
import { publicEnv } from "@/lib/env";
import { listGuides } from "@/lib/guides";
import { t } from "@/lib/t";

export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = publicEnv.siteUrl;
  const now = new Date();
  const fixed = ["", "/internet", "/soporte-ti", "/otros-servicios", "/catalogo", "/nosotros", "/contacto", "/agenda", "/terminos", "/privacidad", "/cookies"];
  const other = Object.keys(t.other.items).map((s) => `/otros-servicios/${s}`);
  const [products, internet, wifi] = await Promise.all([getProducts(), listGuides("internet"), listGuides("wifi")]);
  return [
    ...fixed.map((p) => ({ url: `${base}${p}`, lastModified: now, changeFrequency: "weekly" as const, priority: p === "" ? 1 : 0.8 })),
    ...other.map((p) => ({ url: `${base}${p}`, lastModified: now, changeFrequency: "monthly" as const, priority: 0.6 })),
    ...products.map((p) => ({ url: `${base}/catalogo/${p.slug}`, lastModified: now, changeFrequency: "monthly" as const, priority: 0.5 })),
    ...internet.map((g) => ({ url: `${base}/internet/${g.slug}`, lastModified: now, changeFrequency: "monthly" as const, priority: 0.5 })),
    ...wifi.map((g) => ({ url: `${base}/wifi/${g.slug}`, lastModified: now, changeFrequency: "monthly" as const, priority: 0.5 })),
  ];
}
