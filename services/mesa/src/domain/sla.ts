import { type CalendarConfig, WEEKDAYS, type Weekday } from "./agenda.js";
import type { TicketStatus } from "./ticket.js";
import { addDays, fromPanama, panamaDay, parseHHMM, toPanama } from "./time.js";

/**
 * The business-hours SLA clock (brief §7; decisions 13, 14, 31; N7–N13). Pure: the
 * service feeds the calendar, the holidays, the ticket's SLA columns and `now`.
 * - Response clock: the opening hours of `cfg.days` (Saturday 08:00–12:00 counts), never on
 *   a holiday; `esperando_cliente` pauses it (the service accumulates `pausedMinutes`).
 * - On-site due: the close of the next Panamá day that offers on-site visits
 *   (`visits: true`, so never a Saturday) and is not a holiday. It is never paused.
 * Beyond the last seeded holiday every weekday counts as a working day (documented).
 */

export interface SlaCalendar {
  cfg: CalendarConfig;
  holidays: ReadonlySet<string>;
}
export interface SlaPolicy {
  code: string;
  responseMin: number;
  escalateAt: readonly number[];
  onsiteNextBusinessDay: boolean;
}
export const STANDARD_POLICY: SlaPolicy = { code: "estandar", responseMin: 120, escalateAt: [60, 90], onsiteNextBusinessDay: true };
export const MAX_SCAN_DAYS = 400;
export const AT_RISK_MIN = 30;

/** `tickets.sla_state` (jsonb). */
export interface SlaState {
  plan: number;
  escalated: Record<string, string>; // level → ISO fired
  breached: { respuesta?: string | undefined; sitio?: string | undefined };
  pausedFromStatus?: TicketStatus | undefined;
  onsiteStoppedAt?: string | undefined;
  onsiteDeferredByCustomer?: boolean | undefined;
  simulated?: boolean | undefined;
  unpublished?: ("respuesta" | "sitio")[] | undefined;
  lastAckAt?: string | undefined;
}

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** A fresh `sla_state` (the column default). */
export function initialSlaState(): SlaState {
  return { plan: 0, escalated: {}, breached: {} };
}

/** Levels already fired, from `sla_state.escalated` (keys are the level minutes). */
export function escalatedLevels(state: Pick<SlaState, "escalated">): Set<number> {
  return new Set(
    Object.keys(state.escalated)
      .map(Number)
      .filter((n) => Number.isInteger(n) && n > 0),
  );
}

/** An `sla_policies` row as a policy. */
export function policyFromRow(row: {
  code: string;
  responseMinutes: number;
  onsiteNextBusinessDay: boolean;
  escalateAtMinutes1: number;
  escalateAtMinutes2: number;
}): SlaPolicy {
  return {
    code: row.code,
    responseMin: row.responseMinutes,
    escalateAt: [row.escalateAtMinutes1, row.escalateAtMinutes2],
    onsiteNextBusinessDay: row.onsiteNextBusinessDay,
  };
}

/** The escalation levels of `base` with the response time and on-site rule of the customer's contract (F1.3.8). */
export function policyFor(
  base: SlaPolicy,
  contractSla: { responseMin: number; onsiteNextBusinessDay: boolean } | null | undefined,
): SlaPolicy {
  if (!contractSla) return base;
  return { ...base, responseMin: contractSla.responseMin, onsiteNextBusinessDay: contractSla.onsiteNextBusinessDay };
}

/** Escalation levels strictly inside the response time, ascending, without duplicates. */
export function escalationLevels(policy: SlaPolicy): number[] {
  return [...new Set(policy.escalateAt)].filter((l) => l > 0 && l < policy.responseMin).sort((a, b) => a - b);
}

function parseDay(day: string): { year: number; month: number; day: number } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) throw new Error(`invalid day ${day}`);
  return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
}

function weekdayOf(d: { year: number; month: number; day: number }): Weekday {
  return WEEKDAYS[toPanama(fromPanama(d.year, d.month, d.day)).weekday] as Weekday;
}

function midnightOf(at: Date): Date {
  const p = toPanama(at);
  return fromPanama(p.year, p.month, p.day);
}

/** Opening window of a Panamá day 'YYYY-MM-DD', or null (closed day or holiday). Saturday 08–12 counts; `visits` ignored. */
export function openingOn(day: string, cal: SlaCalendar): { open: Date; close: Date } | null {
  const d = parseDay(day);
  const hours = cal.cfg.days[weekdayOf(d)];
  if (!hours || cal.holidays.has(day)) return null;
  const o = parseHHMM(hours.open);
  const c = parseHHMM(hours.close);
  const open = fromPanama(d.year, d.month, d.day, o.hour, o.minute);
  const close = fromPanama(d.year, d.month, d.day, c.hour, c.minute);
  return close > open ? { open, close } : null;
}

export function isOpenAt(at: Date, cal: SlaCalendar): boolean {
  const w = openingOn(panamaDay(at), cal);
  return w !== null && at >= w.open && at < w.close;
}

/** `at` itself when the desk is open, else the next opening. */
export function nextBusinessInstant(at: Date, cal: SlaCalendar): Date {
  const anchor = midnightOf(at);
  for (let i = 0; i <= MAX_SCAN_DAYS; i++) {
    const w = openingOn(panamaDay(addDays(anchor, i)), cal);
    if (!w || at >= w.close) continue;
    return new Date(Math.max(at.getTime(), w.open.getTime()));
  }
  throw new Error(`no business hours within ${MAX_SCAN_DAYS} days`);
}

/** Longest span `addBusinessMinutes` walks (about 11 years): a guard against absurd counts, far beyond any real pause. */
export const MAX_PLAN_DAYS = 10 * MAX_SCAN_DAYS;

/**
 * Instant at which `minutes` business minutes have elapsed from `start`; a count ending exactly at a
 * close returns the close. It throws after MAX_SCAN_DAYS **consecutive** days without opening hours
 * (a calendar with no open day), never because the count itself is long: the response due of a
 * ticket paused for more than a year (`responseMin + pausedMinutes`) must still be computable.
 * Counts beyond MAX_PLAN_DAYS (or not finite) throw too.
 */
export function addBusinessMinutes(start: Date, minutes: number, cal: SlaCalendar): Date {
  let remaining = Math.max(0, minutes) * MINUTE_MS;
  const anchor = midnightOf(start);
  let closedRun = 0;
  for (let i = 0; i <= MAX_PLAN_DAYS && closedRun <= MAX_SCAN_DAYS; i++) {
    const w = openingOn(panamaDay(addDays(anchor, i)), cal);
    if (!w || w.close.getTime() <= start.getTime()) {
      closedRun++;
      continue;
    }
    closedRun = 0;
    const from = Math.max(start.getTime(), w.open.getTime());
    const available = w.close.getTime() - from;
    if (remaining <= available) return new Date(from + remaining);
    remaining -= available;
  }
  throw new Error(`no business hours within ${closedRun > MAX_SCAN_DAYS ? MAX_SCAN_DAYS : MAX_PLAN_DAYS} days`);
}

/** Floor of business minutes in [from, to); 0 when to <= from. */
export function businessMinutesBetween(from: Date, to: Date, cal: SlaCalendar): number {
  if (to <= from) return 0;
  const anchor = midnightOf(from);
  const days = Math.ceil((to.getTime() - anchor.getTime()) / DAY_MS);
  let ms = 0;
  for (let i = 0; i <= days; i++) {
    const w = openingOn(panamaDay(addDays(anchor, i)), cal);
    if (!w) continue;
    const a = Math.max(from.getTime(), w.open.getTime());
    const b = Math.min(to.getTime(), w.close.getTime());
    if (b > a) ms += b - a;
  }
  return Math.floor(ms / MINUTE_MS);
}

export interface ResponsePlan {
  clockStartsAt: Date;
  dueAt: Date;
  escalations: { level: number; at: Date }[];
}

/** dueAt = addBusinessMinutes(openedAt, responseMin + pausedMinutes); levels < responseMin at addBusinessMinutes(openedAt, level + pausedMinutes). */
export function responsePlan(openedAt: Date, policy: SlaPolicy, pausedMinutes: number, cal: SlaCalendar): ResponsePlan {
  return {
    clockStartsAt: nextBusinessInstant(openedAt, cal),
    dueAt: addBusinessMinutes(openedAt, policy.responseMin + pausedMinutes, cal),
    escalations: escalationLevels(policy).map((level) => ({ level, at: addBusinessMinutes(openedAt, level + pausedMinutes, cal) })),
  };
}

function nextOnsiteWindow(at: Date, cal: SlaCalendar): { day: string; open: Date; close: Date } {
  const anchor = midnightOf(at);
  for (let i = 1; i <= MAX_SCAN_DAYS; i++) {
    const day = panamaDay(addDays(anchor, i));
    if (!cal.cfg.days[weekdayOf(parseDay(day))]?.visits) continue;
    const w = openingOn(day, cal);
    if (w) return { day, ...w };
  }
  throw new Error(`no on-site business day within ${MAX_SCAN_DAYS} days`);
}

/** First Panamá day strictly after the day of `at` with visits:true and not a holiday ('YYYY-MM-DD'). */
export function nextOnsiteDay(at: Date, cal: SlaCalendar): string {
  return nextOnsiteWindow(at, cal).day;
}

/** Closing instant of nextOnsiteDay(requestedAt). */
export function onsiteDueAt(requestedAt: Date, cal: SlaCalendar): Date {
  return nextOnsiteWindow(requestedAt, cal).close;
}

/** soporte: opening of nextOnsiteDay(now); preventiva: opening of the on-site day after that. */
export function earliestOnsiteStart(kind: "soporte" | "preventiva", now: Date, cal: SlaCalendar): Date {
  const first = nextOnsiteWindow(now, cal);
  return kind === "soporte" ? first.open : nextOnsiteWindow(first.open, cal).open;
}

export interface SlaView {
  openedAt: Date;
  exempt: boolean;
  policy: SlaPolicy;
  pausedMinutes: number;
  pausedSince: Date | null;
  firstResponseAt: Date | null;
  resolvedAt: Date | null;
  escalated: ReadonlySet<number>;
  breachedRespuesta: boolean;
  onsiteDueAt: Date | null;
  onsiteStoppedAt: Date | null;
  breachedSitio: boolean;
  onsiteDeferred: boolean;
}
export interface SlaDecision {
  escalate: number[];
  breachRespuesta: boolean;
  breachSitio: boolean;
  responseDueAt: Date | null;
  elapsedBusinessMin: number;
  nextCheckAt: Date | null;
}

/** The response clock stops at the first response (N7) or, failing that, at the resolution. */
function responseStop(view: SlaView): Date | null {
  return view.firstResponseAt ?? view.resolvedAt;
}

/** Business minutes the response clock ran: frozen while paused and once stopped. */
function elapsedBusinessMinutes(view: SlaView, now: Date, cal: SlaCalendar): number {
  let end = now.getTime();
  if (view.pausedSince !== null) end = Math.min(end, view.pausedSince.getTime());
  const stop = responseStop(view);
  if (stop !== null) end = Math.min(end, stop.getTime());
  return Math.max(0, businessMinutesBetween(view.openedAt, new Date(end), cal) - view.pausedMinutes);
}

/**
 * What an evaluation at `now` must do (exactly once: the caller records each decision in
 * `sla_state` under FOR UPDATE and passes it back through `escalated` / `breached*`).
 * Paused → no response decision; exempt → only the on-site part. The on-site clock stops at
 * the check-in (`onsiteStoppedAt`) or, without one, at the resolution.
 */
export function slaDecision(view: SlaView, now: Date, cal: SlaCalendar): SlaDecision {
  const pending: number[] = [];
  const escalate: number[] = [];
  let breachRespuesta = false;
  let responseDueAt: Date | null = null;
  if (!view.exempt) {
    const plan = responsePlan(view.openedAt, view.policy, view.pausedMinutes, cal);
    responseDueAt = plan.dueAt;
    if (responseStop(view) === null && view.pausedSince === null) {
      for (const e of plan.escalations) {
        if (view.escalated.has(e.level)) continue;
        if (e.at <= now) escalate.push(e.level);
        else pending.push(e.at.getTime());
      }
      if (!view.breachedRespuesta) {
        if (now >= plan.dueAt) breachRespuesta = true;
        else pending.push(plan.dueAt.getTime());
      }
    }
  }
  let breachSitio = false;
  if (view.onsiteDueAt !== null && !view.onsiteDeferred && !view.breachedSitio) {
    const stop = view.onsiteStoppedAt ?? view.resolvedAt;
    if (stop !== null) breachSitio = stop > view.onsiteDueAt;
    else if (now > view.onsiteDueAt) breachSitio = true;
    else pending.push(view.onsiteDueAt.getTime() + MINUTE_MS);
  }
  return {
    escalate,
    breachRespuesta,
    breachSitio,
    responseDueAt,
    elapsedBusinessMin: elapsedBusinessMinutes(view, now, cal),
    nextCheckAt: pending.length > 0 ? new Date(Math.min(...pending)) : null,
  };
}

export type SlaDisplayState = "exento" | "en_curso" | "en_riesgo" | "pausado" | "cumplido" | "incumplido";

/**
 * The badge the ERP and the PWA show (§4.1): exento; incumplido (any breach, recorded or due
 * now, or a late response); pausado; cumplido (responded before the due); en_riesgo (an
 * escalation fired or ≤ AT_RISK_MIN business minutes left); else en_curso.
 */
export function slaDisplay(
  view: SlaView,
  now: Date,
  cal: SlaCalendar,
): { state: SlaDisplayState; remainingBusinessMin: number | null; elapsedBusinessMin: number } {
  const d = slaDecision(view, now, cal);
  const elapsedBusinessMin = d.elapsedBusinessMin;
  if (view.exempt) return { state: "exento", remainingBusinessMin: null, elapsedBusinessMin };
  const stop = responseStop(view);
  const running = stop === null && view.pausedSince === null;
  const remainingBusinessMin = running ? Math.max(0, view.policy.responseMin - elapsedBusinessMin) : null;
  const breached =
    view.breachedRespuesta || view.breachedSitio || d.breachRespuesta || d.breachSitio || (stop !== null && stop > d.responseDueAt!);
  if (breached) return { state: "incumplido", remainingBusinessMin, elapsedBusinessMin };
  if (view.pausedSince !== null) return { state: "pausado", remainingBusinessMin, elapsedBusinessMin };
  if (stop !== null) return { state: "cumplido", remainingBusinessMin, elapsedBusinessMin };
  const atRisk = view.escalated.size > 0 || d.escalate.length > 0 || remainingBusinessMin! <= AT_RISK_MIN;
  return { state: atRisk ? "en_riesgo" : "en_curso", remainingBusinessMin, elapsedBusinessMin };
}

/** 0 → coordinador, ≥ 1 → admin (decision 32). */
export function escalatedTo(levelIndex: number): "coordinador" | "admin" {
  return levelIndex <= 0 ? "coordinador" : "admin";
}

/** Job ids without ":" (BullMQ); the plan suffix gives fresh ids after every re-plan (decision 13). */
export function slaJobId(ticketId: string, minutes: number | "sitio", plan: number): string {
  return `sla-${ticketId}-${minutes}-p${plan}`;
}
