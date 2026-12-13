import { DAY_MS, HOUR_MS } from "./time.js";
import { nextSendAt } from "./window.js";

/**
 * Follow-up sequences (CONTRACT D19, D26, F5, §8.2.6): exit reasons, WhatsApp-capable numbers, channel choice
 * and step times.
 */
export type SequenceTrigger = "lead_nuevo" | "cotizacion_enviada";
export type StepChannel = "whatsapp" | "email" | "preferido";
export type StopReason =
  | "visita_solicitada"
  | "etapa_avanzada"
  | "cotizacion_aceptada"
  | "ganado"
  | "perdido"
  | "spam"
  | "respondio"
  | "baja"
  | "vencida"
  | "secuencia_inactiva"
  | "sin_direccion"
  | "manual";
export type SkipReason = "sin_direccion" | "sin_plantilla";

export const STOP_REASONS: readonly StopReason[] = [
  "visita_solicitada",
  "etapa_avanzada",
  "cotizacion_aceptada",
  "ganado",
  "perdido",
  "spam",
  "respondio",
  "baja",
  "vencida",
  "secuencia_inactiva",
  "sin_direccion",
  "manual",
];

/**
 * One step of a sequence (`sequences.steps` jsonb). `body` is the WhatsApp text (and the e-mail text when
 * `emailBody` is absent); `subject` + `emailBody` are the e-mail version. The seeded steps have both (§12.1).
 */
export interface SequenceStep {
  ordinal: number;
  delayHours: number;
  channel: StepChannel;
  subject?: string | undefined;
  body: string;
  emailBody?: string | undefined;
  waTemplateName?: string | undefined;
  waTemplateLanguage?: string | undefined;
}

/** The text of a step for the chosen channel. */
export function stepContent(step: SequenceStep, channel: "whatsapp" | "email"): { subject?: string; body: string } {
  if (channel === "whatsapp") return { body: step.body };
  const out: { subject?: string; body: string } = { body: step.emailBody ?? step.body };
  if (step.subject !== undefined) out.subject = step.subject;
  return out;
}

export interface ExitInput {
  trigger: SequenceTrigger;
  stage: string;
  visitRequested: boolean;
  quoteAccepted: boolean;
  replied: boolean;
  optedOut: boolean;
  sequenceActive: boolean;
  now: Date;
  endsAt: Date;
  hasAddress: boolean;
}

/** Order: baja, secuencia_inactiva, respondio, ganado|perdido, visita_solicitada, etapa_avanzada, cotizacion_aceptada, vencida, sin_direccion. */
export function exitReason(e: ExitInput): StopReason | null {
  if (e.optedOut) return "baja";
  if (!e.sequenceActive) return "secuencia_inactiva";
  if (e.replied) return "respondio";
  if (e.stage === "ganado" || e.stage === "perdido" || e.stage === "spam") return e.stage;
  if (e.trigger === "lead_nuevo" && e.visitRequested) return "visita_solicitada";
  if (e.trigger === "lead_nuevo" && e.stage !== "nuevo") return "etapa_avanzada";
  if (e.trigger === "cotizacion_enviada" && e.quoteAccepted) return "cotizacion_aceptada";
  if (e.now.getTime() >= e.endsAt.getTime()) return "vencida";
  if (!e.hasAddress) return "sin_direccion";
  return null;
}

/** Panamá mobile `5076xxxxxxx`, or a foreign E.164 number (8–15 digits, not starting with 507) (M4). */
export function isWhatsappCapable(digits: string): boolean {
  if (/^5076\d{7}$/.test(digits)) return true;
  if (digits.startsWith("507")) return false;
  return /^[1-9]\d{7,14}$/.test(digits);
}

export function pickChannel(
  step: { channel: StepChannel; waTemplateName?: string | undefined },
  to: { phone?: string | null | undefined; email?: string | null | undefined },
  opts: { templatesRequired: boolean },
): { channel: "whatsapp" | "email" } | { skip: SkipReason } {
  const capable = !!to.phone && isWhatsappCapable(to.phone);
  const templateOk = !opts.templatesRequired || !!step.waTemplateName;
  const waUsable = capable && templateOk;
  const hasEmail = !!to.email?.trim();
  if (step.channel === "email") return hasEmail ? { channel: "email" } : { skip: "sin_direccion" };
  if (waUsable) return { channel: "whatsapp" };
  if (hasEmail) return { channel: "email" };
  // whatsapp | preferido without a usable WhatsApp and without e-mail
  return capable && !templateOk ? { skip: "sin_plantilla" } : { skip: "sin_direccion" };
}

/** enrolledAt + delay of that step, moved into the send window; null when the sequence has no such step. */
export function nextStepAt(enrolledAt: Date, steps: readonly Pick<SequenceStep, "ordinal" | "delayHours">[], ordinal: number): Date | null {
  const step = steps.find((s) => s.ordinal === ordinal);
  if (!step) return null;
  return nextSendAt(new Date(enrolledAt.getTime() + step.delayHours * HOUR_MS));
}

/** End of an enrolment: enrolledAt + maxDays, capped by the quote's validUntil when there is one (D19). */
export function enrollmentEndsAt(enrolledAt: Date, maxDays: number, validUntil?: Date | null): Date {
  const byDays = new Date(enrolledAt.getTime() + maxDays * DAY_MS);
  return validUntil && validUntil.getTime() < byDays.getTime() ? validUntil : byDays;
}

/** Enrolment key (unique): `<code>:<leadId>` or `<code>:<leadId>:<quoteId>` (F5). */
export function enrollKey(sequenceCode: string, leadId: string, quoteId?: string | null): string {
  return quoteId ? `${sequenceCode}:${leadId}:${quoteId}` : `${sequenceCode}:${leadId}`;
}
