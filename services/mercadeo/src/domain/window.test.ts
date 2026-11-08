import { describe, expect, it } from "vitest";

import { fromPa } from "./time.js";
import { inWindow, nextSendAt } from "./window.js";

/** Panamá wall clock, November 2026 (2026-11-09 is a Monday). */
const pa = (day: number, hh: number, mm: number, ss = 0) => new Date(fromPa(2026, 11, day, hh, mm).getTime() + ss * 1000);

describe("send window (T-W)", () => {
  const rows: [string, Date, Date | "itself"][] = [
    ["W1 Mon 07:59", pa(9, 7, 59), pa(9, 8, 0)],
    ["W2 Wed 10:00", pa(11, 10, 0), "itself"],
    ["W3 Fri 18:00", pa(13, 18, 0), pa(14, 8, 0)],
    ["W4 Sat 11:59", pa(14, 11, 59), "itself"],
    ["W5 Sat 12:00", pa(14, 12, 0), pa(16, 8, 0)],
    ["W6 Sun 10:00", pa(15, 10, 0), pa(16, 8, 0)],
    ["W7 Mon 17:59:59", pa(9, 17, 59, 59), "itself"],
    ["W8 Tue 03 holiday", pa(3, 10, 0), pa(6, 8, 0)],
    ["W9 Mon 18:00 (Tue 10 holiday)", pa(9, 18, 0), pa(11, 8, 0)],
    ["W10 Fri 27 18:00 (Sat 28 holiday)", pa(27, 18, 0), pa(30, 8, 0)],
  ];
  it.each(rows)("%s", (_id, at, expected) => {
    const out = nextSendAt(at);
    expect(out.toISOString()).toBe((expected === "itself" ? at : expected).toISOString());
    expect(inWindow(at)).toBe(expected === "itself");
  });
  it("UTC = Panamá + 5 h", () => {
    expect(nextSendAt(new Date("2026-11-09T12:59:00Z")).toISOString()).toBe("2026-11-09T13:00:00.000Z");
  });
  it("Sunday before 08:00 and Saturday 08:00 boundaries", () => {
    expect(nextSendAt(pa(15, 6, 0)).toISOString()).toBe(pa(16, 8, 0).toISOString());
    expect(inWindow(pa(14, 8, 0))).toBe(true);
    expect(inWindow(pa(14, 7, 59))).toBe(false);
  });
  it("Christmas week 2026 skips the 25th", () => {
    expect(nextSendAt(fromPa(2026, 12, 24, 18, 0)).toISOString()).toBe(fromPa(2026, 12, 26, 8, 0).toISOString());
  });
});
