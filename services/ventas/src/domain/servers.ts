/**
 * Phase 14 (Servidores vigilados) — pure rules of the server inventory a lead brings and of the free scan report.
 * No I/O. The proposal money lives in `serviceProposal.ts`; this file only describes what the customer has.
 */
import { SERVER_PLAN_CODES, type ServerPlanCode } from "@vijor/events";

export { SERVER_PLAN_CODES, type ServerPlanCode };

/** What the server does for the business (asked on /cotizar and in the ERP; «otro» when unknown). */
export const SERVER_ROLES = ["archivos", "dominio", "correo", "base_datos", "web", "aplicaciones", "respaldo", "otro"] as const;
export type ServerRole = (typeof SERVER_ROLES)[number];
export const SERVER_ROLE_LABEL: Readonly<Record<ServerRole, string>> = {
  archivos: "Archivos compartidos",
  dominio: "Dominio y usuarios",
  correo: "Correo",
  base_datos: "Base de datos",
  web: "Sitio web",
  aplicaciones: "Programas del negocio",
  respaldo: "Respaldos",
  otro: "Otro",
};

/** At most this many servers per lead form (more = a conversation, not a form). */
export const MAX_INVENTORY_SERVERS = 30;
/** Most servers one proposal prices (all plans together). */
export const MAX_PROPOSAL_SERVERS = 500;

export interface ServerInventoryItem {
  name?: string | undefined;
  /** system and version as the customer knows it: «Windows Server 2019», «Ubuntu 22.04» */
  os: string;
  role?: ServerRole | undefined;
  /** reachable from the internet (web site, mail, remote access): one severity level up */
  internet: boolean;
}

export interface InventorySummary {
  count: number;
  internetFacing: number;
  /** system → how many, largest first */
  bySystem: { os: string; count: number }[];
}

/** The lead card's one-line view of the inventory. */
export function inventorySummary(items: readonly ServerInventoryItem[]): InventorySummary {
  const by = new Map<string, number>();
  for (const s of items) by.set(s.os, (by.get(s.os) ?? 0) + 1);
  return {
    count: items.length,
    internetFacing: items.filter((s) => s.internet).length,
    bySystem: [...by.entries()].map(([os, count]) => ({ os, count })).sort((a, b) => b.count - a.count || a.os.localeCompare(b.os)),
  };
}

/** Free scan («escaneo gratis», datasheet entry offer): up to this many servers, report as a PDF. */
export const FREE_SCAN_MAX_SERVERS = 3;
export const SCAN_REPORT_MAX_BYTES = 4 * 1024 * 1024;

/** A PDF starts with «%PDF-»; anything else is refused before it reaches storage. */
export function isPdf(bytes: Buffer): boolean {
  return bytes.length >= 5 && bytes.subarray(0, 5).toString("latin1") === "%PDF-";
}

/** Storage key of a scan report: one folder per lead, one file per upload. */
export function scanReportKey(leadId: string, id: string): string {
  return `escaneos/${leadId}/${id}.pdf`;
}

/**
 * Volume rule of the server plans (catalogue parameters VOLUME_MIN_QTY / VOLUME_DISCOUNT, datasheet: −15 % from 10
 * servers). The threshold counts every server of the proposal, whatever the plan. Returns the rate as a decimal string
 * ("0" when it does not apply or the parameters are missing or malformed).
 */
export function volumeRate(params: Readonly<Record<string, string>>, totalServers: number): string {
  const min = Number(params["VOLUME_MIN_QTY"]);
  const rate = params["VOLUME_DISCOUNT"];
  if (!Number.isInteger(min) || min < 1 || rate === undefined || !/^0(\.\d{1,4})?$/.test(rate)) return "0";
  return totalServers >= min ? rate : "0";
}
