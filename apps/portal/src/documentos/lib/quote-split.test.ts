import { describe, expect, it } from "vitest";

import { oneTimeOnly, splitRows } from "./quote-split";
import { quotePublicSchema } from "./ventas";

const base = {
  id: "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b30",
  number: "COT-2026-0100",
  status: "enviada",
  company: "TEST Ferretería",
  contactName: "Ana",
  lines: [],
  subtotal: "1024.98",
  discount: "0.00",
  itbms: "71.75",
  total: "1096.73",
  monthlyTotal: "133.75",
  promoApplied: null,
  validUntil: "2026-12-06T05:00:00.000Z",
  hasPdf: true,
  contract: null,
};

describe("public quote split (A3)", () => {
  it("both parts, one-time first", () => {
    const q = quotePublicSchema.parse({ ...base, split: { oneTime: { subtotal: "899.98", itbms: "63.00", total: "962.98" }, monthly: { subtotal: "125.00", itbms: "8.75", total: "133.75" } } });
    expect(splitRows(q).map((r) => [r.key, r.subtotal, r.itbms, r.total])).toEqual([
      ["unico", "899.98", "63.00", "962.98"],
      ["mensual", "125.00", "8.75", "133.75"],
    ]);
    expect(oneTimeOnly(q)).toBe(false);
  });

  it("a one-time sale has no monthly row", () => {
    const q = quotePublicSchema.parse({ ...base, monthlyTotal: "0.00", split: { oneTime: { subtotal: "899.98", itbms: "63.00", total: "962.98" }, monthly: { subtotal: "0.00", itbms: "0.00", total: "0.00" } } });
    expect(splitRows(q).map((r) => r.key)).toEqual(["unico"]);
    expect(oneTimeOnly(q)).toBe(true);
  });

  it("a ventas before A3 (no split) parses and shows no summary", () => {
    const q = quotePublicSchema.parse(base);
    expect(q.split).toBeNull();
    expect(splitRows(q)).toEqual([]);
  });
});
