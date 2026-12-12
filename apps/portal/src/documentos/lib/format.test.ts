import { describe, expect, it } from "vitest";

import { dayKey, formatDateTime, formatDayInline, formatRange, groupByDay, money, ratePercent } from "./format";

describe("format", () => {
  it("prints prices the Panamanian way without inventing cents", () => {
    expect(money("300.00")).toBe("$300");
    expect(money("79.00")).toBe("$79");
    expect(money("1250.50")).toBe("$1,250.50");
    expect(money(null)).toBe("");
  });
  it("groups slots by Panamá day and prints 2-hour ranges", () => {
    const a = "2026-11-13T13:00:00.000Z"; // 08:00 Panamá
    const b = "2026-11-13T15:00:00.000Z";
    const c = "2026-11-16T13:00:00.000Z";
    expect(dayKey(a)).toBe("2026-11-13");
    const groups = groupByDay([{ startAt: a }, { startAt: b }, { startAt: c }]);
    expect(groups.map((g) => g.day)).toEqual(["2026-11-13", "2026-11-16"]);
    expect(groups[0]!.slots).toHaveLength(2);
    expect(formatRange(a, 120)).toMatch(/8:00.*10:00/);
  });
  it("prints the ITBMS rate as a percentage", () => {
    expect(ratePercent("0.07")).toBe("7");
    expect(ratePercent("0.075")).toBe("7.5");
    expect(ratePercent("0.10")).toBe("10");
    expect(ratePercent("")).toBe("");
  });
  it("prints a deadline with weekday, date and Panamá time", () => {
    expect(formatDateTime("2026-11-13T11:00:00.000Z")).toBe("viernes, 13 de noviembre a las 6:00 a. m.");
    expect(formatDateTime("2026-11-13T22:30:00.000Z")).toBe("viernes, 13 de noviembre a las 5:30 p. m.");
    expect(formatDateTime("2026-11-13T18:00:00.000Z")).toBe("viernes, 13 de noviembre a la 1:00 p. m.");
    // 04:30 UTC on the 14th is still the 13th in Panamá (UTC-5)
    expect(formatDateTime("2026-11-14T04:30:00.000Z")).toBe("viernes, 13 de noviembre a las 11:30 p. m.");
    expect(formatDayInline("2026-11-16T13:00:00.000Z")).toBe("lunes, 16 de noviembre");
  });
});
