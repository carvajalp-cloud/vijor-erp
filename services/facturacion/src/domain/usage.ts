import { d, money } from "./money.js";
import { prorate } from "./proration.js";
import type { LineDraft } from "./recurring.js";
import { dateLabel, periodLabel, periodOf } from "./time.js";

/**
 * Usage billed in arrears (CONTRACT P6, P8, §5.5): extra users from the RMM count and accepted extra visits.
 */

/** billed = max(plan users, contract users, counted); arrears = the counted users above both, prorated by the served days. */
export function userArrears(x: { counted: number; contractUsers: number; maxUsers: number; extraUserPrice: string; served: number; daysInPeriod: number }): { qty: number; amount: string } {
  const qty = Math.max(0, x.counted - Math.max(x.contractUsers, x.maxUsers));
  if (qty === 0) return { qty, amount: "0.00" };
  return { qty, amount: prorate(money(d(x.extraUserPrice).mul(qty)), x.served, x.daysInPeriod) };
}

/** new − billed ("0.00" when equal). */
export function userArrearsDelta(billedAmount: string | null, newAmount: string): string {
  return money(d(newAmount).sub(billedAmount ?? "0"));
}

/**
 * The counted-users line of a period (ref `conteo:{componentId}:{period}:v{version}`): the first billing of the
 * period, or a later delta ("Ajuste del conteo de equipos de {mes}"). null when the amount is 0.00.
 */
export function countedUsersLine(x: {
  componentId: string;
  subscriptionId: string;
  period: string;
  version: number;
  qty: number;
  extraUserPrice: string;
  amount: string;
  served: number;
  daysInPeriod: number;
  delta: boolean;
}): LineDraft | null {
  if (d(x.amount).isZero()) return null;
  const mes = periodLabel(x.period);
  const partial = x.served < x.daysInPeriod;
  const note = partial ? ` (prorrateo: ${x.served} de ${x.daysInPeriod} días)` : "";
  const description = x.delta ? `Ajuste del conteo de equipos de ${mes}` : `Usuarios adicionales según el conteo de equipos de ${mes} (${x.qty} × $${x.extraUserPrice})${note}`;
  const whole = !x.delta && !partial;
  return {
    ref: `conteo:${x.componentId}:${x.period}:v${x.version}`,
    code: "usuario_adicional",
    description,
    qty: whole ? String(x.qty) : "1",
    unitPrice: whole ? money(d(x.extraUserPrice)) : money(d(x.amount)),
    amount: money(d(x.amount)),
    source: "usuarios_conteo",
    period: x.period,
    componentId: x.componentId,
    subscriptionId: x.subscriptionId,
    taxable: true,
  };
}

export interface ExtraVisitFacts {
  acceptedAt: Date | null;
  checkedOutAt: Date | null;
  voidedAt: Date | null;
  billableExtra: boolean | null;
  price: string | null;
}

/** accepted && checked out && billableExtra === true && !voided && price !== null (A1 D10, P8). */
export function extraVisitBillable(v: ExtraVisitFacts): boolean {
  return v.acceptedAt !== null && v.checkedOutAt !== null && v.billableExtra === true && v.voidedAt === null && v.price !== null;
}

/** The extra-visit line (ref `visita:{visitId}`), period = Panamá month of the checkout. */
export function extraVisitLine(x: { visitId: string; ticketNumber: string; checkedOutAt: Date; price: string; componentId?: string | undefined; subscriptionId?: string | undefined }): LineDraft {
  const amount = money(d(x.price));
  return {
    ref: `visita:${x.visitId}`,
    code: "visita_adicional",
    description: `Visita adicional en sitio — ticket ${x.ticketNumber}, ${dateLabel(x.checkedOutAt)}`,
    qty: "1",
    unitPrice: amount,
    amount,
    source: "visita_extra",
    period: periodOf(x.checkedOutAt),
    componentId: x.componentId,
    subscriptionId: x.subscriptionId,
    taxable: true,
  };
}
