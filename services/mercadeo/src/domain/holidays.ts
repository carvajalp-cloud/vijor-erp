/**
 * Official public holidays of Panamá (días de fiesta y duelo nacional), copied from
 * services/mesa/src/domain/holidays-pa.ts (CONTRACT D21, §8.2). No I/O: a later year needs a code change in both
 * services (mesa also keeps an editable table). Carnival Monday/Tuesday and Good Friday move with Easter.
 */
export const PANAMA_HOLIDAYS: ReadonlyArray<{ day: string; name: string }> = [
  { day: "2026-01-01", name: "Año Nuevo" },
  { day: "2026-01-09", name: "Día de los Mártires" },
  { day: "2026-02-16", name: "Lunes de Carnaval" },
  { day: "2026-02-17", name: "Martes de Carnaval" },
  { day: "2026-04-03", name: "Viernes Santo" },
  { day: "2026-05-01", name: "Día del Trabajo" },
  { day: "2026-11-03", name: "Separación de Panamá de Colombia" },
  { day: "2026-11-04", name: "Día de los Símbolos Patrios" },
  { day: "2026-11-05", name: "Día de Colón" },
  { day: "2026-11-10", name: "Primer Grito de Independencia" },
  { day: "2026-11-28", name: "Independencia de Panamá de España" },
  { day: "2026-12-08", name: "Día de la Madre" },
  { day: "2026-12-20", name: "Día de Duelo Nacional" },
  { day: "2026-12-25", name: "Navidad" },
  { day: "2027-01-01", name: "Año Nuevo" },
  { day: "2027-01-09", name: "Día de los Mártires" },
  { day: "2027-02-08", name: "Lunes de Carnaval" },
  { day: "2027-02-09", name: "Martes de Carnaval" },
  { day: "2027-03-26", name: "Viernes Santo" },
  { day: "2027-05-01", name: "Día del Trabajo" },
  { day: "2027-11-03", name: "Separación de Panamá de Colombia" },
  { day: "2027-11-04", name: "Día de los Símbolos Patrios" },
  { day: "2027-11-05", name: "Día de Colón" },
  { day: "2027-11-10", name: "Primer Grito de Independencia" },
  { day: "2027-11-28", name: "Independencia de Panamá de España" },
  { day: "2027-12-08", name: "Día de la Madre" },
  { day: "2027-12-20", name: "Día de Duelo Nacional" },
  { day: "2027-12-25", name: "Navidad" },
];

/** The holiday dates ("YYYY-MM-DD", Panamá) the send window skips (§8.2.3). */
export const PA_HOLIDAYS: ReadonlySet<string> = new Set(PANAMA_HOLIDAYS.map((h) => h.day));

export function isHolidayPa(isoDate: string): boolean {
  return PA_HOLIDAYS.has(isoDate);
}
