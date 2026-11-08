import { reportSummarySchema } from "@vijor/events";
import { describe, expect, it } from "vitest";

import { emptyInput, fullInput } from "./report.fixtures.js";
import { buildReport, summaryOf } from "./report.js";

describe("buildReport", () => {
  it("full deterministic model", () => {
    const model = buildReport(fullInput());
    expect(model.summary).toEqual({
      ticketsOpened: 4,
      ticketsResolved: 3,
      ticketsOpenAtEnd: 1,
      slaMetPercent: 50,
      visitsDone: 2,
      onsiteOnTimePercent: 100,
      criticalAlerts: 1,
      linkOutages: 1,
      backupOkPercent: 100,
      devicesManaged: 2,
      invoicesIssued: 1,
      balanceDue: { amount: "694.59", currency: "USD" },
      overdueBalance: { amount: "242.09", currency: "USD" },
      m365LicensedUsers: 4,
      vijorAccesses: 2,
    });
    expect(model.tickets.avgFirstResponseMin).toBe(60);
    expect(model.tickets.breaches).toBe(1);
    expect(model.invoices.notYetDue).toBe("452.50");
    expect(model.alerts.downtimeMin).toBe(80);
    expect(model.visits.included).toBe(2);
    expect(model).toMatchObject({ version: 1, periodLabel: "noviembre de 2026", generatedDate: "2026-12-01", generatedAt: "2026-12-01T13:00:00.000Z", testData: true, late: false });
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

  it("empty month: zeros, nulls and no Microsoft 365 section", () => {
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
    expect(model.m365).toBeNull();
    expect(reportSummarySchema.parse(model.summary)).toEqual(model.summary);
  });

  it("prod has no test data; late and freshness pass through; device count wins", () => {
    const model = buildReport(fullInput({ envName: "prod", late: true, freshness: "con_retraso", deviceCount: 9 }));
    expect(model.testData).toBe(false);
    expect(model.late).toBe(true);
    expect(model.freshness).toBe("con_retraso");
    expect(model.summary.devicesManaged).toBe(9);
  });

  it("summaryOf matches the stored summary", () => {
    const model = buildReport(fullInput());
    expect(summaryOf(model)).toEqual(model.summary);
  });
});
