/**
 * A3 (ADR-0017): the "Otros productos y servicios" lines of the quote form. The kinds and labels mirror
 * `@vijor/events` ITEM_KINDS / ITEM_KIND_LABEL (the ERP does not depend on the events package; ventas validates every
 * line again and prices it). Change both together.
 */
export const ITEM_KINDS = ["computadoras", "impresoras", "redes", "camaras", "licencias", "proyecto"] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];
export type ItemBilling = "unico" | "mensual";

export const ITEM_KIND_LABEL: Readonly<Record<ItemKind, string>> = {
  computadoras: "Computadoras",
  impresoras: "Impresoras",
  redes: "Redes y wifi",
  camaras: "Cámaras",
  licencias: "Microsoft 365 y licencias",
  proyecto: "Trabajo o proyecto",
};

/** Licences are usually a monthly subscription; everything else is usually a one-time sale. The salesperson can change it. */
export const DEFAULT_BILLING: Readonly<Record<ItemKind, ItemBilling>> = {
  computadoras: "unico",
  impresoras: "unico",
  redes: "unico",
  camaras: "unico",
  licencias: "mensual",
  proyecto: "unico",
};

/** ventas limits (priceTerms.items). */
export const MAX_ITEMS = 50;
export const ITEM_DESCRIPTION_MAX = 200;

export interface ItemDraft {
  key: number;
  kind: ItemKind;
  description: string;
  qty: string;
  price: string;
  billing: ItemBilling;
}

export interface ItemLine {
  kind: ItemKind;
  description: string;
  qty: number;
  unitPrice: string;
  billing: ItemBilling;
}

const PRICE_RE = /^\d{1,6}(\.\d{1,2})?$/;

/** What a line still lacks, in the salesperson's words; [] = complete. */
export function itemMissing(i: ItemDraft): string[] {
  const out: string[] = [];
  if (i.description.trim().length === 0) out.push("descripción");
  if (!/^\d{1,5}$/.test(i.qty.trim()) || Number(i.qty) < 1 || Number(i.qty) > 10_000) out.push("cantidad");
  if (!PRICE_RE.test(i.price.trim()) || Number(i.price) <= 0) out.push("precio unitario");
  return out;
}

/** The complete lines as ventas expects them (`items[]`); incomplete ones are left out (the form blocks sending). */
export function itemLines(items: readonly ItemDraft[]): ItemLine[] {
  return items
    .filter((i) => itemMissing(i).length === 0)
    .map((i) => ({ kind: i.kind, description: i.description.trim().slice(0, ITEM_DESCRIPTION_MAX), qty: Number(i.qty), unitPrice: i.price.trim(), billing: i.billing }));
}

/** A new empty line of a kind (quantity 1, the usual billing of the kind). */
export function newItem(key: number, kind: ItemKind): ItemDraft {
  return { key, kind, description: "", qty: "1", price: "", billing: DEFAULT_BILLING[kind] };
}
