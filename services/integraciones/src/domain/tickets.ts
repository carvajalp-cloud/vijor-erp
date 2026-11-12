/**
 * CONTRACT §6.3: what integraciones does with NetOps ticket deliveries. mesa decides the ticket shape (its own
 * `domain/netops.ts`); integraciones decides whether a ticket is asked for at all and what note goes with an update.
 */
export type AccountStatus = "activo" | "suspendido" | "cancelado";
export type TicketRequestDecision = "crear" | "pendiente" | "descartar_cuenta_no_activa" | "descartar_sede_ajena";

export function ticketRequestDecision(input: {
  account: { status: AccountStatus } | null;
  siteId?: string | undefined;
  siteKnown: boolean;
}): TicketRequestDecision {
  if (!input.account) return "pendiente";
  if (input.account.status !== "activo") return "descartar_cuenta_no_activa";
  if (input.siteId !== undefined && !input.siteKnown) return "descartar_sede_ajena";
  return "crear";
}

export type TicketUpdateDecision = "pendiente" | "nota" | "resuelto";

export function ticketUpdateDecision(input: {
  known: { status: "abierto" | "resuelto" } | null;
  type: "ticket.updated" | "incident.resolved";
  status?: "open" | "acknowledged" | "resolved" | undefined;
}): TicketUpdateDecision {
  if (!input.known) return "pendiente";
  const resolves = input.type === "incident.resolved" || input.status === "resolved";
  if (!resolves) return "nota";
  return input.known.status === "resuelto" ? "nota" : "resuelto";
}

/** The note of a resolution NetOps reported again for a ticket already resolved here. */
export const REPEATED_RESOLUTION_NOTE = "NetOps volvió a reportar la resolución.";

/** 0 → "menos de 1 min", 61 → "1 h 1 min", 1440 → "24 h". */
export function fmtDuration(min: number): string {
  const m = Math.max(0, Math.floor(min));
  if (m < 1) return "menos de 1 min";
  const h = Math.floor(m / 60);
  const rest = m % 60;
  if (h === 0) return `${rest} min`;
  return rest === 0 ? `${h} h` : `${h} h ${rest} min`;
}

export function resolutionNote(input: { durationMin: number; cause?: string | undefined; link: boolean }): string {
  const head = input.link ? `Resuelto en Vijor NetOps tras ${fmtDuration(input.durationMin)} sin servicio.` : "Resuelto en Vijor NetOps.";
  const cause = input.cause?.trim();
  return cause ? `${head} Causa: ${cause}` : head;
}

export function claimNote(input: { claimNumber: string; creditRequested: boolean }): string {
  const base = `Reclamo al operador registrado en Vijor NetOps: número ${input.claimNumber}.`;
  return input.creditRequested ? `${base} Se pidió al operador el crédito por el tiempo sin servicio.` : base;
}
