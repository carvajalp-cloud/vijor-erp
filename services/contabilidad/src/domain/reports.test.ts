import { describe, expect, it } from "vitest";

import { ledger, receivables, ReportInvariantError, trialBalance } from "./reports.js";
import type { LedgerLine, ReceivableLine, TbLine } from "./reports.js";

const accounts = [
  { id: "cxc", code: "1201", name: "Cuentas por cobrar — clientes", kind: "activo" },
  { id: "itbms", code: "2101", name: "ITBMS por pagar", kind: "pasivo" },
  { id: "soporte", code: "4101", name: "Ingresos — soporte de TI administrado", kind: "ingreso" },
  { id: "nc", code: "4911", name: "Notas de crédito — garantía del primer mes", kind: "ingreso" },
  { id: "banco", code: "1101", name: "Banco principal", kind: "activo" },
];

const line = (accountId: string, period: string, debit: string, credit: string, extra: Partial<TbLine> = {}): TbLine => ({ accountId, period, debit, credit, ...extra });

describe("T-TB trialBalance", () => {
  // R2-like invoice in 2026-10, R12-like credit note in 2026-11, and a line after `to`.
  const lines: TbLine[] = [
    line("cxc", "2026-10", "214.00", "0.00"),
    line("soporte", "2026-10", "0.00", "200.00"),
    line("itbms", "2026-10", "0.00", "14.00"),
    line("nc", "2026-11", "375.00", "0.00"),
    line("itbms", "2026-11", "26.25", "0.00"),
    line("cxc", "2026-11", "0.00", "401.25"),
    line("cxc", "2026-12", "100.00", "0.00"),
    line("banco", "2026-12", "0.00", "100.00"),
  ];
  it("2026-11: openings from 2026-10, movement of the month, closings; ordered by code", () => {
    const tb = trialBalance(accounts, lines, "2026-11", "2026-11");
    expect(tb.rows.map((r) => [r.code, r.opening, r.debit, r.credit, r.closing])).toEqual([
      ["1201", "214.00", "0.00", "401.25", "-187.25"],
      ["2101", "-14.00", "26.25", "0.00", "12.25"],
      ["4101", "-200.00", "0.00", "0.00", "-200.00"],
      ["4911", "0.00", "375.00", "0.00", "375.00"],
    ]);
    expect(tb.totals).toEqual({ opening: "0.00", debit: "401.25", credit: "401.25", closing: "0.00" });
    expect(tb.rows[0]).toMatchObject({ accountId: "cxc", name: "Cuentas por cobrar — clientes", kind: "activo" });
    expect(tb.from).toBe("2026-11");
    expect(tb.to).toBe("2026-11");
  });
  it("names and codes come from the latest line snapshot ≤ to (a later rename never changes a closed file)", () => {
    const snap = [
      line("soporte", "2026-10", "0.00", "200.00", { accountCode: "4101", accountName: "Ingresos viejos" }),
      line("cxc", "2026-10", "200.00", "0.00", { accountName: "CxC" }),
      line("soporte", "2026-12", "0.00", "1.00", { accountName: "Ingresos nuevos" }),
      line("cxc", "2026-12", "1.00", "0.00"),
    ];
    const tb = trialBalance(accounts, snap, "2026-10", "2026-11");
    expect(tb.rows.find((r) => r.accountId === "soporte")?.name).toBe("Ingresos viejos");
    expect(tb.rows.find((r) => r.accountId === "cxc")?.name).toBe("CxC");
  });
  it("an account unknown to the chart keeps its snapshot; zero accounts are dropped", () => {
    const tb = trialBalance(
      [],
      [line("x", "2026-11", "5.00", "0.00", { accountCode: "9999", accountName: "Vieja" }), line("y", "2026-11", "0.00", "5.00"), line("z", "2026-11", "0.00", "0.00")],
      "2026-11",
      "2026-11",
    );
    expect(tb.rows.map((r) => [r.code, r.name, r.kind])).toEqual([
      ["", "", ""],
      ["9999", "Vieja", ""],
    ]);
  });
  it("an unbalanced movement throws (Σ debit = Σ credit always)", () => {
    expect(() => trialBalance(accounts, [line("cxc", "2026-11", "1.00", "0.00")], "2026-11", "2026-11")).toThrow(ReportInvariantError);
    expect(() => trialBalance(accounts, [], "2026-1", "2026-11")).toThrow(RangeError);
  });
});

describe("T-L ledger", () => {
  const l = (entryDate: string, number: string, debit: string, credit: string, extra: Partial<LedgerLine> = {}): LedgerLine => ({
    period: entryDate.slice(0, 7),
    entryDate,
    number,
    description: `línea ${number}`,
    debit,
    credit,
    ...extra,
  });
  it("running balance 100 Dr, 30 Cr, 5 Dr → 100, 70, 75", () => {
    const r = ledger({ code: "1201" }, [l("2026-11-01", "AS-2026-000001", "100.00", "0.00"), l("2026-11-02", "AS-2026-000002", "0.00", "30.00"), l("2026-11-03", "AS-2026-000003", "5.00", "0.00")], "2026-11", "2026-11");
    expect(r.opening).toBe("0.00");
    expect(r.rows.map((x) => x.balance)).toEqual(["100.00", "70.00", "75.00"]);
    expect(r.closing).toBe("75.00");
    expect(r.account).toEqual({ code: "1201" });
  });
  it("opening from earlier periods, deterministic order, later periods ignored, snapshots passed through", () => {
    const r = ledger(
      "1201",
      [
        l("2026-11-05", "AS-2026-000009", "0.00", "10.00", { lineNo: 2 }),
        l("2026-10-31", "AS-2026-000001", "50.00", "0.00"),
        l("2026-11-05", "AS-2026-000009", "3.00", "0.00", { lineNo: 1, documentNumber: "FAC-2026-000001", thirdPartyName: "TEST A", thirdPartyRuc: "155586305-2-2014", thirdPartyDv: "22" }),
        l("2026-11-04", "AS-2026-000008", "1.00", "0.00"),
        l("2026-11-04", "AS-2026-000007", "2.00", "0.00"),
        l("2026-12-01", "AS-2026-000010", "999.00", "0.00"),
      ],
      "2026-11",
      "2026-11",
    );
    expect(r.opening).toBe("50.00");
    expect(r.rows.map((x) => [x.number, x.balance])).toEqual([
      ["AS-2026-000007", "52.00"],
      ["AS-2026-000008", "53.00"],
      ["AS-2026-000009", "56.00"],
      ["AS-2026-000009", "46.00"],
    ]);
    expect(r.rows[2]).toMatchObject({ documentNumber: "FAC-2026-000001", thirdPartyName: "TEST A", thirdPartyRuc: "155586305-2-2014", thirdPartyDv: "22" });
    expect("documentNumber" in (r.rows[0] ?? {})).toBe(false);
    expect(r.closing).toBe("46.00");
  });
});

describe("T-CXC receivables", () => {
  const cxc = (accountId: string, company: string, entryDate: string, debit: string, credit: string, ruc: string | null = null, dv: string | null = null): ReceivableLine => ({
    role: "cxc_clientes",
    thirdPartyAccountId: accountId,
    company,
    ruc,
    dv,
    debit,
    credit,
    entryDate,
  });
  const lines: ReceivableLine[] = [
    cxc("A", "TEST Zeta", "2026-11-01", "488.46", "0.00", "155586305-2-2014", "22"), // R1 invoice
    { role: "ingreso_soporte", thirdPartyAccountId: "A", company: "TEST Zeta", ruc: null, dv: null, debit: "0.00", credit: "456.50", entryDate: "2026-11-01" },
    cxc("B", "TEST Alfa", "2026-11-05", "0.00", "401.25"), // R12 credit note without an invoice here
    cxc("A", "TEST Zeta", "2026-11-10", "0.00", "488.46"), // R7-like payment
    cxc("B", "TEST Alfa", "2026-11-12", "401.25", "0.00"), // R17 rejected refund
  ];
  it("invoice paid and credit note + rejected refund → no rows", () => {
    expect(receivables(lines, "2026-11-30")).toEqual({ rows: [], total: "0.00" });
  });
  it("before the payment → 488.46 for A (and −401.25 for B between note and refund), ordered by company", () => {
    expect(receivables(lines, "2026-11-01")).toEqual({ rows: [{ accountId: "A", company: "TEST Zeta", ruc: "155586305-2-2014", dv: "22", balance: "488.46" }], total: "488.46" });
    const mid = receivables(lines, "2026-11-06");
    expect(mid.rows.map((r) => [r.company, r.balance])).toEqual([
      ["TEST Alfa", "-401.25"],
      ["TEST Zeta", "488.46"],
    ]);
    expect(mid.total).toBe("87.21");
  });
  it("same company sorts by account id; a null third party groups apart; invalid date throws", () => {
    const r = receivables([cxc("D", "TEST X", "2026-11-01", "1.00", "0.00"), cxc("C", "TEST X", "2026-11-01", "2.00", "0.00"), { ...cxc("", "", "2026-11-01", "3.00", "0.00"), thirdPartyAccountId: null, company: null }], "2026-11-01");
    expect(r.rows.map((x) => x.accountId)).toEqual(["", "C", "D"]);
    expect(() => receivables([], "2026-11")).toThrow(RangeError);
  });
});
