import { describe, expect, it } from "vitest";

import * as domain from "./index.js";

describe("domain barrel", () => {
  it("exports every contract name of §8.1", () => {
    for (const name of [
      "ROLES",
      "ROLE_LABELS",
      "normalizeInvoice",
      "normalizePayment",
      "normalizeCreditNote",
      "normalizeRefund",
      "draftFor",
      "reversalOf",
      "resolveRoles",
      "assertBalanced",
      "UnbalancedError",
      "postingTarget",
      "canClose",
      "canReopen",
      "reversalTarget",
      "isProvisional",
      "trialBalance",
      "ledger",
      "receivables",
      "itbmsSummary",
      "itbmsDetail",
      "ITBMS_NOTE",
      "toCsv",
      "entryNumber",
      "PA_OFFSET_MIN",
      "paDate",
      "periodOf",
      "periodStart",
      "periodEnd",
      "nextPeriod",
      "periodLabel",
      "d",
      "money",
      "add",
      "sub",
      "isZero",
    ]) {
      expect(domain, name).toHaveProperty(name);
    }
  });
});
