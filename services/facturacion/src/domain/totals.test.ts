import { Decimal } from "decimal.js";
import { describe, expect, it } from "vitest";

import type { LineDraft, LineSource } from "./recurring.js";
import { applyCredits, fiscalAllocation, totals, TotalsError } from "./totals.js";

const L = (source: LineSource, amount: string, extra: Partial<LineDraft> = {}): LineDraft => ({
  ref: `${source}:${amount}`,
  code: source,
  description: source,
  qty: "1",
  unitPrice: amount,
  amount,
  source,
  taxable: true,
  ...extra,
});

/** T-T1: S1 December invoice with arrears of November. */
const T_T1: LineDraft[] = [
  L("plan", "375.00", { ref: "plan:c-sup:2026-12", componentId: "c-sup", period: "2026-12" }),
  L("usuarios_contratados", "40.00", { ref: "usuarios:c-sup:2026-12", componentId: "c-sup", period: "2026-12" }),
  L("conecta", "79.00", { ref: "conecta:c-int:2026-12:0", componentId: "c-int", period: "2026-12" }),
  L("combo", "-41.50", { ref: "combo:c-sup:2026-12", componentId: "c-sup", period: "2026-12" }),
  L("usuarios_conteo", "48.00", { ref: "conteo:c-sup:2026-11:v1", componentId: "c-sup", period: "2026-11" }),
  L("combo", "-4.80", { ref: "combo_conteo:c-sup:2026-11:v1", componentId: "c-sup", period: "2026-11" }),
  L("visita_extra", "40.00", { ref: "visita:v-1", componentId: "c-sup", period: "2026-12" }),
  L("credito_sla", "-37.35", { ref: "sla:t-1", period: "2026-11" }),
  L("credito_sla", "-37.35", { ref: "sla:t-2", period: "2026-11" }),
  L("credito_sla", "-37.35", { ref: "sla:t-3", period: "2026-11" }),
];

const T_R1: LineDraft[] = T_T1.slice(0, 4);

describe("totals (§5.6)", () => {
  it("T-T1 invoice with arrears, combo and SLA credits (453.31)", () => {
    expect(totals(T_T1, "0.07")).toEqual({ subtotal: "582.00", discount: "158.35", taxable: "423.65", itbms: "29.66", total: "453.31" });
  });
  it("T-T3 a negative taxable throws", () => {
    expect(() => totals([L("plan", "10.00"), L("credito_sla", "-10.01")], "0.07")).toThrow(TotalsError);
  });
  it("T-T4 Básico first month with the installation charged", () => {
    expect(totals([L("plan", "120.00"), L("instalacion", "200.00")], "0.07")).toEqual({ subtotal: "320.00", discount: "0.00", taxable: "320.00", itbms: "22.40", total: "342.40" });
  });
  it("T-T5 a 0.00 invoice is valid (M9)", () => {
    expect(totals([L("plan", "37.35"), L("credito_sla", "-37.35")], "0.07")).toEqual({ subtotal: "37.35", discount: "37.35", taxable: "0.00", itbms: "0.00", total: "0.00" });
    expect(totals([], "0.07").total).toBe("0.00");
  });
  it("a non-taxable line adds to the total without ITBMS", () => {
    expect(totals([L("plan", "100.00"), L("visita_extra", "10.00", { taxable: false })], "0.07")).toEqual({ subtotal: "110.00", discount: "0.00", taxable: "100.00", itbms: "7.00", total: "117.00" });
  });
});

describe("applyCredits (§5.6)", () => {
  const credits = ["t-1", "t-2", "t-3"].map((t) => L("credito_sla", "-37.35", { ref: `sla:${t}` }));
  it("T-T2 a credit that does not fit is split and the remainder carried", () => {
    const r = applyCredits([L("plan", "100.00")], credits);
    expect(r.applied.map((l) => [l.ref, l.amount])).toEqual([
      ["sla:t-1", "-37.35"],
      ["sla:t-2", "-37.35"],
      ["sla:t-3:p1", "-25.30"],
    ]);
    expect(r.applied[2]).toMatchObject({ unitPrice: "-25.30", qty: "1", source: "credito_sla" });
    expect(r.carried).toEqual([{ ref: "sla:t-3", amount: "12.05" }]);
  });
  it("nothing left → every credit is carried whole", () => {
    const r = applyCredits([L("plan", "37.35")], credits);
    expect(r.applied.map((l) => l.ref)).toEqual(["sla:t-1"]);
    expect(r.carried).toEqual([
      { ref: "sla:t-2", amount: "37.35" },
      { ref: "sla:t-3", amount: "37.35" },
    ]);
  });
  it("counts the combo of the charges and ignores non-taxable charges", () => {
    const r = applyCredits([L("plan", "100.00"), L("combo", "-10.00"), L("visita_extra", "50.00", { taxable: false })], [L("credito_sla", "-95.00", { ref: "sla:x" })]);
    expect(r.applied.map((l) => l.amount)).toEqual(["-90.00"]);
    expect(r.carried).toEqual([{ ref: "sla:x", amount: "5.00" }]);
  });
  it("zero credits are skipped and positive ones rejected", () => {
    expect(applyCredits([L("plan", "1.00")], [L("credito_sla", "0.00")])).toEqual({ applied: [], carried: [] });
    expect(() => applyCredits([L("plan", "1.00")], [L("credito_sla", "1.00")])).toThrow(TotalsError);
  });
});

const sum = (xs: readonly string[]) => xs.reduce((a, x) => a.add(x), new Decimal(0)).toFixed(2);

describe("fiscalAllocation (§17 DGI)", () => {
  it("T-F1 T-R1 lines: the combo reduces the support lines only", () => {
    const f = fiscalAllocation(T_R1, "0.07");
    expect(f.map((x) => [x.ref, x.gross, x.discount, x.net, x.itbms])).toEqual([
      ["plan:c-sup:2026-12", "375.00", "37.50", "337.50", "23.63"],
      ["usuarios:c-sup:2026-12", "40.00", "4.00", "36.00", "2.52"],
      ["conecta:c-int:2026-12:0", "79.00", "0.00", "79.00", "5.53"],
    ]);
    expect(sum(f.map((x) => x.net))).toBe("452.50");
    expect(sum(f.map((x) => x.itbms))).toBe("31.68");
    expect(f.every((x) => !x.adjusted)).toBe(true);
  });
  it("T-F2 T-T1 lines: Σ net = taxable, Σ itbms = invoice ITBMS, at most one adjusted", () => {
    const f = fiscalAllocation(T_T1, "0.07");
    expect(f).toHaveLength(5);
    expect(sum(f.map((x) => x.net))).toBe("423.65");
    expect(sum(f.map((x) => x.itbms))).toBe("29.66");
    expect(f.filter((x) => x.adjusted).length).toBeLessThanOrEqual(1);
    // the combo of the count goes to the count line; Conecta and the visit get no SLA credit
    expect(f.find((x) => x.ref === "conteo:c-sup:2026-11:v1")?.discount).not.toBe("0.00");
    expect(f.find((x) => x.ref === "conecta:c-int:2026-12:0")?.discount).toBe("0.00");
    expect(f.find((x) => x.ref === "visita:v-1")?.discount).toBe("0.00");
  });
  it("a credit larger than the support lines spills over to the other lines", () => {
    const f = fiscalAllocation([L("plan", "10.00", { ref: "p" }), L("conecta", "79.00", { ref: "c" }), L("credito_sla", "-20.00", { ref: "s" })], "0.07");
    expect(f.map((x) => [x.ref, x.net])).toEqual([
      ["p", "0.00"],
      ["c", "69.00"],
    ]);
    expect(sum(f.map((x) => x.itbms))).toBe("4.83");
  });
  it("a combo without matching lines and other negatives go to every line", () => {
    const f = fiscalAllocation([L("plan", "50.00", { ref: "p", componentId: "a", period: "2026-12" }), L("visita_extra", "50.00", { ref: "v" }), L("combo", "-10.00", { ref: "combo:zz:2026-12", componentId: "zz", period: "2026-12" }), L("terminacion", "-10.00", { ref: "t" })], "0.07");
    expect(f.map((x) => x.discount)).toEqual(["10.00", "10.00"]);
  });
  it("the last line with a positive net absorbs the rounding cent", () => {
    const lines = [L("plan", "0.07", { ref: "a" }), L("conecta", "0.07", { ref: "b" }), L("conecta", "0.07", { ref: "c" })];
    const f = fiscalAllocation(lines, "0.07");
    // 3 × money(0.0049) = 0.00 but money(0.21 × 0.07 = 0.0147) = 0.01
    expect(f.map((x) => [x.itbms, x.adjusted])).toEqual([
      ["0.00", false],
      ["0.00", false],
      ["0.01", true],
    ]);
  });
  it("non-taxable items carry no ITBMS; an empty invoice has no items", () => {
    const f = fiscalAllocation([L("plan", "100.00", { ref: "p" }), L("visita_extra", "10.00", { ref: "v", taxable: false })], "0.07");
    expect(f.map((x) => x.itbms)).toEqual(["7.00", "0.00"]);
    expect(fiscalAllocation([], "0.07")).toEqual([]);
  });

  it("T-F3 property: Σ net = taxable and Σ itbms = itbms for random line sets", () => {
    let seed = 42;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const cents = (max: number) => (Math.floor(rnd() * max * 100) / 100).toFixed(2);
    const sources: LineSource[] = ["plan", "usuarios_contratados", "conecta", "visita_extra", "instalacion", "terminacion"];
    for (let i = 0; i < 400; i += 1) {
      const lines: LineDraft[] = [];
      const n = 1 + Math.floor(rnd() * 7);
      for (let k = 0; k < n; k += 1) {
        const source = sources[Math.floor(rnd() * sources.length)] ?? "plan";
        lines.push(L(source, cents(600), { ref: `l${k}`, componentId: rnd() < 0.5 ? "a" : "b", period: "2026-12" }));
      }
      lines.push(L("usuarios_conteo", cents(100), { ref: "conteo:a:2026-11:v1", componentId: "a", period: "2026-11" }));
      const pos = lines.reduce((a, l) => a.add(l.amount), new Decimal(0));
      if (rnd() < 0.7) lines.push(L("combo", `-${cents(60)}`, { ref: "combo:a:2026-12", componentId: "a", period: "2026-12" }));
      if (rnd() < 0.5) lines.push(L("combo", `-${cents(10)}`, { ref: "combo_conteo:a:2026-11:v1", componentId: "a", period: "2026-11" }));
      const credits = Math.floor(rnd() * 4);
      for (let k = 0; k < credits; k += 1) lines.push(L("credito_sla", `-${cents(120)}`, { ref: `sla:${k}` }));
      const neg = lines.reduce((a, l) => (new Decimal(l.amount).lt(0) ? a.add(l.amount) : a), new Decimal(0)).neg();
      if (neg.gt(pos)) continue;
      const t = totals(lines, "0.07");
      const f = fiscalAllocation(lines, "0.07");
      expect(sum(f.map((x) => x.net)), `case ${i}`).toBe(t.taxable);
      expect(sum(f.map((x) => x.itbms)), `case ${i}`).toBe(t.itbms);
      expect(sum(f.map((x) => x.discount)), `case ${i}`).toBe(t.discount);
      expect(f.every((x) => new Decimal(x.net).gte(0)), `case ${i}`).toBe(true);
      expect(f.filter((x) => x.adjusted).length, `case ${i}`).toBeLessThanOrEqual(1);
    }
  });
});
