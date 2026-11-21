import { describe, expect, it } from "vitest";

import * as domain from "./index.js";

describe("domain index", () => {
  it("re-exports every CONTRACT §5 function", () => {
    const names = [
      "d", "money", "sumMoney", "isPositive",
      "periodOf", "periodStart", "nextPeriod", "daysInPeriod", "dayStartPa", "atPa", "addDaysPa", "addMonths", "periodLabel", "dateLabel", "dueDateOf", "isoDatePa", "yearPa",
      "servedDays", "prorate",
      "termsOf", "TermsError",
      "fullMonth", "matchesSignedTotal", "advanceLines", "comboLine", "comboActiveAt", "installationLine",
      "userArrears", "userArrearsDelta", "extraVisitBillable",
      "totals", "applyCredits", "fiscalAllocation",
      "supportFeeBasis", "slaCredits", "slaExitWindow",
      "withinGuarantee", "guaranteeCredit", "creditNoteAllocation",
      "fullMonthsBetween", "terminationCharge", "unservedCredit",
      "nextChargeAt", "dueAtFor", "dunningSchedule", "overdueDays", "suspensionDue", "day15Kind", "noticeComplete", "canReactivate", "pendingExpired",
      "estimatedFee", "itbmsWithheld", "documentNumber", "fiscalSeries", "fiscalNumber", "maxWithholding",
    ];
    for (const n of names) expect(typeof (domain as unknown as Record<string, unknown>)[n], n).toBe("function");
    expect(domain.GUARANTEE_DAYS).toBe(30);
    expect(domain.CHARGE_RETRY_DAYS).toEqual([1, 3, 7]);
    expect(domain.TEMPLATES_WITH_TERMINATION_CLAUSE).toEqual(["2026-11-A1", "2026-11-A2", "2026-11-A3"]);
    expect(domain.GUARANTEE_SOURCES).toHaveLength(4);
  });
});
