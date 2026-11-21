import { addDays, fromPanama, panamaDay, toPanama } from "./time.js";

/**
 * A2 contract clause «Reclamos y derechos del usuario»: every customer claim gets a number and a written answer within
 * 10 Panamá business days (Monday–Friday, never a holiday of the `holidays` table — the same table the help-desk clock
 * reads); if the customer is not satisfied, or gets no answer, they may go to the ASEP. The clock starts the day after
 * the claim is received and stops when the written answer is registered. Pure; Panamá time only through `time.ts`.
 *
 * The watch (owner 2026-11-21) alerts the team when 3 business days are left (08:00 Panamá of that day), on the last
 * business day (08:00), and the team + the owner when the deadline passes without a written answer. Each stage once.
 */
export const CLAIM_RESPONSE_BUSINESS_DAYS = 10;
export const CLAIM_WARN_BUSINESS_DAYS = 3;
/** Hour (Panamá) of the por_vencer and ultimo_dia notices. */
export const CLAIM_NOTICE_HOUR = 8;

export const CLAIM_STAGES = ["por_vencer", "ultimo_dia", "vencido"] as const;
export type ClaimStage = (typeof CLAIM_STAGES)[number];
export const CLAIM_STATUSES = ["abierto", "respondido", "cerrado", "escalado_asep"] as const;
export type ClaimStatus = (typeof CLAIM_STATUSES)[number];
export const CLAIM_CATEGORIES = ["enlace", "facturacion", "calidad", "atencion", "otro"] as const;
export type ClaimCategory = (typeof CLAIM_CATEGORIES)[number];
export type ClaimDisplay = "en_plazo" | "por_vencer" | "vencido" | "respondido" | "cerrado" | "escalado_asep";

export interface ClaimClockView {
  receivedAt: Date;
  status: ClaimStatus;
  /** stage → ISO instant it was sent (or skipped because a later stage was already due). */
  sent: Partial<Record<ClaimStage, string>>;
}

function parts(day: string): { y: number; m: number; d: number } {
  const [y, m, d] = day.split("-").map(Number);
  return { y: y ?? 1970, m: m ?? 1, d: d ?? 1 };
}

const midnight = (day: string): Date => {
  const p = parts(day);
  return fromPanama(p.y, p.m, p.d);
};

/** Monday–Friday and not a holiday. */
export function isBusinessDay(day: string, holidays: ReadonlySet<string>): boolean {
  const w = toPanama(midnight(day)).weekday;
  return w >= 1 && w <= 5 && !holidays.has(day);
}

/** The `n` business days after the Panamá day of `from` (that day excluded), in order. */
export function businessDaysAfter(from: Date, n: number, holidays: ReadonlySet<string>): string[] {
  const out: string[] = [];
  let at = midnight(panamaDay(from));
  for (let i = 0; out.length < n; i++) {
    if (i > 400) throw new Error("no business days within 400 days");
    at = addDays(at, 1);
    const day = panamaDay(at);
    if (isBusinessDay(day, holidays)) out.push(day);
  }
  return out;
}

export interface ClaimDeadline {
  /** The 10 business days of the clock. */
  days: string[];
  /** The last business day (YYYY-MM-DD) of the written-answer deadline. */
  lastDay: string;
  /** 00:00 Panamá of the calendar day after the last business day: answered before this instant = on time. */
  dueAt: Date;
}

export function claimDeadline(receivedAt: Date, holidays: ReadonlySet<string>): ClaimDeadline {
  const days = businessDaysAfter(receivedAt, CLAIM_RESPONSE_BUSINESS_DAYS, holidays);
  const lastDay = days[days.length - 1]!;
  return { days, lastDay, dueAt: addDays(midnight(lastDay), 1) };
}

/** When each stage becomes due: por_vencer = 08:00 of the 3rd-last business day, ultimo_dia = 08:00 of the last, vencido = dueAt. */
export function claimStageAt(receivedAt: Date, stage: ClaimStage, holidays: ReadonlySet<string>): Date {
  const dl = claimDeadline(receivedAt, holidays);
  if (stage === "vencido") return dl.dueAt;
  const day = stage === "ultimo_dia" ? dl.lastDay : dl.days[dl.days.length - CLAIM_WARN_BUSINESS_DAYS]!;
  const p = parts(day);
  return fromPanama(p.y, p.m, p.d, CLAIM_NOTICE_HOUR);
}

/** Business days of the clock not yet over at `now`, today included (0 once the deadline passed). */
export function businessDaysLeft(receivedAt: Date, now: Date, holidays: ReadonlySet<string>): number {
  const dl = claimDeadline(receivedAt, holidays);
  if (now.getTime() >= dl.dueAt.getTime()) return 0;
  const today = panamaDay(now);
  return dl.days.filter((d) => d >= today).length;
}

/**
 * The stage to notify at `now` and the earlier unsent ones to mark as skipped (a claim registered late, or a watch that
 * was down, sends only the most urgent notice). Nothing once the claim is answered, closed or escalated.
 */
export function dueClaimStages(v: ClaimClockView, now: Date, holidays: ReadonlySet<string>): { emit: ClaimStage | null; skip: ClaimStage[] } {
  if (v.status !== "abierto") return { emit: null, skip: [] };
  const due = CLAIM_STAGES.filter((s) => v.sent[s] === undefined && claimStageAt(v.receivedAt, s, holidays).getTime() <= now.getTime());
  if (due.length === 0) return { emit: null, skip: [] };
  const emit = due[due.length - 1]!;
  return { emit, skip: due.slice(0, -1) };
}

/** Next instant the watch must look at the claim (null when nothing is left to send). */
export function nextClaimCheckAt(v: ClaimClockView, holidays: ReadonlySet<string>): Date | null {
  if (v.status !== "abierto") return null;
  const pending = CLAIM_STAGES.filter((s) => v.sent[s] === undefined).map((s) => claimStageAt(v.receivedAt, s, holidays));
  return pending.length === 0 ? null : new Date(Math.min(...pending.map((d) => d.getTime())));
}

/** The traffic light of the ERP list: en_plazo / por_vencer (≤ 3 business days) / vencido, or the closed status. */
export function claimDisplay(v: { receivedAt: Date; status: ClaimStatus; respondedAt?: Date | null }, now: Date, holidays: ReadonlySet<string>): { state: ClaimDisplay; businessDaysLeft: number; dueAt: Date; answeredOnTime: boolean | null } {
  const dl = claimDeadline(v.receivedAt, holidays);
  const answeredOnTime = v.respondedAt ? v.respondedAt.getTime() < dl.dueAt.getTime() : null;
  if (v.status !== "abierto") return { state: v.status, businessDaysLeft: 0, dueAt: dl.dueAt, answeredOnTime };
  const left = businessDaysLeft(v.receivedAt, now, holidays);
  const state: ClaimDisplay = now.getTime() >= dl.dueAt.getTime() ? "vencido" : left <= CLAIM_WARN_BUSINESS_DAYS ? "por_vencer" : "en_plazo";
  return { state, businessDaysLeft: left, dueAt: dl.dueAt, answeredOnTime };
}

/** RC-YYYY-NNNN (the counter is per year, like TK-). */
export function claimNumber(year: number, value: number): string {
  return `RC-${year}-${String(value).padStart(4, "0")}`;
}

/** The ticket channel a claim can come from; the others (rmm, monitor) are not customer claims. */
export function claimChannelOf(ticketChannel: string): "whatsapp" | "email" | "portal" | "manual" | null {
  return ticketChannel === "whatsapp" || ticketChannel === "email" || ticketChannel === "portal" || ticketChannel === "manual" ? ticketChannel : null;
}
