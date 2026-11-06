const PANAMA_TZ = "America/Panama";

/** "$300" for whole amounts, "$79.50" otherwise — prices are decimal strings from catalogo, never floats in the UI logic. */
export function money(amount: string | null | undefined): string {
  if (!amount) return "";
  const [int, dec] = amount.split(".");
  const whole = Number(int).toLocaleString("es-PA");
  return dec && Number(dec) > 0 ? `$${whole}.${dec}` : `$${whole}`;
}

const dayFmt = new Intl.DateTimeFormat("es-PA", { timeZone: PANAMA_TZ, weekday: "long", day: "numeric", month: "long" });
const timeFmt = new Intl.DateTimeFormat("es-PA", { timeZone: PANAMA_TZ, hour: "numeric", minute: "2-digit", hour12: true });
const dayKeyFmt = new Intl.DateTimeFormat("en-CA", { timeZone: PANAMA_TZ, year: "numeric", month: "2-digit", day: "2-digit" });

export function formatDay(iso: string): string {
  const s = dayFmt.format(new Date(iso));
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function formatTime(iso: string): string {
  return timeFmt.format(new Date(iso)).replace(/\s?([ap])\.?\s?m\.?/i, " $1. m.");
}

export function formatRange(startIso: string, durationMin: number): string {
  const end = new Date(new Date(startIso).getTime() + durationMin * 60_000).toISOString();
  return `${formatTime(startIso)} a ${formatTime(end)}`;
}

/** YYYY-MM-DD in Panamá, for grouping slots by day. */
export function dayKey(iso: string): string {
  return dayKeyFmt.format(new Date(iso));
}

export function groupByDay(slots: { startAt: string }[]): { day: string; label: string; slots: string[] }[] {
  const map = new Map<string, string[]>();
  for (const s of slots) {
    const key = dayKey(s.startAt);
    map.set(key, [...(map.get(key) ?? []), s.startAt]);
  }
  return [...map.entries()].map(([day, list]) => ({ day, label: formatDay(list[0]!), slots: list }));
}

export function whatsappLink(number: string, text?: string): string {
  const q = text ? `?text=${encodeURIComponent(text)}` : "";
  return `https://wa.me/${number}${q}`;
}
