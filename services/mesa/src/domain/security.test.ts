import { describe, expect, it } from "vitest";

import {
  CLOCK_STAGES,
  type SecurityState,
  confirmPlan,
  dueStages,
  hoursLeft,
  nextCheckAt,
  securityDeadline,
  securityDisplay,
  stageAt,
  validateKnownAt,
} from "./security.js";
import { fromPanama } from "./time.js";

const HOUR = 3_600_000;
const MIN = 60_000;
const fri = fromPanama(2026, 11, 13, 17, 0);
const state = (sent: string[] = [], skipped: string[] = []): SecurityState => ({
  sent: Object.fromEntries(sent.map((s) => [s, "2026-11-13T22:00:00.000Z"])),
  skipped,
});
const open = (knownAt: Date, s: SecurityState) => ({ knownAt, status: "abierto" as const, state: s });

describe("security clock (§5.2.3)", () => {
  it("S1 known Fri 13-Nov 17:00 → deadline Mon 16-Nov 17:00 (the weekend counts)", () => {
    expect(securityDeadline(fri).getTime()).toBe(fromPanama(2026, 11, 16, 17, 0).getTime());
  });

  it("S2 known Tue 10-Nov 10:00 (holiday) → deadline Fri 13-Nov 10:00 (holidays count)", () => {
    expect(securityDeadline(fromPanama(2026, 11, 10, 10, 0)).getTime()).toBe(fromPanama(2026, 11, 13, 10, 0).getTime());
  });

  it("S3 nothing sent, now Sat 14 17:01 → due [recordatorio_24h]; next = Sat 14 17:00 (still pending)", () => {
    const v = open(fri, state());
    expect(dueStages(v, fromPanama(2026, 11, 14, 17, 1))).toEqual(["recordatorio_24h"]);
    expect(nextCheckAt(v)?.getTime()).toBe(fromPanama(2026, 11, 14, 17, 0).getTime());
  });

  it("S4 sent {recordatorio_24h} → due []; next = Sun 15 17:00", () => {
    const v = open(fri, state(["recordatorio_24h"]));
    expect(dueStages(v, fromPanama(2026, 11, 14, 17, 1))).toEqual([]);
    expect(nextCheckAt(v)?.getTime()).toBe(fromPanama(2026, 11, 15, 17, 0).getTime());
  });

  it("S5 sent {24h, 48h}, now Mon 16 11:00 → due [alerta_66h]", () => {
    expect(dueStages(open(fri, state(["recordatorio_24h", "recordatorio_48h"])), fromPanama(2026, 11, 16, 11, 0))).toEqual(["alerta_66h"]);
  });

  it("S6 sent {24h, 48h, 66h}, now Mon 16 17:00 → due [vencido]; after sending: next null", () => {
    const sent = ["recordatorio_24h", "recordatorio_48h", "alerta_66h"];
    expect(dueStages(open(fri, state(sent)), fromPanama(2026, 11, 16, 17, 0))).toEqual(["vencido"]);
    expect(nextCheckAt(open(fri, state([...sent, "vencido"])))).toBeNull();
  });

  it("S7 status cerrado → due [], next null, display cerrado, hoursLeft null", () => {
    const v = { knownAt: fri, status: "cerrado" as const, state: state() };
    expect(dueStages(v, fromPanama(2026, 11, 20))).toEqual([]);
    expect(nextCheckAt(v)).toBeNull();
    expect(securityDisplay(v, fromPanama(2026, 11, 14))).toEqual({ state: "cerrado", hoursLeft: null });
  });

  it("S8 confirmPlan(known = now − 30 h) → skipped [recordatorio_24h], dueNow [], next = known + 48 h", () => {
    const now = new Date(fri.getTime() + 30 * HOUR);
    expect(confirmPlan(fri, now)).toEqual({
      deadlineAt: securityDeadline(fri),
      skipped: ["recordatorio_24h"],
      dueNow: [],
      nextCheckAt: new Date(fri.getTime() + 48 * HOUR),
    });
  });

  it("S9 confirmPlan(known = now − 80 h) → skipped [24h, 48h, 66h], dueNow [vencido], next null", () => {
    const p = confirmPlan(fri, new Date(fri.getTime() + 80 * HOUR));
    expect(p.skipped).toEqual(["recordatorio_24h", "recordatorio_48h", "alerta_66h"]);
    expect(p.dueNow).toEqual(["vencido"]);
    expect(p.nextCheckAt).toBeNull();
  });

  it("S10 confirmPlan(known = now) → skipped [], dueNow [], next = known + 24 h", () => {
    expect(confirmPlan(fri, fri)).toMatchObject({ skipped: [], dueNow: [], nextCheckAt: new Date(fri.getTime() + 24 * HOUR) });
  });

  it("S11 display at known + 10 h / + 50 h / + 73 h → en_plazo 62 · por_vencer 22 · vencido 0", () => {
    const v = { knownAt: fri, status: "abierto" as const };
    expect(securityDisplay(v, new Date(fri.getTime() + 10 * HOUR))).toEqual({ state: "en_plazo", hoursLeft: 62 });
    expect(securityDisplay(v, new Date(fri.getTime() + 50 * HOUR))).toEqual({ state: "por_vencer", hoursLeft: 22 });
    expect(securityDisplay(v, new Date(fri.getTime() + 73 * HOUR))).toEqual({ state: "vencido", hoursLeft: 0 });
    expect(securityDisplay(v, new Date(fri.getTime() + 48 * HOUR)).state).toBe("por_vencer"); // exactly 24 h left
  });

  it("S12 hoursLeft(deadline, deadline + 1 min) → 0", () => {
    const d = securityDeadline(fri);
    expect(hoursLeft(d, new Date(d.getTime() + MIN))).toBe(0);
    expect(hoursLeft(d, new Date(d.getTime() - 90 * MIN))).toBe(1);
  });

  it("S13 validateKnownAt: future → futuro, 31 days before the opening → muy_antiguo, 2 h before → ok", () => {
    const now = fromPanama(2026, 11, 20, 10, 0);
    const opened = fromPanama(2026, 11, 19, 9, 0);
    expect(validateKnownAt(new Date(now.getTime() + MIN), now, opened)).toEqual({ ok: false, reason: "futuro" });
    expect(validateKnownAt(new Date(opened.getTime() - 31 * 24 * HOUR), now, opened)).toEqual({ ok: false, reason: "muy_antiguo" });
    expect(validateKnownAt(new Date(opened.getTime() - 2 * HOUR), now, opened)).toEqual({ ok: true });
  });

  it("stages fall due at 24/48/66/72 hours; skipped stages never come back", () => {
    expect(CLOCK_STAGES.map((s) => (stageAt(fri, s).getTime() - fri.getTime()) / HOUR)).toEqual([24, 48, 66, 72]);
    const v = open(fri, state([], ["recordatorio_24h", "recordatorio_48h"]));
    expect(dueStages(v, new Date(fri.getTime() + 70 * HOUR))).toEqual(["alerta_66h"]);
  });
});
