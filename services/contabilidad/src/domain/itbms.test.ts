import { describe, expect, it } from "vitest";

import { ITBMS_BLOCK_LABELS, ITBMS_NOTE, itbmsDetail, itbmsRowLabel, itbmsSummary } from "./itbms.js";
import type { PostedDoc } from "./itbms.js";
import type { SourceDoc } from "./roles.js";

const RATE = "0.07";
const SINCE = "2026-01-01";
const AT = new Date("2026-11-20T15:00:00Z");

function inv(number: string, subtotal: string, discount: string, itbms: string, total: string, extra: Partial<Extract<SourceDoc, { kind: "factura" }>> = {}): SourceDoc {
  return { kind: "factura", key: `factura:${number}`, sourceId: number, number, accountId: "A", customerName: "TEST Ferretería", at: AT, simulated: false, lines: [], subtotal, discount, itbms, total, ...extra };
}
const R1 = inv("FAC-2026-000001", "494.00", "37.50", "31.96", "488.46", { fiscalNumber: "0000000123", cufe: "FE-SIM-0001" });
const R2 = inv("FAC-2026-000002", "200.00", "0.00", "14.00", "214.00");
const R12: Extract<SourceDoc, { kind: "nota_credito" }> = {
  kind: "nota_credito",
  key: "nota_credito:1",
  sourceId: "1",
  number: "NC-2026-000001",
  fiscalNumber: "NC-0001",
  cufe: "FE-SIM-0002",
  invoiceNumber: "FAC-2026-000001",
  accountId: "A",
  at: AT,
  simulated: false,
  reason: "garantia",
  subtotal: "375.00",
  itbms: "26.25",
  total: "401.25",
};
const R7: Extract<SourceDoc, { kind: "pago" }> = { kind: "pago", key: "pago:1", sourceId: "1", number: "FAC-2026-000001", accountId: "A", at: AT, simulated: false, channel: "tarjeta", paymentKind: "automatico", amount: "401.25", fee: "14.54", withheld: "13.13" };
const R11: Extract<SourceDoc, { kind: "pago" }> = { ...R7, key: "pago:2", sourceId: "2", channel: "manual", paymentKind: "retencion", amount: "13.13", fee: "0.00", withheld: "0.00" };
const REF: SourceDoc = { kind: "reembolso", key: "reembolso:1", sourceId: "1", number: "NC-2026-000001", accountId: "A", at: AT, simulated: true, channel: "tarjeta", status: "aprobado", amount: "401.25" };

const posted = (doc: SourceDoc, postingPeriod = "2026-11", documentDate = "2026-11-20", late = false, thirdParty?: PostedDoc["thirdParty"]): PostedDoc => ({ doc, postingPeriod, late, documentDate, thirdParty });

describe("T-I itbmsSummary", () => {
  const docs = [posted(R1), posted(R2), posted(R12), posted(R7), posted(R11)];
  it("mes row of 2026-11", () => {
    expect(itbmsSummary(docs, "2026-11", "2026-11", RATE, SINCE)).toEqual([
      {
        period: "2026-11",
        block: "mes",
        documentPeriod: "2026-11",
        invoicedBase: "656.50",
        invoicedItbms: "45.96",
        creditedBase: "375.00",
        creditedItbms: "26.25",
        netBase: "281.50",
        netItbms: "19.71",
        withheldByCard: "13.13",
        withheldByCustomers: "13.13",
        documents: 5,
        simulatedDocuments: 0,
        mismatches: [],
      },
    ]);
  });
  it("an invoice with base 100.00 and ITBMS 7.01 is listed; dated before rateSince it is not", () => {
    const bad = inv("FAC-2026-000009", "100.00", "0.00", "7.01", "107.01");
    const [row] = itbmsSummary([posted(bad)], "2026-11", "2026-11", RATE, SINCE);
    expect(row?.mismatches).toEqual([{ number: "FAC-2026-000009", base: "100.00", recorded: "7.01", expected: "7.00" }]);
    const [old] = itbmsSummary([posted(bad, "2026-11", "2026-11-20")], "2026-11", "2026-11", RATE, "2026-11-21");
    expect(old?.mismatches).toEqual([]);
    const two = itbmsSummary([posted(inv("FAC-2026-000011", "100.00", "0.00", "7.02", "107.02")), posted(bad)], "2026-11", "2026-11", RATE, SINCE);
    expect(two[0]?.mismatches.map((m) => m.number)).toEqual(["FAC-2026-000009", "FAC-2026-000011"]);
  });
  it("R2 posted late in 2026-12 (document 2026-11-28): absent from 2026-11, own tardíos row in 2026-12", () => {
    const rows = itbmsSummary([posted(R1), posted(R2, "2026-12", "2026-11-28", true)], "2026-11", "2026-12", RATE, SINCE);
    expect(rows.map((r) => [r.period, r.block, r.documentPeriod, r.invoicedBase, r.invoicedItbms, r.documents])).toEqual([
      ["2026-11", "mes", "2026-11", "456.50", "31.96", 1],
      ["2026-12", "mes", "2026-12", "0.00", "0.00", 0],
      ["2026-12", "tardios", "2026-11", "200.00", "14.00", 1],
    ]);
    expect(itbmsRowLabel(rows[2] ?? { block: "tardios", period: "2026-12", documentPeriod: "2026-11" })).toBe("Documentos de noviembre de 2026 registrados en diciembre de 2026");
    expect(itbmsRowLabel(rows[0] ?? { block: "mes", period: "2026-11", documentPeriod: "2026-11" })).toBe("Documentos del mes");
  });
  it("tardíos rows sort by document month; documents outside the range are ignored; simulated counted apart; refunds count as documents", () => {
    const rows = itbmsSummary(
      [posted(R2, "2026-12", "2026-11-28", true), posted(R1, "2026-12", "2026-10-15", true), posted(REF, "2026-12", "2026-12-02"), posted(R12, "2027-01", "2027-01-02")],
      "2026-12",
      "2026-12",
      RATE,
      SINCE,
    );
    expect(rows.map((r) => [r.block, r.documentPeriod, r.documents, r.simulatedDocuments])).toEqual([
      ["mes", "2026-12", 1, 1],
      ["tardios", "2026-10", 1, 0],
      ["tardios", "2026-11", 1, 0],
    ]);
  });
  it("labels and the note (fee sentence included)", () => {
    expect(ITBMS_BLOCK_LABELS).toEqual({ mes: "Documentos del mes", tardios: "Documentos tardíos" });
    expect(ITBMS_NOTE).toContain("Pendiente revisión del contador.");
    expect(ITBMS_NOTE).toContain("El ITBMS incluido en las comisiones de cobro no se separa.");
    expect(() => itbmsSummary([], "2026-11", "2026-11", RATE, "2026")).toThrow(RangeError);
  });
});

describe("T-ID itbmsDetail", () => {
  const third = { name: "TEST Ferretería, S.A.", ruc: "155586305-2-2014", dv: "22" };
  it("R1 and R12 → two rows, the credit note negative, fiscal number and CUFE copied, RUC and DV apart", () => {
    const rows = itbmsDetail([posted(R12, "2026-11", "2026-11-21", false, third), posted(R1, "2026-11", "2026-11-20", false, third), posted(R7)], "2026-11", "2026-11", RATE, SINCE);
    expect(rows).toEqual([
      {
        date: "2026-11-20",
        kindLabel: "Factura",
        number: "FAC-2026-000001",
        fiscalNumber: "0000000123",
        cufe: "FE-SIM-0001",
        company: "TEST Ferretería, S.A.",
        ruc: "155586305-2-2014",
        dv: "22",
        base: "456.50",
        itbms: "31.96",
        total: "488.46",
        expectedItbms: "31.96",
        difference: "0.00",
        simulated: false,
        postingPeriod: "2026-11",
        late: false,
      },
      {
        date: "2026-11-21",
        kindLabel: "Nota de crédito",
        number: "NC-2026-000001",
        fiscalNumber: "NC-0001",
        cufe: "FE-SIM-0002",
        company: "TEST Ferretería, S.A.",
        ruc: "155586305-2-2014",
        dv: "22",
        base: "-375.00",
        itbms: "-26.25",
        total: "-401.25",
        expectedItbms: "-26.25",
        difference: "0.00",
        simulated: false,
        postingPeriod: "2026-11",
        late: false,
      },
    ]);
  });
  it("without a third-party snapshot: invoice uses its customer name, credit note empty; before rateSince no expected ITBMS; ordered by posting period, date, number", () => {
    const bad = inv("FAC-2026-000009", "100.00", "0.00", "7.01", "107.01", { simulated: true });
    const rows = itbmsDetail(
      [posted(bad, "2026-12", "2026-11-28", true), posted({ ...R12, fiscalNumber: undefined, cufe: undefined }, "2026-11", "2026-11-05"), posted(R2, "2026-11", "2026-11-05"), posted(R1, "2027-01")],
      "2026-11",
      "2026-12",
      RATE,
      "2026-11-10",
    );
    expect(rows.map((r) => [r.postingPeriod, r.number, r.company, r.fiscalNumber, r.cufe, r.expectedItbms, r.difference, r.simulated, r.late])).toEqual([
      ["2026-11", "FAC-2026-000002", "TEST Ferretería", null, null, null, null, false, false],
      ["2026-11", "NC-2026-000001", "", null, null, null, null, false, false],
      ["2026-12", "FAC-2026-000009", "TEST Ferretería", null, null, "7.00", "0.01", true, true],
    ]);
    expect(() => itbmsDetail([], "2026-11", "x", RATE, SINCE)).toThrow(RangeError);
  });
});
