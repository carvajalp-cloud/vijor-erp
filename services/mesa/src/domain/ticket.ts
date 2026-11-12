import { INCIDENT_RULES, normalize } from "./classify.js";
import { type SlaCalendar, isOpenAt } from "./sla.js";

/** The single ticket queue (docs/data-model.md § mesa): vocabularies, transitions and small rules. */

export const TICKET_STATUSES = ["nuevo", "asignado", "en_proceso", "esperando_cliente", "en_sitio", "resuelto", "cerrado"] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];
export const OPEN_STATUSES: readonly TicketStatus[] = ["nuevo", "asignado", "en_proceso", "esperando_cliente", "en_sitio"];
export const TICKET_CHANNELS = ["whatsapp", "email", "portal", "rmm", "manual", "monitor"] as const;
export type TicketChannel = (typeof TICKET_CHANNELS)[number];
/** A1 (D27): `incidente_seguridad` is set only by the security confirmation (never by classify() or a manual ticket). */
export const TICKET_KINDS = ["incidente", "solicitud", "mantenimiento", "alerta_rmm", "enlace", "incidente_seguridad"] as const;
export type TicketKind = (typeof TICKET_KINDS)[number];
export const TICKET_PRIORITIES = ["baja", "media", "alta", "critica"] as const;
export type TicketPriority = (typeof TICKET_PRIORITIES)[number];
export const PRIORITY_RANK: Readonly<Record<TicketPriority, number>> = { critica: 4, alta: 3, media: 2, baja: 1 };
export const RESOLUTION_CODES = [
  "resuelto_remoto",
  "resuelto_en_sitio",
  "sin_respuesta_cliente",
  "duplicado",
  "no_procede",
  "alerta_resuelta",
  "recuperado",
  "mantenimiento_realizado",
  /** Phase 5 (D12): a Microsoft 365 change applied by the Graph adapter; set only by the system, never by staff. */
  "aplicado_automatico",
] as const;
export type ResolutionCode = (typeof RESOLUTION_CODES)[number];
/** Phase 5 (§5.2, §19 minor 4): what staff may pick in `POST /tickets/:id/resolve` = every code except `aplicado_automatico`. */
export const STAFF_RESOLUTION_CODES = [
  "resuelto_remoto",
  "resuelto_en_sitio",
  "sin_respuesta_cliente",
  "duplicado",
  "no_procede",
  "alerta_resuelta",
  "recuperado",
  "mantenimiento_realizado",
] as const satisfies readonly Exclude<ResolutionCode, "aplicado_automatico">[];

/**
 * How a staff screen reads these codes inside a timeline entry (Spanish of Panamá, lower case after a colon;
 * the terms of the ERP label maps, CONTRACT §9.2). The machine codes stay in `ticket_events.data`.
 */
export const RESOLUTION_LABEL: Readonly<Record<ResolutionCode, string>> = {
  resuelto_remoto: "resuelto de forma remota",
  resuelto_en_sitio: "resuelto en sitio",
  sin_respuesta_cliente: "sin respuesta del cliente",
  duplicado: "duplicado",
  no_procede: "no procede",
  alerta_resuelta: "alerta resuelta en Vijor NetOps",
  recuperado: "enlace recuperado",
  mantenimiento_realizado: "mantenimiento realizado",
  aplicado_automatico: "aplicado automáticamente",
};
export const KIND_LABEL: Readonly<Record<TicketKind, string>> = {
  incidente: "incidente",
  solicitud: "solicitud",
  mantenimiento: "mantenimiento",
  alerta_rmm: "alerta técnica",
  enlace: "internet caído",
  incidente_seguridad: "incidente de seguridad",
};
export const PRIORITY_LABEL: Readonly<Record<TicketPriority, string>> = { baja: "baja", media: "media", alta: "alta", critica: "crítica" };

/** ticket_events.kind / direction / author_kind (inline enums in schema.ts, C11). */
export const TICKET_EVENT_KINDS = ["mensaje", "nota", "estado", "escalado", "sla", "visita", "sistema", "adjunto"] as const;
export type TicketEventKind = (typeof TICKET_EVENT_KINDS)[number];
export const TICKET_EVENT_DIRECTIONS = ["in", "out", "internal"] as const;
export const TICKET_EVENT_AUTHORS = ["cliente", "staff", "sistema"] as const;
export const THANKS_WINDOW_HOURS = 72;
export const ACK_THROTTLE_HOURS = 4;

const HOUR_MS = 60 * 60 * 1000;

const TRANSITIONS: Readonly<Record<TicketStatus, readonly TicketStatus[]>> = {
  nuevo: ["asignado", "en_proceso", "esperando_cliente", "en_sitio", "resuelto"],
  asignado: ["nuevo", "en_proceso", "esperando_cliente", "en_sitio", "resuelto"],
  en_proceso: ["asignado", "esperando_cliente", "en_sitio", "resuelto"],
  esperando_cliente: ["nuevo", "asignado", "en_proceso", "en_sitio", "resuelto"],
  en_sitio: ["en_proceso", "esperando_cliente", "resuelto"],
  resuelto: ["en_proceso", "cerrado"], // reopen and close
  cerrado: [],
};

export function isOpen(s: TicketStatus): boolean {
  return OPEN_STATUSES.includes(s);
}

export function canTransition(from: TicketStatus, to: TicketStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** N7: staff mensaje, transition to en_proceso, check-in (en_sitio) or resolution. */
export function countsAsFirstResponse(t: {
  by: "staff" | "cliente" | "sistema";
  action: "mensaje" | "nota" | "estado" | "asignacion" | "checkin" | "resolve";
  to?: TicketStatus | undefined;
}): boolean {
  switch (t.action) {
    case "mensaje":
      return t.by === "staff";
    case "estado":
      return t.by === "staff" && t.to === "en_proceso";
    case "checkin":
      return t.by !== "cliente";
    case "resolve":
      return true;
    default:
      return false;
  }
}

/** TK-2026-0042 (Panamá year, counters kind "TK"). */
export function formatTicketNumber(year: number, value: number): string {
  return `TK-${year}-${String(value).padStart(4, "0")}`;
}

/** At least one of these makes a short message a thanks/ok (N18). */
const THANKS_CORE = new Set([
  "gracias",
  "gracia",
  "grax",
  "graxias",
  "ok",
  "okay",
  "okey",
  "oki",
  "okis",
  "listo",
  "lista",
  "perfecto",
  "perfecta",
  "excelente",
  "genial",
  "vale",
  "dale",
  "entendido",
  "entendida",
  "recibido",
  "recibida",
  "chevere",
  "super",
  "thanks",
  "thank",
  "thx",
  "bendiciones",
]);
/** Words that may accompany it ("muchas gracias", "ya funciona, gracias", "listo, muy amable"). */
const THANKS_FILLER = new Set([
  "muchas",
  "muchisimas",
  "mil",
  "muy",
  "amable",
  "amables",
  "bien",
  "bueno",
  "buena",
  "buen",
  "de",
  "nada",
  "a",
  "la",
  "orden",
  "todo",
  "ya",
  "funciona",
  "quedo",
  "resuelto",
  "solucionado",
  "si",
  "claro",
  "y",
  "por",
  "su",
  "tu",
  "ayuda",
  "atencion",
  "trabajo",
  "you",
  "saludos",
  "igualmente",
  "tan",
  "que",
]);
/** Emoji-only text: pictographs, skin tones, the zero-width joiner (U+200D), the emoji variation selector (U+FE0F), spaces. */
const EMOJI_ONLY = /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\u{200D}|\u{FE0F}|\s)+$/u;
const PICTOGRAPHIC = /\p{Extended_Pictographic}/u;
const THANKS_MAX_CHARS = 40;

/** ≤ 40 normalized chars of thanks/ok words (or emoji only) and no incident rule. */
export function isThanksOnly(text: string | undefined): boolean {
  const raw = text?.trim();
  if (!raw) return false;
  const n = normalize(raw);
  if (!n) return EMOJI_ONLY.test(raw) && PICTOGRAPHIC.test(raw);
  if (n.length > THANKS_MAX_CHARS || INCIDENT_RULES.some(([, re]) => re.test(n))) return false;
  const words = n.split(" ");
  return words.some((w) => THANKS_CORE.has(w)) && words.every((w) => THANKS_CORE.has(w) || THANKS_FILLER.has(w));
}

/** N17: (no ack in ACK_THROTTLE_HOURS) and (previous message ≥ ACK_THROTTLE_HOURS old or outside business hours). */
export function shouldAck(i: { now: Date; lastMessageAt: Date | null; lastAckAt: Date | null }, cal: SlaCalendar): boolean {
  const throttle = ACK_THROTTLE_HOURS * HOUR_MS;
  if (i.lastAckAt !== null && i.now.getTime() - i.lastAckAt.getTime() < throttle) return false;
  const quiet = i.lastMessageAt === null || i.now.getTime() - i.lastMessageAt.getTime() >= throttle;
  return quiet || !isOpenAt(i.now, cal);
}

/**
 * `tickets.external_ref` values (decision 3); open-ticket uniqueness = lock 7301 + `tickets_open_ref_uq`.
 * Phase 8: `netops:<NetOps id>` for tickets requested by Vijor NetOps; the historical `rmm:`, `backup:` and `link:`
 * refs of Phase-3 monitoring tickets stay in old rows but are no longer produced.
 */
export const ticketRefs = {
  conversation: (conversationId: string): string => `conversation:${conversationId}`,
  netops: (externalId: string): string => `netops:${externalId}`,
  preventiva: (accountId: string, period: string): string => `preventiva:${accountId}:${period}`,
} as const;

/** `ticket_events.dedupe_key` values (C5). */
export const dedupeKeys = {
  whatsapp: (messageId: string): string => `wa:${messageId}`,
  pwa: (clientEventId: string): string => `pwa:${clientEventId}`,
  escalation: (ticketId: string, level: number): string => `sla:${ticketId}:e${level}`,
  breach: (ticketId: string, kind: "respuesta" | "sitio"): string => `sla:${ticketId}:breach:${kind}`,
  /** Phase 8: one timeline entry per NetOps update (`netops:<externalId>:<action>:<at>`). */
  netops: (externalId: string, action: string, at: string): string => `netops:${externalId}:${action}:${at}`,
  watch: (visitId: string): string => `watch:${visitId}`,
  /** A1: security incident stages, the hint and the closing (`sec:<ticketId>:<stage|hint|cerrado>`). */
  security: (ticketId: string, what: string): string => `sec:${ticketId}:${what}`,
  /** A1: extra-visit quote outcomes (`xq:<quoteId|visitId>:<state>`). */
  extraQuote: (id: string, what: string): string => `xq:${id}:${what}`,
} as const;
