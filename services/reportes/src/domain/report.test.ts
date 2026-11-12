import { ReporteMensualGenerado, reportSummarySchema } from "@vijor/events";
import { describe, expect, it } from "vitest";

import { NETOPS_REPORT_BASE, emptyInput, fullInput } from "./report.fixtures.js";
import { buildReport, summaryOf, technicalReportOf } from "./report.js";

describe("buildReport (model v2, Phase 8)", () => {
  it("full deterministic model", () => {
    const model = buildReport(fullInput());
    expect(model.summary).toEqual({
      ticketsOpened: 6,
      ticketsResolved: 5,
      ticketsOpenAtEnd: 1,
      slaMetPercent: 50,
      visitsDone: 2,
      onsiteOnTimePercent: 100,
      criticalAlerts: 1,
      linkOutages: 1,
      backupOkPercent: null,
      devicesManaged: 3,
      invoicesIssued: 1,
      balanceDue: { amount: "694.59", currency: "USD" },
      overdueBalance: { amount: "242.09", currency: "USD" },
      m365LicensedUsers: 4,
      vijorAccesses: 2,
    });
    expect(model.technical).toEqual({ netopsTickets: 1, linkTickets: 1, report: { url: `${NETOPS_REPORT_BASE}/00000000-0000-4000-8000-000000000001/2026-11` } });
    expect(model.devices.managed).toBe(3);
    expect(model.tickets.avgFirstResponseMin).toBe(60);
    expect(model.tickets.breaches).toBe(1);
    expect(model.invoices.notYetDue).toBe("452.50");
    expect(model.visits.included).toBe(2);
    expect(model).toMatchObject({ version: 2, periodLabel: "noviembre de 2026", generatedDate: "2026-12-01", generatedAt: "2026-12-01T13:00:00.000Z", testData: true, late: false });
    // no technical section of the RMM era is left in the model
    expect(Object.keys(model)).not.toContain("alerts");
    expect(Object.keys(model)).not.toContain("backups");
    expect(reportSummarySchema.parse(model.summary)).toEqual(model.summary);
    // JSON-safe: stored as monthly_reports.data and rendered from there.
    expect(JSON.parse(JSON.stringify(model))).toEqual(model);
    expect(model).toMatchSnapshot();
  });

  it("is deterministic and does not share the issuer object", () => {
    const input = fullInput();
    const a = buildReport(input);
    expect(buildReport(input)).toEqual(a);
    expect(a.issuer).not.toBe(input.issuer);
  });

  it("empty month: zeros, nulls, no NetOps report and no Microsoft 365 section", () => {
    const model = buildReport(emptyInput());
    expect(model.summary).toEqual({
      ticketsOpened: 0,
      ticketsResolved: 0,
      ticketsOpenAtEnd: 0,
      slaMetPercent: null,
      visitsDone: 0,
      onsiteOnTimePercent: null,
      criticalAlerts: 0,
      linkOutages: 0,
      backupOkPercent: null,
      devicesManaged: 0,
      invoicesIssued: 0,
      balanceDue: { amount: "0.00", currency: "USD" },
      overdueBalance: { amount: "0.00", currency: "USD" },
      m365LicensedUsers: null,
      vijorAccesses: 0,
    });
    expect(model.technical).toEqual({ netopsTickets: 0, linkTickets: 0, report: null });
    expect(model.m365).toBeNull();
    expect(reportSummarySchema.parse(model.summary)).toEqual(model.summary);
  });

  it("prod has no test data; late and freshness pass through", () => {
    const model = buildReport(fullInput({ envName: "prod", late: true, freshness: "con_retraso" }));
    expect(model.testData).toBe(false);
    expect(model.late).toBe(true);
    expect(model.freshness).toBe("con_retraso");
  });

  it("summaryOf matches the stored summary", () => {
    const model = buildReport(fullInput());
    expect(summaryOf(model)).toEqual(model.summary);
  });

  it("technicalReportOf: the event's optional field only with a NetOps link; both shapes parse in the v1 event", () => {
    const withLink = buildReport(fullInput());
    const without = buildReport(fullInput({ technicalReport: null }));
    expect(technicalReportOf(withLink)).toEqual({ url: `${NETOPS_REPORT_BASE}/00000000-0000-4000-8000-000000000001/2026-11`, period: "2026-11" });
    expect(technicalReportOf(without)).toBeUndefined();
    const payload = (technicalReport: ReturnType<typeof technicalReportOf>) => ({
      reportId: "00000000-0000-4000-8000-0000000000aa",
      accountId: withLink.account.accountId,
      company: withLink.account.company,
      period: withLink.period,
      periodLabel: withLink.periodLabel,
      dueAt: "2026-12-01T13:00:00.000Z",
      generatedAt: withLink.generatedAt,
      late: false,
      pdfKey: "k.pdf",
      sha256: "a".repeat(64),
      link: { url: "http://localhost:3102/r/x?token=y", expiresAt: "2027-01-15T05:00:00.000Z" },
      portalUrl: "http://localhost:3102/reportes",
      summary: withLink.summary,
      testData: true,
      ...(technicalReport ? { technicalReport } : {}),
    });
    expect(ReporteMensualGenerado.payload.parse(payload(technicalReportOf(withLink))).technicalReport?.period).toBe("2026-11");
    expect(ReporteMensualGenerado.payload.parse(payload(technicalReportOf(without))).technicalReport).toBeUndefined();
  });
});
