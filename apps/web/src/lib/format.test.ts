import { describe, expect, it } from "vitest";

import { dayKey, formatRange, groupByDay, money } from "./format";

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
});
