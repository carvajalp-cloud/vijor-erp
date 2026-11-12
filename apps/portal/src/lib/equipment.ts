import type { EquipmentItem } from "./schemas";

/**
 * Portal "Equipos" (Phase 8, CONTRACT §9.2): mesa's equipment register only — the commercial asset record (comodato
 * devices and customer devices registered by staff). Live state, backups and links left the ERP for Vijor NetOps
 * (ADR-0016), so there is nothing to merge. Pure.
 */
export interface EquipmentRow {
  key: string;
  hostname: string;
  typeLabel: string;
  os: string | null;
  siteName: string | null;
  /** mesa's portal status: `activo` or `desconocido` (retired items never reach the portal). */
  status: string;
}

export function equipmentRows(items: readonly EquipmentItem[]): EquipmentRow[] {
  return items.map((item) => ({
    key: item.id,
    hostname: item.hostname.trim() || "—",
    typeLabel: item.typeLabel,
    os: item.os,
    siteName: item.siteName,
    status: item.status,
  }));
}
