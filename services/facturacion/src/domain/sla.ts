import { d, Decimal, money } from "./money.js";
import { contractedExtraUsers, type LineDraft } from "./recurring.js";
import type { BillingTerms } from "./terms.js";
import { DAY_MS, periodLabel } from "./time.js";

/**
 * SLA credit and SLA exit (CONTRACT P7, P12, §5.7, §17 H4). Breaches come from `mesa.sla.incumplido` with
 * `simulated: false` only; the caller never passes simulated ones.
 */

/** Support fee of a month: plan + contracted extra users, after that month's combo when active; never prorated. */
export function supportFeeBasis(t: BillingTerms, contractUsers: number, comboActive: boolean): string {
  if (!t.support) return "0.00";
  let s = d(t.support.price);
  const extra = contractedExtraUsers(t, contractUsers);
  if (extra > 0 && t.extraUserPrice !== undefined) s = s.add(d(t.extraUserPrice).mul(extra));
  if (comboActive && t.comboPercent !== null) s = d(money(s.mul(d(1).sub(d(t.comboPercent).div(100)))));
  return money(s);
}

export interface BreachFacts {
  ticketId: string;
  period: string;
  breachedAt: Date;
}

/**
 * Credit per breached ticket = percent × basis(period); per-period cap = capPercent × basis minus what that period
 * already credited (creditedOf, read once per period). Order: breachedAt asc. Amounts are positive strings.
 */
export function slaCredits(
  breaches: readonly BreachFacts[],
  basisOf: (period: string) => string,
  percent: string,
  capPercent: string | null,
  creditedOf: (period: string) => string,
): { ticketId: string; period: string; amount: string }[] {
  const sorted = [...breaches].sort((a, b) => a.breachedAt.getTime() - b.breachedAt.getTime());
  const credited = new Map<string, Decimal>();
  return sorted.map((b) => {
    const basis = d(basisOf(b.period));
    const already = credited.get(b.period) ?? d(creditedOf(b.period));
    let amount = d(money(basis.mul(percent).div(100)));
    if (capPercent !== null) {
      const room = Decimal.max(0, d(money(basis.mul(capPercent).div(100))).sub(already));
      amount = Decimal.min(amount, room);
    }
    credited.set(b.period, already.add(amount));
    return { ticketId: b.ticketId, period: b.period, amount: money(amount) };
  });
}

/** The SLA-credit line (ref `sla:{ticketId}`), negative; `{mes}` = the breach month. */
export function slaCreditLine(x: { ticketId: string; ticketNumber: string; period: string; amount: string; componentId?: string | undefined; subscriptionId?: string | undefined }): LineDraft {
  const amount = money(d(x.amount).abs().neg());
  return {
    ref: `sla:${x.ticketId}`,
    code: "credito_sla",
    description: `Crédito por tiempo de atención incumplido — ticket ${x.ticketNumber} (${periodLabel(x.period)})`,
    qty: "1",
    unitPrice: amount,
    amount,
    source: "credito_sla",
    period: x.period,
    componentId: x.componentId,
    subscriptionId: x.subscriptionId,
    taxable: true,
  };
}

export const SLA_EXIT_MIN_BREACHES = 3;
export const SLA_EXIT_WINDOW_DAYS = 90;
export const SLA_EXIT_NOTICE_DAYS = 30;

/**
 * ≥ 3 breaches in a 90-day window (t ∈ (b − 90 d, b]) whose last breach b satisfies at ≤ b + 30 d.
 * §17 H4: `breachedAt` holds one instant per ticket × kind (sla_breach_kinds of support components), sin_credito
 * included; only suspendida/sin_contrato/conecta rows are left out by the caller. Breaches after `at` are ignored.
 * `until` = the notice deadline of the latest qualifying window (null when no window ever held 3); `count90` = the
 * breaches of that window, or of (at − 90 d, at] when none qualifies.
 */
export function slaExitWindow(breachedAt: readonly Date[], at: Date): { eligible: boolean; count90: number; until: Date | null } {
  const now = at.getTime();
  const ts = breachedAt.map((x) => x.getTime()).filter((t) => t <= now).sort((a, b) => a - b);
  const win = SLA_EXIT_WINDOW_DAYS * DAY_MS;
  const countIn = (end: number): number => ts.filter((t) => t > end - win && t <= end).length;
  let best: { b: number; count: number } | null = null;
  for (const b of ts) {
    const count = countIn(b);
    if (count >= SLA_EXIT_MIN_BREACHES) best = { b, count };
  }
  if (!best) return { eligible: false, count90: countIn(now), until: null };
  const until = new Date(best.b + SLA_EXIT_NOTICE_DAYS * DAY_MS);
  return { eligible: now <= until.getTime(), count90: best.count, until };
}
