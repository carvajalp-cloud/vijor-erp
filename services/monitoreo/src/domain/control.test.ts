import { describe, expect, it } from "vitest";

import { type ControlState, blindMinutes, nextControlState } from "./control.js";

const t0 = new Date("2026-11-07T15:00:00.000Z");
const at = (run: number) => new Date(t0.getTime() + run * 60_000);

describe("nextControlState", () => {
  it("declares blindness on the 5th consecutive failed run, once", () => {
    let s: ControlState = { failedRuns: 0, blindSince: null };
    for (let run = 1; run <= 4; run++) {
      const r = nextControlState(s, false, at(run), 5);
      expect(r.transition).toBeNull();
      expect(r.next).toEqual({ failedRuns: run, blindSince: null });
      s = r.next;
    }
    const fifth = nextControlState(s, false, at(5), 5);
    expect(fifth).toEqual({ next: { failedRuns: 5, blindSince: at(5) }, transition: "blind" });
    const sixth = nextControlState(fifth.next, false, at(6), 5);
    expect(sixth).toEqual({ next: { failedRuns: 6, blindSince: at(5) }, transition: null });
  });

  it("restores and resets on the first good run while blind", () => {
    const blind: ControlState = { failedRuns: 7, blindSince: at(5) };
    expect(nextControlState(blind, true, at(8), 5)).toEqual({
      next: { failedRuns: 0, blindSince: null },
      transition: "restored",
    });
  });

  it("only resets the counter on a good run while not blind", () => {
    expect(nextControlState({ failedRuns: 3, blindSince: null }, true, at(4), 5)).toEqual({
      next: { failedRuns: 0, blindSince: null },
      transition: null,
    });
    expect(nextControlState({ failedRuns: 0, blindSince: null }, true, at(1), 5).transition).toBeNull();
  });

  it("with blindRuns 1 the first failure is already blind", () => {
    expect(nextControlState({ failedRuns: 0, blindSince: null }, false, at(1), 1)).toEqual({
      next: { failedRuns: 1, blindSince: at(1) },
      transition: "blind",
    });
  });
});

describe("blindMinutes", () => {
  it("rounds up and is never negative", () => {
    expect(blindMinutes(at(0), new Date(at(12).getTime() + 1_000))).toBe(13);
    expect(blindMinutes(at(0), at(0))).toBe(0);
    expect(blindMinutes(at(5), at(0))).toBe(0);
  });
});
