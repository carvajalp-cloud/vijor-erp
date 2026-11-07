import { describe, expect, it } from "vitest";

import { documentNumber, fiscalNumber, fiscalSeries } from "./numbering.js";
import { yearPa } from "./time.js";

describe("documentNumber (§5.10, M8)", () => {
  it("zero-padded to 6", () => {
    expect(documentNumber("FAC", 2026, 1)).toBe("FAC-2026-000001");
    expect(documentNumber("NC", 2027, 1234567)).toBe("NC-2027-1234567");
  });
  it("8:30 p. m. of 31 Dec in Panamá is still last year", () => {
    expect(documentNumber("FAC", yearPa(new Date("2027-01-01T04:30Z")), 7)).toBe("FAC-2026-000007");
  });
  it("rejects a non-positive or fractional sequence", () => {
    expect(() => documentNumber("FAC", 2026, 0)).toThrow(RangeError);
    expect(() => documentNumber("FAC", 2026, 1.5)).toThrow(RangeError);
  });
});

describe("fiscal series and number (§17.4)", () => {
  it("FE-01 for invoices, FE-04 for credit notes", () => {
    expect(fiscalSeries("factura", "001")).toBe("FE-01-001");
    expect(fiscalSeries("nota_credito", "001")).toBe("FE-04-001");
  });
  it("zero-padded to 10", () => {
    expect(fiscalNumber(42)).toBe("0000000042");
    expect(() => fiscalNumber(-1)).toThrow(RangeError);
  });
});
