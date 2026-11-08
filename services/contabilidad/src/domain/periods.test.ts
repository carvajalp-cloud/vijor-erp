import { describe, expect, it } from "vitest";

import { canClose, canReopen, isProvisional, postingTarget, reversalTarget } from "./periods.js";
import { MAX_PERIOD_WALK, nextPeriod } from "./time.js";

const set = (...p: string[]) => new Set(p);
const open = { status: "abierto" as const, pendingDocuments: 0, lag: 0 };

/** More closed months than the walk allows, starting at `from`. */
function closedRun(from: string): Set<string> {
  const s = new Set<string>();
  let p = from;
  for (let i = 0; i <= MAX_PERIOD_WALK + 1; i++) {
    s.add(p);
    p = nextPeriod(p);
  }
  return s;
}

describe("T-P postingTarget", () => {
  it("P3 open month → same date, not late", () => {
    expect(postingTarget("2026-11-20", set())).toEqual({ period: "2026-11", entryDate: "2026-11-20", late: false });
  });
  it("P4 closed month → first day of the next, late", () => {
    expect(postingTarget("2026-11-20", set("2026-11"))).toEqual({ period: "2026-12", entryDate: "2026-12-01", late: true });
  });
  it("P5 two closed months", () => {
    expect(postingTarget("2026-11-20", set("2026-11", "2026-12"))).toEqual({ period: "2027-01", entryDate: "2027-01-01", late: true });
  });
  it("P6 December closed rolls the year", () => {
    expect(postingTarget("2026-12-31", set("2026-12"))).toEqual({ period: "2027-01", entryDate: "2027-01-01", late: true });
  });
  it("an earlier closed month does not matter; invalid date and endless closed runs throw", () => {
    expect(postingTarget("2026-11-20", set("2026-10"))).toEqual({ period: "2026-11", entryDate: "2026-11-20", late: false });
    expect(() => postingTarget("2026-11-31", set())).toThrow(RangeError);
    expect(() => postingTarget("2026-11-20", closedRun("2026-11"))).toThrow(RangeError);
  });
});

describe("T-P canClose / canReopen", () => {
  it("P7 before the Panamá end of month → periodo_en_curso", () => {
    expect(canClose("2026-11", new Date("2026-12-01T04:59:00Z"), open)).toEqual({ ok: false, code: "periodo_en_curso" });
  });
  it("P8 at 00:00 Panamá of the next month → ok", () => {
    expect(canClose("2026-11", new Date("2026-12-01T05:00:00Z"), open)).toEqual({ ok: true });
  });
  it("P9 pending documents", () => {
    expect(canClose("2026-11", new Date("2026-12-01T05:00:00Z"), { ...open, pendingDocuments: 2 })).toEqual({ ok: false, code: "documentos_pendientes" });
  });
  it("P10 lag", () => {
    expect(canClose("2026-11", new Date("2026-12-01T05:00:00Z"), { ...open, lag: 3 })).toEqual({ ok: false, code: "datos_en_camino" });
  });
  it("P11 closed → ya_cerrado first, even while the month runs", () => {
    expect(canClose("2026-11", new Date("2026-11-15T05:00:00Z"), { status: "cerrado", pendingDocuments: 2, lag: 3 })).toEqual({ ok: false, code: "ya_cerrado" });
  });
  it("order: periodo_en_curso before pending, pending before lag", () => {
    expect(canClose("2026-11", new Date("2026-11-30T12:00:00Z"), { ...open, pendingDocuments: 1, lag: 1 })).toEqual({ ok: false, code: "periodo_en_curso" });
    expect(canClose("2026-11", new Date("2026-12-02T12:00:00Z"), { ...open, pendingDocuments: 1, lag: 1 })).toEqual({ ok: false, code: "documentos_pendientes" });
  });
  it("P12 canReopen(abierto) → ya_abierto; cerrado → ok", () => {
    expect(canReopen({ status: "abierto" })).toEqual({ ok: false, code: "ya_abierto" });
    expect(canReopen({ status: "cerrado" })).toEqual({ ok: true });
  });
});

describe("T-P reversalTarget", () => {
  it("P13 original month open → original period and entry date", () => {
    expect(reversalTarget("2026-11", "2026-11-20", set(), "2026-12-03")).toEqual({ period: "2026-11", entryDate: "2026-11-20" });
  });
  it("P14 original closed → current Panamá period, today", () => {
    expect(reversalTarget("2026-11", "2026-11-20", set("2026-11"), "2026-12-03")).toEqual({ period: "2026-12", entryDate: "2026-12-03" });
  });
  it("P15 original and current closed → next open period, its first day", () => {
    expect(reversalTarget("2026-11", "2026-11-20", set("2026-11", "2026-12"), "2026-12-03")).toEqual({ period: "2027-01", entryDate: "2027-01-01" });
  });
  it("no open period within the walk → null (409 sin_periodo_abierto); invalid input throws", () => {
    const closed = closedRun("2026-12");
    closed.add("2026-11");
    expect(reversalTarget("2026-11", "2026-11-20", closed, "2026-12-03")).toBeNull();
    expect(() => reversalTarget("2026-13", "2026-11-20", set(), "2026-12-03")).toThrow(RangeError);
    expect(() => reversalTarget("2026-11", "2026-11-31", set(), "2026-12-03")).toThrow(RangeError);
  });
});

describe("T-P isProvisional", () => {
  it("P16 saldos with an earlier open month → true", () => {
    expect(isProvisional("saldos", "2026-11", "2026-11", "2026-10", set("2026-11"))).toBe(true);
  });
  it("P17 rango ignores earlier months → false", () => {
    expect(isProvisional("rango", "2026-11", "2026-11", "2026-10", set("2026-11"))).toBe(false);
  });
  it("P18 saldos with every month closed → false", () => {
    expect(isProvisional("saldos", "2026-11", "2026-11", "2026-10", set("2026-10", "2026-11"))).toBe(false);
  });
  it("rango with an open month in the range → true; saldos without history uses from; firstPeriod after from is ignored", () => {
    expect(isProvisional("rango", "2026-10", "2026-11", null, set("2026-10"))).toBe(true);
    expect(isProvisional("saldos", "2026-11", "2026-11", null, set("2026-11"))).toBe(false);
    expect(isProvisional("saldos", "2026-10", "2026-11", "2026-11", set("2026-10", "2026-11"))).toBe(false);
  });
});
