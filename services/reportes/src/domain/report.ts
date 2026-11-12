import type { ReportSummary } from "@vijor/events";

import { periodLabel } from "./format.js";
import { accessMetrics, deviceMetrics, invoiceMetrics, m365Metrics, technicalMetrics, ticketMetrics, visitMetrics } from "./metrics.js";
import { panamaDay, periodBounds } from "./time.js";
import type { ReportInput, ReportModel } from "./types.js";

/**
 * Assembles the monthly report model (CONTRACT §8.1, §9; Phase 8 §6.10: version 2, commercial report + link to the
 * Vijor NetOps technical report). Pure and deterministic for a given input.
 */
export function buildReport(input: ReportInput): ReportModel {
  const b = periodBounds(input.period);
  const generatedDate = panamaDay(input.generatedAt);
  const m365 = m365Metrics(input.m365Changes, b);
  const base: Omit<ReportModel, "summary"> = {
    version: 2,
    period: input.period,
    periodLabel: periodLabel(input.period),
    generatedAt: input.generatedAt.toISOString(),
    generatedDate,
    testData: input.envName !== "prod",
    late: input.late,
    freshness: input.freshness,
    account: { accountId: input.account.accountId, company: input.account.company, ruc: input.account.ruc, dv: input.account.dv },
    issuer: { ...input.issuer },
    tickets: ticketMetrics(input.tickets, b),
    visits: visitMetrics(input.visits, input.contracts, b),
    technical: technicalMetrics(input.tickets, b, input.technicalReport),
    devices: deviceMetrics(input.equipment),
    invoices: invoiceMetrics(input.invoices, input.creditNotes, b, generatedDate),
    m365: m365.licensedUsersAtEnd === null ? null : m365,
    access: accessMetrics(input.accessEntries, b),
  };
  return { ...base, summary: summaryOf(base) };
}

/**
 * The `reportSummarySchema` shape of a model (event payload and `monthly_reports.summary`). Phase 8 meanings (events
 * §2.4): criticalAlerts = NetOps tickets that are not link outages, linkOutages = `enlace` tickets, backupOkPercent
 * always null (backups are in the NetOps technical report), devicesManaged = active manual equipment.
 */
export function summaryOf(model: Omit<ReportModel, "summary">): ReportSummary {
  return {
    ticketsOpened: model.tickets.opened,
    ticketsResolved: model.tickets.resolved,
    ticketsOpenAtEnd: model.tickets.openAtEnd,
    slaMetPercent: model.tickets.slaMetPercent,
    visitsDone: model.visits.done,
    onsiteOnTimePercent: model.visits.onsiteOnTimePercent,
    criticalAlerts: model.technical.netopsTickets,
    linkOutages: model.technical.linkTickets,
    backupOkPercent: null,
    devicesManaged: model.devices.managed,
    invoicesIssued: model.invoices.issued.length,
    balanceDue: { amount: model.invoices.balanceDue, currency: "USD" },
    overdueBalance: { amount: model.invoices.overdueBalance, currency: "USD" },
    m365LicensedUsers: model.m365 ? model.m365.licensedUsersAtEnd : null,
    vijorAccesses: model.access.vijorAccesses,
  };
}

/** The optional `technicalReport` of `reportes.reporte_mensual.generado` (events §2.4): present only with a NetOps link. */
export function technicalReportOf(model: Pick<ReportModel, "technical" | "period">): { url: string; period: string } | undefined {
  return model.technical.report ? { url: model.technical.report.url, period: model.period } : undefined;
}
