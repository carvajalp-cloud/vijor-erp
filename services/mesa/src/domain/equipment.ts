/**
 * Customer equipment register (decision 33): the commercial asset record (comodato devices, customer devices registered
 * by staff or the PWA). Phase 8 (D13): the technical inventory lives in Vijor NetOps; `source = rmm` rows are history
 * (retired by the Phase-8 migration) and new rows are always `manual`.
 */

export const EQUIPMENT_TYPES = [
  "computadora",
  "laptop",
  "servidor",
  "router",
  "switch",
  "ap",
  "impresora",
  "ups",
  "camara",
  "otro",
] as const;
export type EquipmentType = (typeof EQUIPMENT_TYPES)[number];
export const EQUIPMENT_STATUSES = ["activo", "retirado", "desconocido"] as const;
export type EquipmentStatus = (typeof EQUIPMENT_STATUSES)[number];
/** `rmm` = historical rows of the Phase-3 RMM sync (readable, never written since Phase 8). */
export const EQUIPMENT_SOURCES = ["manual", "rmm"] as const;
export type EquipmentSource = (typeof EQUIPMENT_SOURCES)[number];

/** A retired row never holds its serial: a device can be registered again (Phase 8, B3; `equipment_serial_uq` predicate). */
export function holdsSerial(status: EquipmentStatus): boolean {
  return status !== "retirado";
}

/** trim, uppercase, strip spaces and dashes; "" → null. */
export function normalizeSerial(serial: string | null | undefined): string | null {
  if (serial === null || serial === undefined) return null;
  const s = serial.trim().toUpperCase().replace(/[\s-]+/g, "");
  return s === "" ? null : s;
}

/** trim, lowercase. */
export function normalizeHostname(hostname: string): string {
  return hostname.trim().toLowerCase();
}
