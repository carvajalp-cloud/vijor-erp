import { toPanama } from "./time.js";

/**
 * Small text rules of the help desk (pure): event-safe clipping, WhatsApp digits within the
 * event bounds, and Panamá dates in Spanish for timeline entries and error messages.
 */

const WEEKDAYS_ES = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"] as const;
const MONTHS_ES = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
] as const;

const two = (n: number): string => String(n).padStart(2, "0");

/**
 * At most `max` UTF-16 units (the unit zod's `.max()` counts), ending with "…" when cut; never
 * splits a surrogate pair.
 */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  let out = "";
  for (const ch of text) {
    if (out.length + ch.length > max - 1) break;
    out += ch;
  }
  return `${out}…`;
}

/** The digits of a phone as typed when they can be a WhatsApp number of the events (6–20 digits), else null. */
export function whatsappDigits(phone: string | null | undefined): string | null {
  const d = (phone ?? "").replace(/\D/g, "");
  return d.length >= 6 && d.length <= 20 ? d : null;
}

/** "viernes 13 de noviembre, 8:00 a. m." (Panamá time). */
export function fmtWhen(at: Date): string {
  const p = toPanama(at);
  const hour = p.hour % 12 === 0 ? 12 : p.hour % 12;
  const half = p.hour < 12 ? "a. m." : "p. m.";
  return `${WEEKDAYS_ES[p.weekday]!} ${p.day} de ${MONTHS_ES[p.month - 1]!}, ${hour}:${two(p.minute)} ${half}`;
}

/** "viernes 4 de diciembre" (Panamá day of `at`). */
export function fmtDay(at: Date): string {
  const p = toPanama(at);
  return `${WEEKDAYS_ES[p.weekday]!} ${p.day} de ${MONTHS_ES[p.month - 1]!}`;
}

/** "05/11/2026 07:00" (Panamá time). */
export function fmtDateTime(at: Date): string {
  const p = toPanama(at);
  return `${two(p.day)}/${two(p.month)}/${p.year} ${two(p.hour)}:${two(p.minute)}`;
}
