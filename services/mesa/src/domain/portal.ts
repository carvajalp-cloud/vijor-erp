import type { EquipmentType } from "./equipment.js";
import { OPEN_STATUSES, TICKET_STATUSES, type TicketStatus } from "./ticket.js";

/**
 * Phase 5 (CONTRACT §5.2, §8.3, D6): what a customer sees of the single queue in the portal.
 * Pure: the customer timeline keeps only messages and status changes (never internal notes,
 * system lines, escalations, SLA rows, attachments or visit rows), and the ticket filter of the list.
 */

/** `client_commands.op` values of the portal (the ledger targets the account: `targetId = accountId`). */
export const PORTAL_COMMAND_OPS = ["portal_ticket", "portal_message"] as const;
export type PortalCommandOp = (typeof PORTAL_COMMAND_OPS)[number];

/** Status names a person reads (portal and timeline rows; same words as the staff timeline). */
export const TICKET_STATUS_LABEL: Readonly<Record<TicketStatus, string>> = {
  nuevo: "Nuevo",
  asignado: "Asignado",
  en_proceso: "En proceso",
  esperando_cliente: "Esperando al cliente",
  en_sitio: "En sitio",
  resuelto: "Resuelto",
  cerrado: "Cerrado",
};

/** Equipment types as the portal shows them (Spanish of Panamá). */
export const EQUIPMENT_TYPE_LABEL: Readonly<Record<EquipmentType, string>> = {
  computadora: "Computadora",
  laptop: "Laptop",
  servidor: "Servidor",
  router: "Router",
  switch: "Switch",
  ap: "Punto de acceso",
  impresora: "Impresora",
  ups: "UPS",
  camara: "Cámara",
  otro: "Otro",
};

export const PORTAL_TICKET_FILTERS = ["abiertos", "resueltos", "todos"] as const;
export type PortalTicketFilter = (typeof PORTAL_TICKET_FILTERS)[number];

/** `?estado=` → ticket statuses: open ones, resolved/closed ones, or all. */
export function portalStatusFilter(estado: PortalTicketFilter): TicketStatus[] {
  switch (estado) {
    case "abiertos":
      return [...OPEN_STATUSES];
    case "resueltos":
      return ["resuelto", "cerrado"];
    default:
      return [...TICKET_STATUSES];
  }
}

/** A timeline row as stored (`ticket_events`). */
export interface TimelineRow {
  id: string;
  kind: string;
  direction: string;
  body: string | null;
  data: Record<string, unknown>;
  authorName: string | null;
  at: Date;
}

/** A timeline row as the customer reads it. */
export interface CustomerEvent {
  id: string;
  kind: "mensaje" | "estado";
  direction: "in" | "out" | null;
  authorName: string | null;
  body: string;
  at: string;
}

function statusOf(value: unknown): TicketStatus | undefined {
  return typeof value === "string" && (TICKET_STATUSES as readonly string[]).includes(value) ? (value as TicketStatus) : undefined;
}

/** "Estado: Nuevo → En proceso" from `data.from` / `data.to`; only the target when `from` is missing; null without a target. */
export function statusChangeText(data: Record<string, unknown>): string | null {
  const from = statusOf(data["from"]);
  const to = statusOf(data["to"]);
  if (!to) return null;
  return from && from !== to ? `Estado: ${TICKET_STATUS_LABEL[from]} → ${TICKET_STATUS_LABEL[to]}` : `Estado: ${TICKET_STATUS_LABEL[to]}`;
}

/**
 * The customer's view of a ticket timeline (D6): `mensaje` rows in/out and `estado` rows (text rebuilt
 * from the status labels, never the internal wording such as the resolution code); everything else is dropped.
 */
export function customerTimeline(rows: readonly TimelineRow[]): CustomerEvent[] {
  const out: CustomerEvent[] = [];
  for (const r of rows) {
    if (r.kind === "mensaje" && (r.direction === "in" || r.direction === "out")) {
      out.push({ id: r.id, kind: "mensaje", direction: r.direction, authorName: r.authorName, body: r.body ?? "", at: r.at.toISOString() });
    } else if (r.kind === "estado") {
      const body = statusChangeText(r.data);
      if (body) out.push({ id: r.id, kind: "estado", direction: null, authorName: r.authorName, body, at: r.at.toISOString() });
    }
  }
  return out;
}
