import type { ReportSummary } from "@vijor/events";

import { periodLabel } from "./format.js";
import { accessMetrics, alertMetrics, backupMetrics, deviceMetrics, invoiceMetrics, m365Metrics, ticketMetrics, visitMetrics } from "./metrics.js";
import { panamaDay, periodBounds } from "./time.js";
import type { ReportInput, ReportModel } from "./types.js";

/** Assembles the monthly report model (CONTRACT §8.1, §9). Pure and deterministic for a given input. */
export function buildReport(input: ReportInput): ReportModel {
  const b = periodBounds(input.period);
  const generatedDate = panamaDay(input.generatedAt);
  const m365 = m365Metrics(input.m365Changes, b);
  const base: Omit<ReportModel, "summary"> = {
    version: 1,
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
    alerts: alertMetrics(input.alerts, input.linkIncidents, b),
    backups: backupMetrics(input.backupDays, b),
    devices: deviceMetrics(input.deviceCount, input.equipment),
    invoices: invoiceMetrics(input.invoices, input.creditNotes, b, generatedDate),
    m365: m365.licensedUsersAtEnd === null ? null : m365,
    access: accessMetrics(input.accessEntries, b),
  };
  return { ...base, summary: summaryOf(base) };
}

/** The `reportSummarySchema` shape of a model (event payload and `monthly_reports.summary`). */
export function summaryOf(model: Omit<ReportModel, "summary">): ReportSummary {
  return {
    ticketsOpened: model.tickets.opened,
    ticketsResolved: model.tickets.resolved,
    ticketsOpenAtEnd: model.tickets.openAtEnd,
    slaMetPercent: model.tickets.slaMetPercent,
    visitsDone: model.visits.done,
    onsiteOnTimePercent: model.visits.onsiteOnTimePercent,
    criticalAlerts: model.alerts.critical,
    linkOutages: model.alerts.linkOutages,
    backupOkPercent: model.backups.okPercent,
    devicesManaged: model.devices.managed,
    invoicesIssued: model.invoices.issued.length,
    balanceDue: { amount: model.invoices.balanceDue, currency: "USD" },
    overdueBalance: { amount: model.invoices.overdueBalance, currency: "USD" },
    m365LicensedUsers: model.m365 ? model.m365.licensedUsersAtEnd : null,
    vijorAccesses: model.access.vijorAccesses,
  };
}
