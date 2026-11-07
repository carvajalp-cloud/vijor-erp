import { describe, expect, it } from "vitest";

import { DEFAULT_CALENDAR } from "./agenda.js";
import { PANAMA_HOLIDAYS } from "./holidays-pa.js";
import {
  AT_RISK_MIN,
  MAX_PLAN_DAYS,
  MAX_SCAN_DAYS,
  STANDARD_POLICY,
  type SlaCalendar,
  type SlaView,
  addBusinessMinutes,
  businessMinutesBetween,
  earliestOnsiteStart,
  escalatedLevels,
  escalatedTo,
  escalationLevels,
  initialSlaState,
  isOpenAt,
  nextBusinessInstant,
  nextOnsiteDay,
  onsiteDueAt,
  openingOn,
  policyFor,
  policyFromRow,
  responsePlan,
  slaDecision,
  slaDisplay,
  slaJobId,
} from "./sla.js";
import { addDays, fromPanama, panamaDay, toPanama } from "./time.js";

const cal: SlaCalendar = { cfg: DEFAULT_CALENDAR, holidays: new Set(PANAMA_HOLIDAYS.map((h) => h.day)) };
const closed: SlaCalendar = { cfg: { ...DEFAULT_CALENDAR, days: {} }, holidays: new Set() };
const pad = (n: number): string => String(n).padStart(2, "0");
/** "YYYY-MM-DD HH:MM" in Panamá. */
const fmt = (d: Date | null): string => {
  if (!d) return "none";
  const p = toPanama(d);
  return `${panamaDay(d)} ${pad(p.hour)}:${pad(p.minute)}`;
};
const pa = (year: number, month: number, day: number, hour = 0, minute = 0): Date => fromPanama(year, month, day, hour, minute);
const nov = (day: number, hour: number, minute = 0): Date => pa(2026, 11, day, hour, minute);
const plan = (opened: Date, pausedMinutes = 0) => {
  const p = responsePlan(opened, STANDARD_POLICY, pausedMinutes, cal);
  return { clock: fmt(p.clockStartsAt), due: fmt(p.dueAt), levels: p.escalations.map((e) => `${e.level}@${fmt(e.at)}`) };
};

const base: SlaView = {
  openedAt: nov(12, 10),
  exempt: false,
  policy: STANDARD_POLICY,
  pausedMinutes: 0,
  pausedSince: null,
  firstResponseAt: null,
  resolvedAt: null,
  escalated: new Set<number>(),
  breachedRespuesta: false,
  onsiteDueAt: null,
  onsiteStoppedAt: null,
  breachedSitio: false,
  onsiteDeferred: false,
};
const view = (over: Partial<SlaView> = {}): SlaView => ({ ...base, ...over });

describe("responsePlan (business hours, REQ-2)", () => {
  it("S1 Thu 12-Nov 10:00: e60 11:00, e90 11:30, due 12:00", () => {
    expect(plan(nov(12, 10))).toEqual({ clock: "2026-11-12 10:00", due: "2026-11-12 12:00", levels: ["60@2026-11-12 11:00", "90@2026-11-12 11:30"] });
  });

  it("S2 Fri 13-Nov 17:30: Saturday morning counts", () => {
    expect(plan(nov(13, 17, 30))).toEqual({ clock: "2026-11-13 17:30", due: "2026-11-14 09:30", levels: ["60@2026-11-14 08:30", "90@2026-11-14 09:00"] });
  });

  it("S3 Fri 27-Nov 17:30 with Sat 28 a holiday: Friday 17:30 → Monday 08:30", () => {
    expect(plan(nov(27, 17, 30))).toEqual({ clock: "2026-11-27 17:30", due: "2026-11-30 09:30", levels: ["60@2026-11-30 08:30", "90@2026-11-30 09:00"] });
  });

  it("S4 Sat 14-Nov 11:30 → Monday", () => {
    expect(plan(nov(14, 11, 30))).toEqual({ clock: "2026-11-14 11:30", due: "2026-11-16 09:30", levels: ["60@2026-11-16 08:30", "90@2026-11-16 09:00"] });
  });

  it("S5 Mon 9-Nov 17:00 with Tue 10 a holiday: a level ending at the close returns the close", () => {
    expect(plan(nov(9, 17))).toEqual({ clock: "2026-11-09 17:00", due: "2026-11-11 09:00", levels: ["60@2026-11-09 18:00", "90@2026-11-11 08:30"] });
  });

  it("S6 opened on the holiday Tue 10-Nov 10:00: the clock starts Wed 08:00", () => {
    expect(plan(nov(10, 10))).toMatchObject({ clock: "2026-11-11 08:00", due: "2026-11-11 10:00" });
  });

  it("S7 outside hours: the clock starts at the next opening", () => {
    expect(plan(nov(12, 20))).toMatchObject({ clock: "2026-11-13 08:00", due: "2026-11-13 10:00" });
    expect(plan(nov(15, 9))).toMatchObject({ clock: "2026-11-16 08:00", due: "2026-11-16 10:00" });
    expect(plan(nov(12, 6, 30))).toMatchObject({ clock: "2026-11-12 08:00", due: "2026-11-12 10:00" });
  });

  it("S8 Fri 13-Nov 16:00: due Fri 18:00 exactly", () => {
    expect(plan(nov(13, 16)).due).toBe("2026-11-13 18:00");
  });

  it("S9 Thu 24-Dec 17:00 with Fri 25 a holiday: due Sat 26-Dec 09:00", () => {
    expect(plan(pa(2026, 12, 24, 17)).due).toBe("2026-12-26 09:00");
  });

  it("S10 paused Thu 10:30 → resumed Fri 09:00 adds 510 business minutes", () => {
    const paused = businessMinutesBetween(nov(12, 10, 30), nov(13, 9), cal);
    expect(paused).toBe(510);
    expect(plan(nov(12, 10), paused).due).toBe("2026-11-13 10:30");
  });

  it("S12 beyond the holiday list every weekday counts (1-Jan-2028 is not seeded)", () => {
    expect(plan(pa(2027, 12, 31, 17, 30)).due).toBe("2028-01-01 09:30");
  });

  it("S13 a calendar without open days throws instead of looping", () => {
    expect(() => addBusinessMinutes(nov(12, 10), 60, closed)).toThrow(/no business hours/);
    expect(() => nextBusinessInstant(nov(12, 10), closed)).toThrow(/no business hours/);
    expect(() => nextOnsiteDay(nov(12, 10), closed)).toThrow(/no on-site/);
    expect(MAX_SCAN_DAYS).toBe(400);
  });

  it("a long count goes past MAX_SCAN_DAYS: only a run of closed days or an absurd count throws", () => {
    const mondays: SlaCalendar = { cfg: { ...DEFAULT_CALENDAR, days: { mon: { open: "08:00", close: "18:00", visits: true } } }, holidays: new Set() };
    const end = addBusinessMinutes(nov(12, 10), 100 * 600, mondays); // 100 Mondays: about 693 days
    expect(end.getTime()).toBe(addDays(nov(16, 18), 99 * 7).getTime());
    expect(businessMinutesBetween(nov(12, 10), end, mondays)).toBe(100 * 600);
    const pausedForAYear = addBusinessMinutes(nov(12, 10), 200_000, cal);
    expect(pausedForAYear.getTime() - nov(12, 10).getTime()).toBeGreaterThan(MAX_SCAN_DAYS * 86_400_000);
    expect(businessMinutesBetween(nov(12, 10), pausedForAYear, cal)).toBe(200_000);
    expect(() => addBusinessMinutes(nov(12, 10), 60, closed)).toThrow(`no business hours within ${MAX_SCAN_DAYS} days`);
    expect(() => addBusinessMinutes(nov(12, 10), Number.POSITIVE_INFINITY, cal)).toThrow(`no business hours within ${MAX_PLAN_DAYS} days`);
    expect(MAX_PLAN_DAYS).toBe(4000);
  });
});

describe("business minutes", () => {
  it("S11 counts only opening hours, half-open, floored", () => {
    expect(businessMinutesBetween(nov(13, 17), nov(16, 9), cal)).toBe(360);
    expect(businessMinutesBetween(nov(13, 10), nov(13, 10), cal)).toBe(0);
    expect(businessMinutesBetween(nov(13, 11), nov(13, 10), cal)).toBe(0);
    expect(businessMinutesBetween(nov(15, 10), nov(15, 15), cal)).toBe(0);
    expect(businessMinutesBetween(nov(9, 8), nov(16, 8), cal)).toBe(600 + 600 + 600 + 600 + 240);
    expect(businessMinutesBetween(nov(12, 10), new Date(nov(12, 10).getTime() + 90_500), cal)).toBe(1);
  });

  it("addBusinessMinutes: zero is the next business instant, negative counts as zero", () => {
    expect(fmt(addBusinessMinutes(nov(12, 18), 0, cal))).toBe("2026-11-13 08:00");
    expect(fmt(addBusinessMinutes(nov(12, 10), -5, cal))).toBe("2026-11-12 10:00");
    expect(fmt(addBusinessMinutes(nov(12, 10), 600, cal))).toBe("2026-11-13 10:00");
  });

  it("nextBusinessInstant keeps an open instant and jumps closed ones", () => {
    expect(nextBusinessInstant(nov(12, 10, 15), cal).getTime()).toBe(nov(12, 10, 15).getTime());
    expect(fmt(nextBusinessInstant(nov(12, 18), cal))).toBe("2026-11-13 08:00");
    expect(fmt(nextBusinessInstant(nov(12, 7), cal))).toBe("2026-11-12 08:00");
    expect(fmt(nextBusinessInstant(nov(14, 12, 30), cal))).toBe("2026-11-16 08:00");
  });

  it("openingOn: Saturday 08–12, closed Sunday and holidays, degenerate hours", () => {
    expect(openingOn("2026-11-14", cal)).toEqual({ open: nov(14, 8), close: nov(14, 12) });
    expect(openingOn("2026-11-15", cal)).toBeNull();
    expect(openingOn("2026-11-10", cal)).toBeNull();
    const flat: SlaCalendar = { cfg: { ...DEFAULT_CALENDAR, days: { thu: { open: "10:00", close: "10:00", visits: true } } }, holidays: new Set() };
    expect(openingOn("2026-11-12", flat)).toBeNull();
    expect(() => openingOn("12/11/2026", cal)).toThrow(/invalid day/);
  });

  it("S24 isOpenAt", () => {
    expect(isOpenAt(nov(12, 10), cal)).toBe(true);
    expect(isOpenAt(nov(12, 19), cal)).toBe(false);
    expect(isOpenAt(nov(14, 11), cal)).toBe(true);
    expect(isOpenAt(nov(14, 13), cal)).toBe(false);
    expect(isOpenAt(nov(10, 10), cal)).toBe(false);
    expect(isOpenAt(nov(12, 8), cal)).toBe(true);
    expect(isOpenAt(nov(12, 18), cal)).toBe(false);
  });
});

describe("on-site due (N10, REQ-7)", () => {
  it.each([
    [nov(12, 16), "2026-11-13"],
    [nov(13, 10), "2026-11-16"],
    [nov(9, 10), "2026-11-11"],
    [nov(14, 10), "2026-11-16"],
    [nov(27, 10), "2026-11-30"],
    [pa(2026, 12, 7, 10), "2026-12-09"],
    [pa(2026, 12, 24, 10), "2026-12-28"],
    [nov(12, 23, 30), "2026-11-13"],
  ] as [Date, string][])("S21 nextOnsiteDay(%s) = %s, due at 18:00", (requested, day) => {
    expect(nextOnsiteDay(requested, cal)).toBe(day);
    expect(fmt(onsiteDueAt(requested, cal))).toBe(`${day} 18:00`);
  });

  it("S21 Thu 12 23:30 Panamá is Fri 04:30 UTC: the Panamá day decides", () => {
    expect(nov(12, 23, 30).toISOString()).toBe("2026-11-13T04:30:00.000Z");
  });

  it("S22 earliestOnsiteStart: soporte the next on-site morning, preventiva the one after", () => {
    expect(fmt(earliestOnsiteStart("soporte", nov(12, 16), cal))).toBe("2026-11-13 08:00");
    expect(fmt(earliestOnsiteStart("preventiva", nov(12, 10), cal))).toBe("2026-11-16 08:00");
  });
});

describe("slaDecision (exactly once, N7/N8/N10)", () => {
  it("S14 at e60 + 1 min, nothing fired: escalate [60], next check at e90", () => {
    const d = slaDecision(view(), nov(12, 11, 1), cal);
    expect(d.escalate).toEqual([60]);
    expect(d.breachRespuesta).toBe(false);
    expect(fmt(d.nextCheckAt)).toBe("2026-11-12 11:30");
    expect(fmt(d.responseDueAt)).toBe("2026-11-12 12:00");
    expect(d.elapsedBusinessMin).toBe(61);
  });

  it("S15 the same view with 60 already escalated fires nothing", () => {
    const d = slaDecision(view({ escalated: new Set([60]) }), nov(12, 11, 1), cal);
    expect(d.escalate).toEqual([]);
    expect(fmt(d.nextCheckAt)).toBe("2026-11-12 11:30");
  });

  it("S16 at due + 1 min, nothing fired: both levels and the breach", () => {
    const d = slaDecision(view(), nov(12, 12, 1), cal);
    expect(d.escalate).toEqual([60, 90]);
    expect(d.breachRespuesta).toBe(true);
    expect(d.nextCheckAt).toBeNull();
  });

  it("a recorded breach is not repeated", () => {
    const d = slaDecision(view({ escalated: new Set([60, 90]), breachedRespuesta: true }), nov(12, 13), cal);
    expect(d).toMatchObject({ escalate: [], breachRespuesta: false, nextCheckAt: null });
  });

  it("S17 a first response before the due stops the clock", () => {
    const d = slaDecision(view({ firstResponseAt: nov(12, 11) }), nov(12, 12, 30), cal);
    expect(d).toMatchObject({ escalate: [], breachRespuesta: false, breachSitio: false, nextCheckAt: null });
    expect(d.elapsedBusinessMin).toBe(60);
  });

  it("S18 paused: no escalation, no breach, no response instant", () => {
    const d = slaDecision(view({ pausedSince: nov(12, 10, 30) }), nov(12, 13), cal);
    expect(d).toMatchObject({ escalate: [], breachRespuesta: false, nextCheckAt: null });
    expect(d.elapsedBusinessMin).toBe(30);
  });

  it("paused minutes move every instant", () => {
    const d = slaDecision(view({ pausedMinutes: 30 }), nov(12, 11), cal);
    expect(d.elapsedBusinessMin).toBe(30);
    expect(fmt(d.responseDueAt)).toBe("2026-11-12 12:30");
    expect(fmt(d.nextCheckAt)).toBe("2026-11-12 11:30");
  });

  it("S19 no check-in by the on-site due Fri 18:00: breach at 18:01, none when deferred by the customer", () => {
    const v = view({ openedAt: nov(12, 16), firstResponseAt: nov(12, 16, 30), onsiteDueAt: nov(13, 18) });
    expect(slaDecision(v, nov(13, 18, 1), cal).breachSitio).toBe(true);
    expect(slaDecision({ ...v, onsiteDeferred: true }, nov(13, 18, 1), cal).breachSitio).toBe(false);
    const before = slaDecision(v, nov(13, 17), cal);
    expect(before.breachSitio).toBe(false);
    expect(fmt(before.nextCheckAt)).toBe("2026-11-13 18:01");
    expect(slaDecision({ ...v, breachedSitio: true }, nov(16, 9), cal)).toMatchObject({ breachSitio: false, nextCheckAt: null });
  });

  it("S20 check-in Fri 17:59 meets the due Fri 18:00; Mon 08:10 misses it", () => {
    const v = view({ openedAt: nov(12, 16), firstResponseAt: nov(12, 16, 30), onsiteDueAt: nov(13, 18) });
    expect(slaDecision({ ...v, onsiteStoppedAt: nov(13, 17, 59) }, nov(16, 9), cal).breachSitio).toBe(false);
    expect(slaDecision({ ...v, onsiteStoppedAt: nov(16, 8, 10) }, nov(16, 9), cal).breachSitio).toBe(true);
  });

  it("a resolution without check-in stops the on-site clock too", () => {
    const v = view({ openedAt: nov(12, 16), onsiteDueAt: nov(13, 18) });
    expect(slaDecision({ ...v, resolvedAt: nov(13, 12) }, nov(16, 9), cal).breachSitio).toBe(false);
    expect(slaDecision({ ...v, resolvedAt: nov(16, 8) }, nov(16, 9), cal).breachSitio).toBe(true);
  });

  it("exempt tickets get only the on-site part", () => {
    const d = slaDecision(view({ exempt: true, onsiteDueAt: nov(13, 18) }), nov(13, 18, 1), cal);
    expect(d).toMatchObject({ escalate: [], breachRespuesta: false, breachSitio: true, responseDueAt: null, nextCheckAt: null });
    expect(slaDecision(view({ exempt: true }), nov(12, 13), cal).nextCheckAt).toBeNull();
  });

  it("nextCheckAt is the earliest pending instant (+1 min after the on-site due)", () => {
    const d = slaDecision(view({ onsiteDueAt: nov(12, 10, 30) }), nov(12, 10, 15), cal);
    expect(fmt(d.nextCheckAt)).toBe("2026-11-12 10:31");
  });
});

describe("slaDisplay (§4.1)", () => {
  it("S23 exento / pausado / cumplido / incumplido / en_riesgo / en_riesgo / en_curso", () => {
    expect(slaDisplay(view({ exempt: true }), nov(12, 13), cal)).toMatchObject({ state: "exento", remainingBusinessMin: null });
    expect(slaDisplay(view({ pausedSince: nov(12, 10, 30) }), nov(12, 13), cal)).toEqual({ state: "pausado", remainingBusinessMin: null, elapsedBusinessMin: 30 });
    expect(slaDisplay(view({ firstResponseAt: nov(12, 11) }), nov(12, 15), cal)).toMatchObject({ state: "cumplido", remainingBusinessMin: null });
    expect(slaDisplay(view({ breachedRespuesta: true, escalated: new Set([60, 90]) }), nov(12, 12, 5), cal).state).toBe("incumplido");
    const noLevels = view({ policy: { ...STANDARD_POLICY, escalateAt: [] } });
    expect(slaDisplay(noLevels, nov(12, 11, 30), cal)).toMatchObject({ state: "en_riesgo", remainingBusinessMin: AT_RISK_MIN });
    expect(slaDisplay(noLevels, nov(12, 11, 29), cal)).toMatchObject({ state: "en_curso", remainingBusinessMin: 31 });
    expect(slaDisplay(view({ escalated: new Set([60]) }), nov(12, 11, 5), cal)).toMatchObject({ state: "en_riesgo", remainingBusinessMin: 55 });
    expect(slaDisplay(view(), nov(12, 10, 30), cal)).toEqual({ state: "en_curso", remainingBusinessMin: 90, elapsedBusinessMin: 30 });
  });

  it("shows a breach before it is recorded and a late response", () => {
    expect(slaDisplay(view(), nov(12, 12, 5), cal)).toMatchObject({ state: "incumplido", remainingBusinessMin: 0 });
    expect(slaDisplay(view({ firstResponseAt: nov(12, 12, 30) }), nov(12, 13), cal).state).toBe("incumplido");
    expect(slaDisplay(view({ firstResponseAt: nov(12, 10, 30), breachedSitio: true }), nov(13, 9), cal).state).toBe("incumplido");
    expect(slaDisplay(view({ pausedSince: nov(12, 10, 30), breachedRespuesta: true }), nov(12, 13), cal).state).toBe("incumplido");
  });

  it("a due escalation not yet recorded is already en_riesgo", () => {
    expect(slaDisplay(view(), nov(12, 11, 1), cal)).toMatchObject({ state: "en_riesgo", remainingBusinessMin: 59 });
  });
});

describe("policies, state and ids", () => {
  it("escalation levels stay inside the response time, sorted, unique", () => {
    expect(escalationLevels({ ...STANDARD_POLICY, escalateAt: [90, 60, 60, 120, 0] })).toEqual([60, 90]);
    expect(escalationLevels(STANDARD_POLICY)).toEqual([60, 90]);
  });

  it("policyFromRow and policyFor", () => {
    const row = { code: "estandar", responseMinutes: 120, onsiteNextBusinessDay: true, escalateAtMinutes1: 60, escalateAtMinutes2: 90 };
    expect(policyFromRow(row)).toEqual(STANDARD_POLICY);
    expect(policyFor(STANDARD_POLICY, { responseMin: 240, onsiteNextBusinessDay: false })).toEqual({
      code: "estandar",
      responseMin: 240,
      escalateAt: [60, 90],
      onsiteNextBusinessDay: false,
    });
    expect(policyFor(STANDARD_POLICY, null)).toBe(STANDARD_POLICY);
    expect(policyFor(STANDARD_POLICY, undefined)).toBe(STANDARD_POLICY);
  });

  it("initial state and escalated levels", () => {
    const a = initialSlaState();
    expect(a).toEqual({ plan: 0, escalated: {}, breached: {} });
    expect(initialSlaState()).not.toBe(a);
    expect([...escalatedLevels({ escalated: { "60": "x", "90": "y", foo: "z", "-1": "w" } })]).toEqual([60, 90]);
  });

  it("S25 slaJobId and escalatedTo", () => {
    expect(slaJobId("abc", 60, 0)).toBe("sla-abc-60-p0");
    expect(slaJobId("abc", "sitio", 2)).toBe("sla-abc-sitio-p2");
    expect(slaJobId("abc", 60, 0)).not.toContain(":");
    expect(escalatedTo(0)).toBe("coordinador");
    expect(escalatedTo(1)).toBe("admin");
    expect(escalatedTo(2)).toBe("admin");
  });
});
