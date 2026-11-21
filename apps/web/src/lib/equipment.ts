import type { Product } from "./catalogo";
import { t } from "./t";

/** "Equipos y licencias": five product lines; the catalogue products hang from the line of their category. */
export const LINES = ["microsoft-365", "computadoras", "impresoras", "redes", "camaras"] as const;
export type LineSlug = (typeof LINES)[number];

export const BASE_PATH = "/equipos-y-licencias";

const CATEGORY_LINE: Record<Product["category"], LineSlug> = {
  computadoras: "computadoras",
  impresion: "impresoras",
  redes: "redes",
  camaras: "camaras",
  accesorios: "redes",
  otros: "redes",
};

export function isLine(slug: string): slug is LineSlug {
  return (LINES as readonly string[]).includes(slug);
}

export function lineOf(p: Pick<Product, "category">): LineSlug {
  return CATEGORY_LINE[p.category];
}

export function lineCopy(slug: LineSlug) {
  return t.equipment.lines[slug];
}

export function linePath(slug: LineSlug): string {
  return `${BASE_PATH}/${slug}`;
}

export function productPath(p: Pick<Product, "category" | "slug">): string {
  return `${linePath(lineOf(p))}/${p.slug}`;
}
