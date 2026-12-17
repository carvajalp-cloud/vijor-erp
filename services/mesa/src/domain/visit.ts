import { toPanama } from "./time.js";

/** On-site visits (pre-sale, support, preventive): status machine, device clock and small rules. */

export const VISIT_STATUSES = ["confirmada", "en_camino", "en_sitio", "hecha", "no_show", "cancelada"] as const;
export const VISIT_KINDS = ["preventa", "soporte", "preventiva", "instalacion"] as const;
export type VisitStatus = (typeof VISIT_STATUSES)[number];
/** A1 (D10): quote status of a billable extra visit (`visits.extra_quote_status`; null on old rows = "pendiente"). */
export const EXTRA_QUOTE_STATUSES = ["pendiente", "enviada", "aceptada", "rechazada", "anulada"] as const;
export type ExtraQuoteStatus = (typeof EXTRA_QUOTE_STATUSES)[number];
export type VisitKind = (typeof VISIT_KINDS)[number];
/** `client_commands.op`: every command that carries a clientEventId (N3). */
export const CLIENT_COMMAND_OPS = [
  "checkin",
  "checkout",
  "no_show",
  "visit_note",
  "photo",
  "ticket_status",
  "ticket_resolve",
  "ticket_event",
  "equipment_create",
  "equipment_update",
  "depart",
] as const;
export type ClientCommandOp = (typeof CLIENT_COMMAND_OPS)[number];
export type VisitOp = "checkin" | "checkout" | "no_show" | "cancel" | "depart";
export type VisitTransition = { ok: true; to: VisitStatus } | { ok: false; code: "already_done" | "checkin_required" | "visit_closed" };

/** Plan B (Pablo 16-12): the installation checklist of the "Acta de instalación y recepción de servicio". */
export const INSTALL_CHECKS = [
  { code: "internet", label: "Conexión a internet verificada en el sitio" },
  { code: "wifi", label: "Wi-Fi verificado en las áreas acordadas" },
  { code: "equipos", label: "Equipos instalados, encendidos y etiquetados" },
  { code: "servicios", label: "Servicios contratados configurados y probados" },
  { code: "accesos", label: "Accesos y credenciales entregados al cliente" },
  { code: "soporte", label: "Se explicó cómo pedir soporte (WhatsApp, portal y horario)" },
] as const;
export const INSTALL_CHECK_CODES = INSTALL_CHECKS.map((c) => c.code) as [string, ...string[]];

/** A check-in more than this before the scheduled start is flagged `early` (N34: still accepted). */
export const EARLY_CHECKIN_HOURS = 12;

const MINUTE_MS = 60_000;
const go = (to: VisitStatus): VisitTransition => ({ ok: true, to });
const no = (code: "already_done" | "checkin_required" | "visit_closed"): VisitTransition => ({ ok: false, code });

const TRANSITIONS: Readonly<Record<VisitOp, Readonly<Record<VisitStatus, VisitTransition>>>> = {
  // O12: "Voy en camino" (only from confirmada; once on the way or later it is a no-op)
  depart: {
    confirmada: go("en_camino"),
    en_camino: no("already_done"),
    en_sitio: no("already_done"),
    hecha: no("already_done"),
    no_show: no("visit_closed"),
    cancelada: no("visit_closed"),
  },
  checkin: {
    confirmada: go("en_sitio"),
    en_camino: go("en_sitio"),
    en_sitio: no("already_done"),
    hecha: no("already_done"),
    no_show: no("visit_closed"),
    cancelada: no("visit_closed"),
  },
  checkout: {
    confirmada: no("checkin_required"),
    en_camino: no("checkin_required"),
    en_sitio: go("hecha"),
    hecha: no("already_done"),
    no_show: no("visit_closed"),
    cancelada: no("visit_closed"),
  },
  no_show: {
    confirmada: go("no_show"),
    en_camino: go("no_show"),
    en_sitio: no("visit_closed"),
    hecha: no("visit_closed"),
    no_show: no("already_done"),
    cancelada: no("visit_closed"),
  },
  cancel: {
    confirmada: go("cancelada"),
    en_camino: go("cancelada"),
    en_sitio: no("visit_closed"),
    hecha: no("visit_closed"),
    no_show: no("visit_closed"),
    cancelada: no("already_done"),
  },
};

export function visitTransition(status: VisitStatus, op: VisitOp): VisitTransition {
  return TRANSITIONS[op][status];
}

/** N4: `clamp(at + (sentAt ? receivedAt − sentAt : 0), notBefore, receivedAt)`. */
export function correctDeviceTime(i: { at: Date; sentAt?: Date | undefined; receivedAt: Date; notBefore: Date }): Date {
  const offset = i.sentAt ? i.receivedAt.getTime() - i.sentAt.getTime() : 0;
  const t = i.at.getTime() + offset;
  return new Date(Math.min(Math.max(t, i.notBefore.getTime()), i.receivedAt.getTime()));
}

/** soporte | preventiva count toward the included visits of the month; preventa never (decision 28). */
export function countsTowardQuota(kind: VisitKind): boolean {
  return kind === "soporte" || kind === "preventiva";
}

/** late: more than `graceMin` after the start; early: more than 12 h before it. */
export function checkinFlags(checkinAt: Date, scheduledAt: Date, graceMin: number): { late: boolean; early: boolean } {
  const delta = checkinAt.getTime() - scheduledAt.getTime();
  return { late: delta > graceMin * MINUTE_MS, early: -delta > EARLY_CHECKIN_HOURS * 60 * MINUTE_MS };
}

/** BullMQ id of the missing check-in watch (no ":"). */
export function checkinWatchJobId(visitId: string): string {
  return `checkin-watch-${visitId}`;
}

const two = (n: number): string => String(n).padStart(2, "0");

/** A ticketless visit note as appended to `visits.notes`: "[dd/mm hh:mm] texto" in Panamá time (F5.5). */
export function formatVisitNote(at: Date, text: string): string {
  const p = toPanama(at);
  return `[${two(p.day)}/${two(p.month)} ${two(p.hour)}:${two(p.minute)}] ${text.trim()}`;
}

export function appendVisitNote(existing: string | null, line: string): string {
  return existing ? `${existing}\n${line}` : line;
}
