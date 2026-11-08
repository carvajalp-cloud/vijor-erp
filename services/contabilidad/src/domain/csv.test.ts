import { describe, expect, it } from "vitest";

import { CRLF, CSV_BOM, csvCell, csvLine, num, toCsv } from "./csv.js";

describe("T-CSV toCsv", () => {
  const out = toCsv(
    ["Fecha", "Tercero", "Descripción", "Débito"],
    [
      ["2026-11-20", "Pérez, S.A.", 'He said "hola"', num("-12.50")],
      ["2026-11-21", "=SUM(A1)", null, num("0.00")],
      ["2026-11-22", "", undefined, 3],
    ],
  );
  it("starts with the BOM, uses CRLF and ends with CRLF", () => {
    expect(out.startsWith("﻿")).toBe(true);
    expect(out.startsWith(CSV_BOM + "Fecha,Tercero,Descripción,Débito\r\n")).toBe(true);
    expect(out.endsWith(CRLF)).toBe(true);
    expect(out.split(CRLF)).toHaveLength(5);
  });
  it("quotes commas and doubles quotes; numeric cells raw; formula guard on text; empty and null → empty", () => {
    const lines = out.slice(1).split(CRLF);
    expect(lines[1]).toBe('2026-11-20,"Pérez, S.A.","He said ""hola""",-12.50');
    expect(lines[2]).toBe("2026-11-21,'=SUM(A1),,0.00");
    expect(lines[3]).toBe("2026-11-22,,,3");
  });
  it("formula guard covers = + - @ tab CR; text amounts are guarded, numeric are not", () => {
    expect(csvCell("+1")).toBe("'+1");
    expect(csvCell("-12.50")).toBe("'-12.50");
    expect(csvCell("@x")).toBe("'@x");
    expect(csvCell("\tx")).toBe("'\tx");
    expect(csvCell("\rx")).toBe("\"'\rx\"");
    expect(csvCell("línea\nnueva")).toBe('"línea\nnueva"');
    expect(csvCell(num("-12.50"))).toBe("-12.50");
    expect(csvCell("a-b")).toBe("a-b");
  });
  it("rejects malformed numeric cells and non-finite numbers", () => {
    expect(() => csvCell(num("1,000.00"))).toThrow(RangeError);
    expect(() => csvCell(Number.NaN)).toThrow(RangeError);
  });
  it("header only and csvLine", () => {
    expect(toCsv(["Cliente", "Saldo"], [])).toBe("﻿Cliente,Saldo\r\n");
    expect(csvLine(["TOTAL", null, null, num("87.21")])).toBe("TOTAL,,,87.21\r\n");
  });
});
