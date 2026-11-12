import { clip } from "./text.js";
import type { ResolutionCode, TicketKind, TicketPriority, TicketStatus } from "./ticket.js";

/**
 * Phase 8 (ADR-0016, CONTRACT §6.8): tickets requested by Vijor NetOps through `integraciones.ticket.solicitado`.
 * They reuse the single queue (channel `monitor`, D5): kind `enlace` for a link outage, `alerta_rmm` (label
 * "alerta técnica") for everything else. No enum value is added; a NetOps security alert is never an
 * `incidente_seguridad` (only `POST /tickets/:id/security` confirms one, A1).
 */

/** The NetOps kinds of `netopsTicketKindSchema` (asserted equal in test/enums.test.ts). */
export const NETOPS_TICKET_KINDS = ["link_down", "device_alert", "backup_failed", "config_backup_failed", "security_alert", "other"] as const;
export type NetopsTicketKind = (typeof NETOPS_TICKET_KINDS)[number];
export const NETOPS_SEVERITIES = ["critical", "high", "warning", "info"] as const;
export type NetopsSeverity = (typeof NETOPS_SEVERITIES)[number];
export type NetopsUpdateAction = "nota" | "resuelto" | "reclamo_operador";

const SUBJECT_MAX = 160;
const PRIORITY_BY_SEVERITY: Readonly<Record<NetopsSeverity, TicketPriority>> = { critical: "alta", high: "alta", warning: "media", info: "baja" };

export interface NetopsTicketShape {
  kind: Extract<TicketKind, "enlace" | "alerta_rmm">;
  priority: TicketPriority;
  subject: string;
  description: string;
}

/** CONTRACT §6.8 table: link_down → enlace/critica "Internet caído en <sede>"; otherwise alerta_rmm by severity. */
export function netopsTicketShape(i: {
  kind: NetopsTicketKind;
  severity: NetopsSeverity;
  title: string;
  detail?: string | undefined;
  siteName?: string | undefined;
}): NetopsTicketShape {
  const description = i.detail ?? i.title;
  if (i.kind === "link_down") {
    return { kind: "enlace", priority: "critica", subject: i.siteName ? `Internet caído en ${i.siteName}` : "Internet caído", description };
  }
  return { kind: "alerta_rmm", priority: PRIORITY_BY_SEVERITY[i.severity], subject: clip(`Aviso técnico: ${i.title}`, SUBJECT_MAX), description };
}

export const NETOPS_SEVERITY_LABEL: Readonly<Record<NetopsSeverity, string>> = {
  critical: "crítico",
  high: "alto",
  warning: "advertencia",
  info: "informativo",
};

/** First timeline entry of a NetOps ticket (staff only; the ERP shows the NetOps data from its `data`). */
export function netopsRequestBody(i: { severity: NetopsSeverity; title: string; simulated: boolean }): string {
  return `Vijor NetOps pidió atención (nivel ${NETOPS_SEVERITY_LABEL[i.severity]}): ${i.title}${i.simulated ? " (simulado)" : ""}`;
}

/** `classification.rule` of a NetOps ticket: `netops:<kind>` (+ `+sin_contrato` without an active contract). */
export function netopsRule(kind: NetopsTicketKind, hasContract: boolean): string {
  return hasContract ? `netops:${kind}` : `netops:${kind}+sin_contrato`;
}

/** Resolution code when NetOps resolves: `recuperado` for a link outage, `alerta_resuelta` otherwise. */
export function netopsResolutionCode(kind: TicketKind): Extract<ResolutionCode, "recuperado" | "alerta_resuelta"> {
  return kind === "enlace" ? "recuperado" : "alerta_resuelta";
}

/**
 * What mesa does with `integraciones.ticket.actualizado`: `resolver` only for `resuelto` on a ticket nobody is
 * working on (nuevo, asignado, en_proceso); a person on it (esperando_cliente, en_sitio) or a ticket already
 * resuelto/cerrado gets the note only (never reopened, status never changed). `nota` and `reclamo_operador` are notes.
 */
export function netopsUpdateDecision(status: TicketStatus, action: NetopsUpdateAction): "resolver" | "nota" {
  if (action !== "resuelto") return "nota";
  return status === "nuevo" || status === "asignado" || status === "en_proceso" ? "resolver" : "nota";
}
