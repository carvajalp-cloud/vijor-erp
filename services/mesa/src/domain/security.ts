/**
 * The 72-hour clock of a confirmed security incident (A1, D27; DE 285/2021 arts. 37–38). Pure: the
 * service feeds `knownAt`, the record's state and `now`. The legal clock counts **calendar** hours
 * (weekends and holidays included) from the moment Vijor learned of the incident [LEGAL]; it is never
 * an SLA breach and never a credit. Stages after `confirmado` are driven by the 60-s sweep only.
 */

export const SECURITY_NOTICE_HOURS = 72; // legal constant, not an env var
export const KNOWN_AT_MAX_BACKDATE_DAYS = 30;
export const SECURITY_STAGES = ["confirmado", "recordatorio_24h", "recordatorio_48h", "alerta_66h", "vencido"] as const;
export type SecurityStage = (typeof SECURITY_STAGES)[number];
export type ClockStage = Exclude<SecurityStage, "confirmado">;
/** Hours after knownAt at which each clock stage is due [OWNER: cadence]. `confirmado` is emitted by the confirmation itself. */
export const STAGE_HOURS: Readonly<Record<ClockStage, number>> = { recordatorio_24h: 24, recordatorio_48h: 48, alerta_66h: 66, vencido: 72 };
export const SECURITY_STATUSES = ["abierto", "cerrado"] as const;
export type SecurityStatus = (typeof SECURITY_STATUSES)[number];
export const DETECTED_BY = ["cliente", "personal", "pista", "monitoreo"] as const;
export type DetectedBy = (typeof DETECTED_BY)[number];
export const PERSONAL_DATA = ["si", "no", "por_determinar"] as const;
export type PersonalData = (typeof PERSONAL_DATA)[number];
export const CLOSE_REASONS = ["notificado_por_cliente", "no_aplica"] as const;
export type CloseReason = (typeof CLOSE_REASONS)[number];

/** `security_incidents.state` (jsonb): stage → ISO instant sent; stages skipped at confirmation (never sent late). */
export interface SecurityState {
  sent: Record<string, string>;
  skipped: string[];
  simulated?: boolean | undefined;
}

export type SecurityDisplay = "en_plazo" | "por_vencer" | "vencido" | "cerrado";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** The clock stages in the order they fall due. */
export const CLOCK_STAGES: readonly ClockStage[] = ["recordatorio_24h", "recordatorio_48h", "alerta_66h", "vencido"];

export function securityDeadline(knownAt: Date): Date {
  return new Date(knownAt.getTime() + SECURITY_NOTICE_HOURS * HOUR_MS);
}

export function stageAt(knownAt: Date, stage: ClockStage): Date {
  return new Date(knownAt.getTime() + STAGE_HOURS[stage] * HOUR_MS);
}

/** Whole hours until `deadlineAt`, never negative. */
export function hoursLeft(deadlineAt: Date, now: Date): number {
  return Math.max(0, Math.floor((deadlineAt.getTime() - now.getTime()) / HOUR_MS));
}

/** knownAt may not be in the future nor more than 30 days before the ticket was opened. */
export function validateKnownAt(knownAt: Date, now: Date, ticketOpenedAt: Date): { ok: true } | { ok: false; reason: "futuro" | "muy_antiguo" } {
  if (knownAt.getTime() > now.getTime()) return { ok: false, reason: "futuro" };
  if (knownAt.getTime() < ticketOpenedAt.getTime() - KNOWN_AT_MAX_BACKDATE_DAYS * DAY_MS) return { ok: false, reason: "muy_antiguo" };
  return { ok: true };
}

type ClockView = { knownAt: Date; status: SecurityStatus; state: SecurityState };

const pending = (v: ClockView): ClockStage[] =>
  v.status === "cerrado" ? [] : CLOCK_STAGES.filter((s) => v.state.sent[s] === undefined && !v.state.skipped.includes(s));

/** Clock stages due at `now` and not yet sent or skipped, in order; nothing when closed. */
export function dueStages(v: ClockView, now: Date): ClockStage[] {
  return pending(v).filter((s) => stageAt(v.knownAt, s).getTime() <= now.getTime());
}

/** Earliest pending clock stage instant, or null (closed, or every stage sent/skipped). */
export function nextCheckAt(v: ClockView): Date | null {
  const next = pending(v)[0];
  return next ? stageAt(v.knownAt, next) : null;
}

/** At confirmation: reminders/alerts whose instant already passed are skipped (never sent late in a burst); "vencido" is due at once when the deadline passed. */
export function confirmPlan(
  knownAt: Date,
  now: Date,
): { deadlineAt: Date; skipped: SecurityStage[]; dueNow: SecurityStage[]; nextCheckAt: Date | null } {
  const skipped: SecurityStage[] = [];
  const dueNow: SecurityStage[] = [];
  let next: Date | null = null;
  for (const s of CLOCK_STAGES) {
    const at = stageAt(knownAt, s);
    if (at.getTime() <= now.getTime()) {
      if (s === "vencido") dueNow.push(s);
      else skipped.push(s);
    } else if (next === null) {
      next = at;
    }
  }
  return { deadlineAt: securityDeadline(knownAt), skipped, dueNow, nextCheckAt: next };
}

/** For the ERP: en_plazo (> 24 h left), por_vencer (≤ 24 h), vencido, cerrado. */
export function securityDisplay(v: { knownAt: Date; status: SecurityStatus }, now: Date): { state: SecurityDisplay; hoursLeft: number | null } {
  if (v.status === "cerrado") return { state: "cerrado", hoursLeft: null };
  const deadline = securityDeadline(v.knownAt);
  const left = deadline.getTime() - now.getTime();
  if (left <= 0) return { state: "vencido", hoursLeft: 0 };
  return { state: left <= DAY_MS ? "por_vencer" : "en_plazo", hoursLeft: hoursLeft(deadline, now) };
}
