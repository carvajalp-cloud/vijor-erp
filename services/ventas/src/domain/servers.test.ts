import { describe, expect, it } from "vitest";

import { inventorySummary, isPdf, scanReportKey, volumeRate } from "./servers.js";

describe("server inventory (phase 14)", () => {
  it("summarises count, internet-facing and systems, largest first", () => {
    const s = inventorySummary([
      { os: "Ubuntu", internet: true },
      { os: "Windows Server 2019", internet: false },
      { os: "Windows Server 2019", internet: true, role: "correo" },
    ]);
    expect(s).toEqual({ count: 3, internetFacing: 2, bySystem: [{ os: "Windows Server 2019", count: 2 }, { os: "Ubuntu", count: 1 }] });
  });

  it("knows a PDF by its first bytes", () => {
    expect(isPdf(Buffer.from("%PDF-1.7\n..."))).toBe(true);
    expect(isPdf(Buffer.from("<html>"))).toBe(false);
    expect(isPdf(Buffer.alloc(0))).toBe(false);
  });

  it("keeps one folder per lead", () => {
    expect(scanReportKey("l1", "f1")).toBe("escaneos/l1/f1.pdf");
  });

  it("applies the volume rate from the threshold on, counting every server", () => {
    const p = { VOLUME_MIN_QTY: "10", VOLUME_DISCOUNT: "0.15" };
    expect(volumeRate(p, 9)).toBe("0");
    expect(volumeRate(p, 10)).toBe("0.15");
    expect(volumeRate({}, 50)).toBe("0");
    expect(volumeRate({ VOLUME_MIN_QTY: "x", VOLUME_DISCOUNT: "0.15" }, 50)).toBe("0");
    expect(volumeRate({ VOLUME_MIN_QTY: "10", VOLUME_DISCOUNT: "1.5" }, 50)).toBe("0");
  });
});
