import { Decimal } from "decimal.js";
import { describe, expect, it } from "vitest";

import { creditNoteAllocation, GUARANTEE_DAYS, GUARANTEE_SOURCES, guaranteeCredit, withinGuarantee, type CreditableLine } from "./guarantee.js";
import type { LineSource } from "./recurring.js";
import { unservedCredit } from "./termination.js";
import { totals } from "./totals.js";

const at = (s: string) => new Date(s);
const DAY = 24 * 60 * 60 * 1000;
const START = at("2026-11-07T15:00Z");

const CL = (id: string, source: LineSource, amount: string, componentId: string | null, period: string | null, ref?: string, creditedAmount = "0.00"): CreditableLine => ({
  id,
  ref: ref ?? `${source}:${componentId ?? "-"}:${period ?? "-"}`,
  componentId,
  source,
  period,
  amount,
  creditedAmount,
});

/** The T-R2 first invoice (387.34). */
const FIRST: CreditableLine[] = [
  CL("l-plan", "plan", "300.00", "c-sup", "2026-11", "plan:c-sup:2026-11"),
  CL("l-usr", "usuarios_contratados", "32.00", "c-sup", "2026-11", "usuarios:c-sup:2026-11"),
  CL("l-con", "conecta", "63.20", "c-int", "2026-11", "conecta:c-int:2026-11:0"),
  CL("l-combo", "combo", "-33.20", "c-sup", "2026-11", "combo:c-sup:2026-11"),
];
const FIRST_INV = { taxable: "362.00", itbms: "25.34", creditedTaxable: "0.00", creditedItbms: "0.00", itbmsRate: "0.07" };

describe("withinGuarantee", () => {
  it("≤ 30 × 24 h from the start", () => {
    expect(GUARANTEE_DAYS).toBe(30);
    expect(withinGuarantee(START, new Date(START.getTime() + 30 * DAY))).toBe(true);
    expect(withinGuarantee(START, new Date(START.getTime() + 30 * DAY + 1))).toBe(false);
  });
});

describe("guaranteeCredit (§5.8)", () => {
  const lines = [
    CL("p", "plan", "120.00", "A", "2026-11"),
    CL("i", "instalacion", "200.00", "A", null),
    CL("c", "combo", "-10.00", "A", "2026-11"),
    CL("n", "conecta", "63.20", "B", "2026-11"),
    CL("v", "visita_extra", "40.00", "A", "2026-11"),
    CL("x", "plan", "50.00", null, "2026-11"),
  ];
  it("only the monthly fee of the cancelled components", () => {
    expect(GUARANTEE_SOURCES).toEqual(["plan", "usuarios_contratados", "usuarios_conteo", "conecta"]);
    expect(guaranteeCredit(lines, new Set(["A"]))).toEqual([{ invoiceLineId: "p", amount: "120.00" }]);
  });
  it("what was already credited is left out", () => {
    const credited = lines.map((l) => (l.id === "p" ? { ...l, creditedAmount: "20.00" } : l));
    expect(guaranteeCredit(credited, new Set(["A"]))).toEqual([{ invoiceLineId: "p", amount: "100.00" }]);
    const full = lines.map((l) => (l.id === "p" ? { ...l, creditedAmount: "120.00" } : l));
    expect(guaranteeCredit(full, new Set(["A"]))).toEqual([]);
  });
});

describe("creditNoteAllocation (§17 B1)", () => {
  it("T-G1 guarantee on both components credits exactly the invoice (387.34)", () => {
    const r = creditNoteAllocation({ wanted: guaranteeCredit(FIRST, new Set(["c-sup", "c-int"])), invoiceLines: FIRST, invoice: FIRST_INV });
    expect(r).toEqual({
      lines: [
        { invoiceLineId: "l-plan", amount: "300.00" },
        { invoiceLineId: "l-usr", amount: "32.00" },
        { invoiceLineId: "l-con", amount: "63.20" },
        { invoiceLineId: "l-combo", amount: "-33.20" },
      ],
      subtotal: "395.20",
      discount: "33.20",
      net: "362.00",
      itbms: "25.34",
      total: "387.34",
    });
  });

  it("T-G2 guarantee on the support component only (319.72)", () => {
    const r = creditNoteAllocation({ wanted: guaranteeCredit(FIRST, new Set(["c-sup"])), invoiceLines: FIRST, invoice: FIRST_INV });
    expect(r.lines).toEqual([
      { invoiceLineId: "l-plan", amount: "300.00" },
      { invoiceLineId: "l-usr", amount: "32.00" },
      { invoiceLineId: "l-combo", amount: "-33.20" },
    ]);
    expect(r).toMatchObject({ net: "298.80", itbms: "20.92", total: "319.72" });
  });

  it("T-G3 unserved support days on an invoice with combo (114.18)", () => {
    const feb: CreditableLine[] = [
      CL("p", "plan", "375.00", "c-sup", "2027-02", "plan:c-sup:2027-02"),
      CL("u", "usuarios_contratados", "40.00", "c-sup", "2027-02", "usuarios:c-sup:2027-02"),
      CL("k", "combo", "-41.50", "c-sup", "2027-02", "combo:c-sup:2027-02"),
    ];
    const end = at("2027-02-21T05:00Z");
    const wanted = [
      { invoiceLineId: "p", amount: unservedCredit("375.00", "375.00", "2027-02", START, end) },
      { invoiceLineId: "u", amount: unservedCredit("40.00", "40.00", "2027-02", START, end) },
    ];
    const r = creditNoteAllocation({ wanted, invoiceLines: feb, invoice: { taxable: "373.50", itbms: "26.15", creditedTaxable: "0.00", creditedItbms: "0.00", itbmsRate: "0.07" } });
    expect(r.lines).toEqual([
      { invoiceLineId: "p", amount: "107.14" },
      { invoiceLineId: "u", amount: "11.43" },
      { invoiceLineId: "k", amount: "-11.86" },
    ]);
    expect(r).toMatchObject({ net: "106.71", itbms: "7.47", total: "114.18" });
  });

  it("closing example: no combo any more → 118.57 + 8.30 = 126.87", () => {
    const feb: CreditableLine[] = [CL("p", "plan", "375.00", "c-sup", "2027-02"), CL("u", "usuarios_contratados", "40.00", "c-sup", "2027-02")];
    const r = creditNoteAllocation({
      wanted: [
        { invoiceLineId: "p", amount: "107.14" },
        { invoiceLineId: "u", amount: "11.43" },
      ],
      invoiceLines: feb,
      invoice: { taxable: "415.00", itbms: "29.05", creditedTaxable: "0.00", creditedItbms: "0.00", itbmsRate: "0.07" },
    });
    expect(r).toMatchObject({ net: "118.57", itbms: "8.30", total: "126.87", discount: "0.00" });
  });

  it("T-G4 the invoice cap: already credited 300.00 net, a new 100.00 → 62.00", () => {
    const lines = [CL("p", "plan", "300.00", "c-sup", "2026-11"), CL("n", "conecta", "62.00", "c-int", "2026-11")];
    const inv = { taxable: "362.00", itbms: "25.34", creditedTaxable: "300.00", creditedItbms: "21.00", itbmsRate: "0.07" };
    const r = creditNoteAllocation({ wanted: [{ invoiceLineId: "p", amount: "100.00" }], invoiceLines: lines, invoice: inv });
    expect(r).toMatchObject({ lines: [{ invoiceLineId: "p", amount: "62.00" }], net: "62.00", itbms: "4.34", total: "66.34" });
    const tight = creditNoteAllocation({ wanted: [{ invoiceLineId: "p", amount: "100.00" }], invoiceLines: lines, invoice: { ...inv, creditedItbms: "24.00" } });
    expect(tight).toMatchObject({ net: "62.00", itbms: "1.34", total: "63.34" });
    const full = creditNoteAllocation({ wanted: [{ invoiceLineId: "p", amount: "100.00" }], invoiceLines: lines, invoice: { ...inv, creditedTaxable: "362.00" } });
    expect(full).toEqual({ lines: [], subtotal: "0.00", discount: "0.00", net: "0.00", itbms: "0.00", total: "0.00" });
  });

  it("the cap cuts the positive lines from the last one, keeping the combo share", () => {
    const r = creditNoteAllocation({
      wanted: guaranteeCredit(FIRST, new Set(["c-sup", "c-int"])),
      invoiceLines: FIRST,
      invoice: { ...FIRST_INV, creditedTaxable: "300.00", creditedItbms: "21.00" },
    });
    // room 62.00: excess 300.00 cut from Conecta (63.20), users (32.00), then plan (204.80 of 300.00)
    expect(r.lines).toEqual([
      { invoiceLineId: "l-plan", amount: "95.20" },
      { invoiceLineId: "l-combo", amount: "-33.20" },
    ]);
    expect(r).toMatchObject({ subtotal: "95.20", discount: "33.20", net: "62.00", itbms: "4.34" });
  });

  it("combo_conteo follows its count line; the combo never goes beyond its remaining amount", () => {
    const lines = [CL("c", "usuarios_conteo", "48.00", "c-sup", "2026-11", "conteo:c-sup:2026-11:v1"), CL("k", "combo", "-4.80", "c-sup", "2026-11", "combo_conteo:c-sup:2026-11:v1")];
    const inv = { taxable: "43.20", itbms: "3.02", creditedTaxable: "0.00", creditedItbms: "0.00", itbmsRate: "0.07" };
    expect(creditNoteAllocation({ wanted: [{ invoiceLineId: "c", amount: "48.00" }], invoiceLines: lines, invoice: inv }).lines).toEqual([
      { invoiceLineId: "c", amount: "48.00" },
      { invoiceLineId: "k", amount: "-4.80" },
    ]);
    // an earlier note already took 4.00 of the combo (and 4.00 of net, so the invoice room is 47.20)
    const partly = lines.map((l) => (l.id === "k" ? { ...l, creditedAmount: "-4.00" } : l));
    const room = { ...inv, taxable: "48.00", itbms: "3.36", creditedTaxable: "0.80", creditedItbms: "0.00" };
    expect(creditNoteAllocation({ wanted: [{ invoiceLineId: "c", amount: "48.00" }], invoiceLines: partly, invoice: room }).lines).toEqual([
      { invoiceLineId: "c", amount: "48.00" },
      { invoiceLineId: "k", amount: "-0.80" },
    ]);
  });

  it("per-line caps, duplicates and ids that are not invoice lines (closing SLA credit, H5)", () => {
    const r = creditNoteAllocation({
      wanted: [
        { invoiceLineId: "l-con", amount: "70.00" },
        { invoiceLineId: "l-con", amount: "5.00" },
        { invoiceLineId: "sla_cierre:t-1:inv-1", amount: "10.00" },
        { invoiceLineId: "l-combo", amount: "5.00" },
      ],
      invoiceLines: FIRST,
      invoice: FIRST_INV,
    });
    expect(r.lines).toEqual([
      { invoiceLineId: "l-con", amount: "63.20" },
      { invoiceLineId: "sla_cierre:t-1:inv-1", amount: "10.00" },
    ]);
    expect(r.net).toBe("73.20");
  });

  it("nothing wanted → an empty credit note", () => {
    expect(creditNoteAllocation({ wanted: [], invoiceLines: FIRST, invoice: FIRST_INV }).total).toBe("0.00");
  });

  it("T-G5 property: Σ credit notes ≤ the invoice, Σ ITBMS ≤ its ITBMS, never a negative net", () => {
    let seed = 7;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const cents = (max: number) => (Math.floor(rnd() * max * 100) / 100).toFixed(2);
    const D = (x: string) => new Decimal(x);
    for (let i = 0; i < 300; i += 1) {
      const plan = cents(600);
      const users = rnd() < 0.5 ? cents(100) : "0.00";
      const conecta = rnd() < 0.7 ? cents(240) : "0.00";
      const percent = Math.floor(rnd() * 21);
      const support = D(plan).add(users);
      const combo = conecta !== "0.00" ? support.mul(1 - percent / 100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).sub(support).toFixed(2) : "0.00";
      const lines: CreditableLine[] = [CL("p", "plan", plan, "s", "2026-12")];
      if (users !== "0.00") lines.push(CL("u", "usuarios_contratados", users, "s", "2026-12"));
      if (conecta !== "0.00") lines.push(CL("n", "conecta", conecta, "i", "2026-12"));
      if (D(combo).lt(0)) lines.push(CL("k", "combo", combo, "s", "2026-12", "combo:s:2026-12"));
      if (D(plan).isZero()) continue;
      const t = totals(lines.map((l) => ({ amount: l.amount, taxable: true })), "0.07");
      let creditedTaxable = D("0");
      let creditedItbms = D("0");
      let creditedTotal = D("0");
      const creditedBy = new Map<string, Decimal>();
      const steps = 1 + Math.floor(rnd() * 5);
      for (let s = 0; s < steps; s += 1) {
        const wanted = lines.filter((l) => D(l.amount).gt(0) && rnd() < 0.7).map((l) => ({ invoiceLineId: l.id, amount: cents(Number(l.amount) * 1.5) }));
        const current = lines.map((l) => ({ ...l, creditedAmount: (creditedBy.get(l.id) ?? D("0")).toFixed(2) }));
        const r = creditNoteAllocation({ wanted, invoiceLines: current, invoice: { taxable: t.taxable, itbms: t.itbms, creditedTaxable: creditedTaxable.toFixed(2), creditedItbms: creditedItbms.toFixed(2), itbmsRate: "0.07" } });
        expect(D(r.net).gte(0), `case ${i}.${s}`).toBe(true);
        expect(D(r.subtotal).sub(r.discount).toFixed(2)).toBe(r.net);
        for (const l of r.lines) creditedBy.set(l.invoiceLineId, (creditedBy.get(l.invoiceLineId) ?? D("0")).add(l.amount));
        creditedTaxable = creditedTaxable.add(r.net);
        creditedItbms = creditedItbms.add(r.itbms);
        creditedTotal = creditedTotal.add(r.total);
      }
      expect(creditedTotal.lte(t.total), `case ${i}`).toBe(true);
      expect(creditedItbms.lte(t.itbms), `case ${i}`).toBe(true);
      expect(creditedTaxable.lte(t.taxable), `case ${i}`).toBe(true);
    }
  });
});

describe("A3: the guarantee never credits a product line", () => {
  it("productos is not a guarantee source; a productos line of the same component gets nothing", () => {
    expect(GUARANTEE_SOURCES).not.toContain("productos");
    const lines = [...FIRST, CL("l-m365", "productos", "100.00", "c-sup", "2026-11", "producto:c-sup:2026-11:1"), CL("l-laptop", "productos", "899.98", "c-sup", null, "producto_unico:sub-1:0")];
    const wanted = guaranteeCredit(lines, new Set(["c-sup"]));
    expect(wanted.map((w) => w.invoiceLineId)).toEqual(["l-plan", "l-usr"]);
  });

  it("the unused part of a monthly product line is credited like any prepaid line", () => {
    // 125.00 billed for December, service ends 16 December 00:00 Panamá: 15 of 31 days served
    expect(unservedCredit("125.00", "125.00", "2026-12", START, at("2026-12-16T05:00Z"))).toBe("64.52");
  });
});
