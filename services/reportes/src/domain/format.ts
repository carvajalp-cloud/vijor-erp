import { Decimal, dec } from "./money.js";
import { panamaParts, parsePeriod } from "./time.js";

/** es-PA labels for the report (CONTRACT §8.1, §9). No locale API: everything by hand. */

const MONTHS_ES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"] as const;

const pad2 = (n: number): string => String(n).padStart(2, "0");

/** "1234.5" → "$1,234.50"; "-45.25" → "-$45.25" (half-up to the cent). */
export function fmtMoney(amount: string): string {
  const v = dec(amount).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const [int = "0", cents = "00"] = v.abs().toFixed(2).split(".");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${v.isNegative() && !v.isZero() ? "-" : ""}$${grouped}.${cents}`;
}

/** 66.7 → "66.7 %"; 100 → "100 %". */
export function fmtPercent(p: number): string {
  return `${String(p)} %`;
}

/** "2026-11" → "noviembre de 2026". */
export function periodLabel(period: string): string {
  const { year, month } = parsePeriod(period);
  return `${MONTHS_ES[month - 1] ?? ""} de ${year}`;
}

/** A `Date` (Panamá date of it), a "YYYY-MM-DD" Panamá day or an ISO instant. */
function dateParts(at: Date | string): { year: number; month: number; day: number } {
  if (typeof at === "string") {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(at);
    if (m) return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
    const d = new Date(at);
    if (Number.isNaN(d.getTime())) throw new RangeError(`invalid date ${at}`);
    return panamaParts(d);
  }
  return panamaParts(at);
}

/** "1 de diciembre de 2026" */
export function fmtDate(at: Date | string): string {
  const p = dateParts(at);
  return `${p.day} de ${MONTHS_ES[p.month - 1] ?? ""} de ${p.year}`;
}

/** "01/12/2026" */
export function fmtShortDate(at: Date | string): string {
  const p = dateParts(at);
  return `${pad2(p.day)}/${pad2(p.month)}/${p.year}`;
}

/** 80 → "1 h 20 min"; 45 → "45 min"; 120 → "2 h"; 0 → "0 min". */
export function fmtMinutes(min: number): string {
  const m = Math.max(0, Math.round(min));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (h === 0) return `${r} min`;
  return r === 0 ? `${h} h` : `${h} h ${r} min`;
}

const INVOICE_STATUS: Record<string, string> = {
  pendiente: "Pendiente",
  emitida: "Pendiente",
  vencida: "Vencida",
  pagada: "Pagada",
  acreditada: "Acreditada",
};

const TICKET_STATUS: Record<string, string> = {
  nuevo: "Nuevo",
  asignado: "Asignado",
  en_proceso: "En proceso",
  esperando_cliente: "Esperando tu respuesta",
  en_sitio: "En sitio",
  resuelto: "Resuelto",
  cerrado: "Cerrado",
};

/** Status label people read; an unknown status is shown as stored. `emitida` (read model) reads "Pendiente". */
export function statusLabel(kind: "factura" | "ticket", status: string): string {
  const table = kind === "factura" ? INVOICE_STATUS : TICKET_STATUS;
  return table[status] ?? status;
}

export const EQUIPMENT_TYPE_LABELS: Readonly<Record<string, string>> = {
  computadora: "Computadoras",
  laptop: "Laptops",
  servidor: "Servidores",
  router: "Routers",
  switch: "Switches",
  ap: "Puntos de acceso",
  impresora: "Impresoras",
  ups: "UPS",
  camara: "Cámaras",
  otro: "Otros",
};

/** Display order of the equipment types (mesa's `EQUIPMENT_TYPES`). */
export const EQUIPMENT_TYPE_ORDER = Object.keys(EQUIPMENT_TYPE_LABELS);

export function equipmentTypeLabel(type: string): string {
  return EQUIPMENT_TYPE_LABELS[type] ?? "Otros";
}
