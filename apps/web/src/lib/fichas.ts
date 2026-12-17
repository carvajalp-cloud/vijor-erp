/**
 * Phase 14: the service datasheets (docs/chat/fichas, copy in messages/es-PA.json → `fichas`). Pure: the page passes the
 * catalogue prices and the promise flags; a promise whose flag is off is left out (golden rule), and so is its PDF.
 */
import { t } from "./t";

export type FichaItem = (typeof t.fichas.items)[number];
export type FichaServers = typeof t.fichas.servers;

export interface FichaFlags {
  /** asistente_whatsapp_24_7 */
  asistente: boolean;
  /** reporte_mensual_automatico */
  reporte: boolean;
  /** garantia_30_dias */
  garantia: boolean;
  /** instalacion_3_cuotas */
  cuotas: boolean;
  /** servidores_tiempos (Phase 14, OFF until the owner confirms the 24/7 person and the response times) */
  servidoresTiempos: boolean;
}

export const SERVERS_SLUG = t.fichas.servers.slug;
export const FICHA_SLUGS: readonly string[] = [...t.fichas.items.map((i) => i.slug), SERVERS_SLUG];

/** home card id (home2027.services.items[].id) → datasheet slug */
export const SLUG_BY_CARD: Readonly<Record<string, string>> = Object.fromEntries(t.fichas.items.map((i) => [i.plan, i.slug]));

const REPORT = /reporte mensual|informe mensual/i;
const ROUND_THE_CLOCK = /24\/7/;

function noAllHours(s: string): string {
  return s.replace(/\s*24\/7/g, "").replace(/,? a cualquier hora/g, "");
}

/** The datasheet of one of the six services, with the promises whose flag is off left out. */
export function shownItem(item: FichaItem, f: FichaFlags): FichaItem {
  let it: FichaItem = { ...item, includes: item.includes.filter((i) => f.reporte || !REPORT.test(i.title)) };
  if (!f.asistente) {
    it = {
      ...it,
      name: noAllHours(it.name),
      tagline: noAllHours(it.tagline),
      steps: it.steps.map((s) => ({ ...s, text: noAllHours(s.text) })),
      includes: it.includes.map((i) => ({ ...i, title: noAllHours(i.title), text: noAllHours(i.text) })),
    };
  }
  return it;
}

/** The servers datasheet: without the flag, no 24/7 person, no response-time table and no "in 48 hours". */
export function shownServers(s: FichaServers, f: FichaFlags): FichaServers & { showTimes: boolean } {
  if (f.servidoresTiempos) return { ...s, showTimes: true };
  return {
    ...s,
    plans: s.plans.map((p) => ({ ...p, includes: p.includes.filter((i) => !ROUND_THE_CLOCK.test(i)) })),
    offer: s.offer.replace(/ en \d+ horas/, ""),
    showTimes: false,
  };
}

/** A PDF is linked only when every promise printed in it is on. */
export function pdfAvailable(slug: string, f: FichaFlags): boolean {
  if (slug === SERVERS_SLUG) return false; // not published yet (owner decision pending)
  if (slug === "asistente-microsoft-365") return f.asistente;
  if (slug === "internet-vigilado" || slug === "siempre-en-linea") return f.reporte;
  return true;
}

const usd = (n: number) => `US$${Number.isInteger(n) ? n : n.toFixed(2)}`;

/** The common conditions, built from the catalogue installation price and the flags (never a fixed sentence). */
export function commonConditions(installPrice: string | null, f: FichaFlags): string | null {
  if (!installPrice) return null;
  const l = t.fichas.labels;
  const install = Number(installPrice);
  let s = l.conditionsBase.replace("{install}", usd(install));
  if (f.cuotas) s += l.conditionsCuotas.replace("{cuota}", usd(Math.round((install / 3) * 100) / 100));
  s += l.conditionsTerm;
  if (f.garantia) s += l.conditionsGarantia;
  return `${s}.`;
}

export function serverConditions(installPrice: string | null): string | null {
  if (!installPrice) return null;
  const s = t.fichas.servers;
  return t.fichas.labels.serverConditions
    .replace("{install}", usd(Number(installPrice)))
    .replace("{months}", String(s.termMonths))
    .replace("{percent}", String(s.discount.percent))
    .replace("{from}", String(s.discount.from));
}

/** "Servidores (2):\n1. Windows Server 2022 · da a internet\n2. Ubuntu" — what the quote form relays to ventas. */
export function serverInventoryText(rows: { os: string; internet: boolean }[]): string {
  const f = t.fichas.serverForm;
  const lines = rows.map((r, n) => `${n + 1}. ${r.os}${r.internet ? ` · ${f.internetTag}` : ""}`);
  return [f.summary.replace("{count}", String(rows.length)), ...lines].join("\n");
}
