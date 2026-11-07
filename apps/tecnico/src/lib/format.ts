/**
 * Display helpers of the PWA. Panamá is UTC-5 all year (no daylight saving): days are computed on the UTC instant
 * shifted by five hours, never with local-time `Date` methods (CONTRACT C7); clock texts use Intl with the zone.
 */
export const PANAMA_TZ = "America/Panama";
const PANAMA_OFFSET_MS = 5 * 60 * 60 * 1000;

function instant(value: string | Date): Date | null {
  const d = typeof value === "string" ? new Date(value) : value;
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Panamá calendar day `YYYY-MM-DD` of an instant ("" for an invalid date). */
export function panamaDay(value: string | Date): string {
  const d = instant(value);
  return d ? new Date(d.getTime() - PANAMA_OFFSET_MS).toISOString().slice(0, 10) : "";
}

const timeFormat = new Intl.DateTimeFormat("es-PA", { timeZone: PANAMA_TZ, hour: "numeric", minute: "2-digit" });
const dayFormat = new Intl.DateTimeFormat("es-PA", { timeZone: PANAMA_TZ, weekday: "long", day: "numeric", month: "long" });
const dateTimeFormat = new Intl.DateTimeFormat("es-PA", {
  timeZone: PANAMA_TZ,
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
});

/** "8:00 a. m." in Panamá time. */
export function formatTime(value: string): string {
  const d = instant(value);
  return d ? timeFormat.format(d) : value;
}

/** "lunes, 9 de noviembre" in Panamá time. */
export function formatDay(value: string): string {
  const d = instant(value);
  return d ? dayFormat.format(d) : value;
}

/** "lun, 9 nov, 8:00 a. m." in Panamá time. */
export function formatDateTime(value: string): string {
  const d = instant(value);
  return d ? dateTimeFormat.format(d) : value;
}

export function mapLink(address: string): string {
  return `https://maps.google.com/?q=${encodeURIComponent(address)}`;
}

export function telLink(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, "")}`;
}

/** WhatsApp chat link; a 7–8-digit Panamá number gets the 507 prefix (notificaciones' `waId` rule, N24). */
export function waLink(phone: string): string | null {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 7) return null;
  return `https://wa.me/${digits.length <= 8 ? `507${digits}` : digits}`;
}
