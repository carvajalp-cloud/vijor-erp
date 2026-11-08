import { periodLabel } from "../domain/format.js";
import type * as schema from "../infrastructure/db/index.js";

import { iso } from "./support.js";

type ReportRow = typeof schema.monthlyReports.$inferSelect;
type AccountRow = typeof schema.accountRm.$inferSelect;

/** "Sin destinatario" (§5.5, §11.3): the channel never reached the customer because `account_rm` has no recipient. */
export const SIN_DESTINATARIO = "sin_destinatario";

/** Portal list item (`GET /portal/reports`): generated reports only, no staff data. */
export function portalReportView(r: ReportRow) {
  return { id: r.id, period: r.period, periodLabel: periodLabel(r.period), status: r.status, generatedAt: iso(r.generatedAt), late: r.late };
}

/**
 * Delivery errors per channel, plus `sin_destinatario` for a generated report whose account has no WhatsApp / billing
 * e-mail in reportes' own `account_rm` (notificaciones then sends nothing on that channel).
 */
export function deliveryErrorsOf(r: ReportRow, account: Pick<AccountRow, "whatsapp" | "billingEmail"> | null | undefined): Record<string, string> {
  const errors: Record<string, string> = { ...r.deliveryErrors };
  if (r.status === "generado") {
    if (!r.deliveredWhatsappAt && !account?.whatsapp?.trim()) errors["whatsapp"] = SIN_DESTINATARIO;
    if (!r.deliveredEmailAt && !account?.billingEmail?.trim()) errors["email"] = SIN_DESTINATARIO;
  }
  return errors;
}

/** Staff view of an account's reports (`GET /accounts/:id/reports`, ERP tab). */
export function staffReportView(r: ReportRow, account: Pick<AccountRow, "whatsapp" | "billingEmail"> | null | undefined) {
  return {
    id: r.id,
    period: r.period,
    periodLabel: periodLabel(r.period),
    status: r.status,
    dueAt: r.dueAt.toISOString(),
    generatedAt: iso(r.generatedAt),
    late: r.late,
    attempts: r.attempts,
    error: r.lastError,
    deliveredWhatsappAt: iso(r.deliveredWhatsappAt),
    deliveredEmailAt: iso(r.deliveredEmailAt),
    deliveryErrors: deliveryErrorsOf(r, account),
  };
}

/** ERP list across accounts (`GET /reports?period=&status=`). */
export function staffListView(r: ReportRow, account: Pick<AccountRow, "company" | "whatsapp" | "billingEmail"> | null | undefined) {
  return { ...staffReportView(r, account), accountId: r.accountId, company: account?.company ?? null };
}

/** `reporte-2026-11.pdf` */
export const reportFileName = (period: string) => `reporte-${period}.pdf`;
