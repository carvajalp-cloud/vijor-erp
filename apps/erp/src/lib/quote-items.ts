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
  proyecto: "Otros",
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

/** "Mis productos": a saved line of ventas (`GET /item-presets`). */
export interface Preset {
  id: string;
  kind: ItemKind;
  description: string;
  unitPrice: string;
  billing: ItemBilling;
  usedCount: number;
}

/** What a quote asked (ventas `quotes.request`), to start a new quote from it ("Duplicar"). */
export interface QuoteInitial {
  supportPlanCode?: string | undefined;
  users?: number | undefined;
  internetSites?: string[] | undefined;
  internetLinks?: { site: string; monthlyPrice: string; speedMbps: number; carrier: string }[] | undefined;
  items?: { kind: string; description: string; qty: number; unitPrice: string; billing: string }[] | undefined;
  includeInstallation?: boolean | undefined;
  withoutItbms?: boolean | undefined;
}

const isKind = (k: string): k is ItemKind => (ITEM_KINDS as readonly string[]).includes(k);

/** The product lines of another quote as editable lines (unknown kinds are dropped, ventas would refuse them). */
export function initialItems(initial: QuoteInitial | undefined, key: () => number): ItemDraft[] {
  return (initial?.items ?? [])
    .filter((i) => isKind(i.kind))
    .slice(0, MAX_ITEMS)
    .map((i) => ({ key: key(), kind: i.kind as ItemKind, description: i.description, qty: String(i.qty), price: i.unitPrice, billing: i.billing === "mensual" ? "mensual" : "unico" }));
}

/** A quote's stored `request` → QuoteInitial; anything unexpected is ignored rather than trusted. */
export function toQuoteInitial(request: unknown): QuoteInitial | undefined {
  if (!request || typeof request !== "object") return undefined;
  const r = request as Record<string, unknown>;
  const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
  return {
    supportPlanCode: typeof r["supportPlanCode"] === "string" ? r["supportPlanCode"] : undefined,
    users: typeof r["users"] === "number" ? r["users"] : undefined,
    internetSites: arr(r["internetSites"]).filter((s): s is string => typeof s === "string"),
    internetLinks: arr(r["internetLinks"]).filter((l): l is NonNullable<QuoteInitial["internetLinks"]>[number] => !!l && typeof l === "object" && typeof (l as { site?: unknown }).site === "string"),
    items: arr(r["items"]).filter((i): i is NonNullable<QuoteInitial["items"]>[number] => !!i && typeof i === "object" && typeof (i as { description?: unknown }).description === "string"),
    includeInstallation: typeof r["includeInstallation"] === "boolean" ? r["includeInstallation"] : undefined,
    withoutItbms: r["withoutItbms"] === true ? true : undefined,
  };
}

const KIND_WORDS: [ItemKind, RegExp][] = [
  ["licencias", /licen|365|office|windows|antivirus|software|suscrip|google work/],
  ["impresoras", /impres|toner|tinta|cartucho|escaner|scanner|plotter/],
  ["camaras", /camar|cctv|dvr|nvr|vigilan/],
  ["redes", /red\b|redes|wifi|wi-fi|router|switch|cable|rack|access point|\bap\b|firewall|fortigate|ubiquiti|unifi|patch|fibra|ups/],
  ["computadoras", /comput|laptop|portatil|pc\b|desktop|monitor|teclado|mouse|disco|memoria|ram|ssd|servidor|tablet|imac|macbook/],
];

/** The likely kind of a typed product (the salesperson can change it); anything else is a job or project. */
export function guessKind(description: string): ItemKind {
  const t = description.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  return KIND_WORDS.find(([, re]) => re.test(t))?.[0] ?? "proyecto";
}
