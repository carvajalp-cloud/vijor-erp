/** Customer equipment inventory (decision 33): manual register + RMM sync by asset id → serial → hostname. */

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
export const EQUIPMENT_SOURCES = ["manual", "rmm"] as const;
export type EquipmentSource = (typeof EQUIPMENT_SOURCES)[number];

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

export function typeFromMonitoring(t: "server" | "workstation" | null | undefined): "servidor" | "computadora" {
  return t === "server" ? "servidor" : "computadora";
}

/** Which existing row an RMM item is: by asset id, else serial, else hostname (rows without asset id only). */
export function matchRmmItem(
  existing: readonly { id: string; assetId: string | null; serialNorm: string | null; hostnameNorm: string }[],
  item: { rmmAgentId: string; serial?: string | undefined; hostname: string },
): { by: "asset" | "serial" | "hostname"; id: string } | { by: "new" } {
  const byAsset = existing.find((e) => e.assetId === item.rmmAgentId);
  if (byAsset) return { by: "asset", id: byAsset.id };
  const serial = normalizeSerial(item.serial);
  const bySerial = serial === null ? undefined : existing.find((e) => e.serialNorm === serial);
  if (bySerial) return { by: "serial", id: bySerial.id };
  const host = normalizeHostname(item.hostname);
  const byHost = existing.find((e) => e.assetId === null && e.hostnameNorm === host);
  return byHost ? { by: "hostname", id: byHost.id } : { by: "new" };
}
