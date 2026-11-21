import { describe, expect, it } from "vitest";

import {
  CLAIM_STAGES,
  type ClaimClockView,
  businessDaysAfter,
  businessDaysLeft,
  claimChannelOf,
  claimDeadline,
  claimDisplay,
  claimNumber,
  claimStageAt,
  dueClaimStages,
  isBusinessDay,
  nextClaimCheckAt,
} from "./claims.js";

const NONE = new Set<string>();
const HOLIDAYS = new Set(["2026-11-28", "2026-12-08", "2026-12-25"]);
/** Friday 2026-11-20, 10:00 Panamá. */
const FRI = new Date("2026-11-20T15:00:00Z");
const open = (receivedAt: Date, sent: ClaimClockView["sent"] = {}): ClaimClockView => ({ receivedAt, status: "abierto", sent });

describe("business days (Monday–Friday, no holiday of the table)", () => {
  it("weekends and holidays are not business days", () => {
    expect(isBusinessDay("2026-11-20", NONE)).toBe(true); // Friday
    expect(isBusinessDay("2026-11-21", NONE)).toBe(false); // Saturday
    expect(isBusinessDay("2026-11-22", NONE)).toBe(false); // Sunday
    expect(isBusinessDay("2026-12-08", HOLIDAYS)).toBe(false); // Tuesday, Día de la Madre
    expect(isBusinessDay("2026-12-08", NONE)).toBe(true);
  });

  it("the receipt day does not count; the weekend is skipped", () => {
    expect(businessDaysAfter(FRI, 3, NONE)).toEqual(["2026-11-23", "2026-11-24", "2026-11-25"]);
  });
});

describe("claimDeadline: 10 business days", () => {
  it("received Friday 2026-11-20 → last day Friday 2026-12-04, due at 00:00 of Saturday 2026-12-05", () => {
    const dl = claimDeadline(FRI, HOLIDAYS);
    expect(dl.days).toEqual(["2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27", "2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"]);
    expect(dl.lastDay).toBe("2026-12-04");
    expect(dl.dueAt.toISOString()).toBe("2026-12-05T05:00:00.000Z");
  });

  it("a holiday inside the clock moves the deadline one business day (2026-12-08)", () => {
    const thu = new Date("2026-12-03T20:00:00Z");
    expect(claimDeadline(thu, HOLIDAYS).lastDay).toBe("2026-12-18");
    expect(claimDeadline(thu, NONE).lastDay).toBe("2026-12-17");
  });

  it("received on a Saturday: the clock starts Monday", () => {
    const sat = new Date("2026-11-21T16:00:00Z");
    expect(claimDeadline(sat, NONE).days[0]).toBe("2026-11-23");
    expect(claimDeadline(sat, NONE).lastDay).toBe("2026-12-04");
  });

  it("received late at night (Panamá) counts that Panamá day as the receipt day", () => {
    // 23:30 Panamá Friday = 04:30Z Saturday
    expect(claimDeadline(new Date("2026-11-21T04:30:00Z"), NONE).days[0]).toBe("2026-11-23");
  });
});

describe("stages and the traffic light", () => {
  it("por_vencer at 08:00 of the 3rd-last business day, ultimo_dia at 08:00 of the last, vencido at dueAt", () => {
    expect(claimStageAt(FRI, "por_vencer", NONE).toISOString()).toBe("2026-12-02T13:00:00.000Z");
    expect(claimStageAt(FRI, "ultimo_dia", NONE).toISOString()).toBe("2026-12-04T13:00:00.000Z");
    expect(claimStageAt(FRI, "vencido", NONE).toISOString()).toBe("2026-12-05T05:00:00.000Z");
  });

  it("businessDaysLeft counts today and drops to 0 when overdue", () => {
    expect(businessDaysLeft(FRI, new Date("2026-11-20T16:00:00Z"), NONE)).toBe(10);
    expect(businessDaysLeft(FRI, new Date("2026-12-02T15:00:00Z"), NONE)).toBe(3);
    expect(businessDaysLeft(FRI, new Date("2026-12-04T22:00:00Z"), NONE)).toBe(1);
    expect(businessDaysLeft(FRI, new Date("2026-12-05T05:00:00Z"), NONE)).toBe(0);
  });

  it("claimDisplay: en_plazo → por_vencer → vencido; an answered claim shows its status and whether it was on time", () => {
    expect(claimDisplay({ receivedAt: FRI, status: "abierto" }, new Date("2026-11-25T15:00:00Z"), NONE)).toMatchObject({ state: "en_plazo", businessDaysLeft: 8 });
    expect(claimDisplay({ receivedAt: FRI, status: "abierto" }, new Date("2026-12-02T15:00:00Z"), NONE).state).toBe("por_vencer");
    expect(claimDisplay({ receivedAt: FRI, status: "abierto" }, new Date("2026-12-07T15:00:00Z"), NONE)).toMatchObject({ state: "vencido", businessDaysLeft: 0 });
    expect(claimDisplay({ receivedAt: FRI, status: "respondido", respondedAt: new Date("2026-12-03T15:00:00Z") }, new Date("2026-12-10T15:00:00Z"), NONE)).toMatchObject({ state: "respondido", answeredOnTime: true });
    expect(claimDisplay({ receivedAt: FRI, status: "escalado_asep", respondedAt: new Date("2026-12-06T15:00:00Z") }, new Date(), NONE)).toMatchObject({ state: "escalado_asep", answeredOnTime: false });
  });
});

describe("the watch: each stage exactly once", () => {
  it("−3 business days → por_vencer; last day → ultimo_dia; past due → vencido", () => {
    expect(dueClaimStages(open(FRI), new Date("2026-12-02T12:59:00Z"), NONE)).toEqual({ emit: null, skip: [] });
    expect(dueClaimStages(open(FRI), new Date("2026-12-02T13:00:00Z"), NONE)).toEqual({ emit: "por_vencer", skip: [] });
    const afterWarn = open(FRI, { por_vencer: "2026-12-02T13:00:00.000Z" });
    expect(dueClaimStages(afterWarn, new Date("2026-12-03T13:00:00Z"), NONE)).toEqual({ emit: null, skip: [] }); // idempotent
    expect(dueClaimStages(afterWarn, new Date("2026-12-04T13:00:00Z"), NONE)).toEqual({ emit: "ultimo_dia", skip: [] });
    const afterLast = open(FRI, { por_vencer: "x", ultimo_dia: "y" });
    expect(dueClaimStages(afterLast, new Date("2026-12-05T05:00:00Z"), NONE)).toEqual({ emit: "vencido", skip: [] });
    expect(dueClaimStages(open(FRI, { por_vencer: "x", ultimo_dia: "y", vencido: "z" }), new Date("2027-01-10T15:00:00Z"), NONE)).toEqual({ emit: null, skip: [] });
  });

  it("a late watch sends only the most urgent notice and skips the earlier ones", () => {
    expect(dueClaimStages(open(FRI), new Date("2026-12-07T15:00:00Z"), NONE)).toEqual({ emit: "vencido", skip: ["por_vencer", "ultimo_dia"] });
  });

  it("an answered, closed or escalated claim sends nothing and has no next check", () => {
    for (const status of ["respondido", "cerrado", "escalado_asep"] as const) {
      expect(dueClaimStages({ receivedAt: FRI, status, sent: {} }, new Date("2026-12-07T15:00:00Z"), NONE)).toEqual({ emit: null, skip: [] });
      expect(nextClaimCheckAt({ receivedAt: FRI, status, sent: {} }, NONE)).toBeNull();
    }
  });

  it("nextClaimCheckAt is the earliest unsent stage", () => {
    expect(nextClaimCheckAt(open(FRI), NONE)?.toISOString()).toBe("2026-12-02T13:00:00.000Z");
    expect(nextClaimCheckAt(open(FRI, { por_vencer: "x" }), NONE)?.toISOString()).toBe("2026-12-04T13:00:00.000Z");
    expect(nextClaimCheckAt(open(FRI, { por_vencer: "x", ultimo_dia: "y", vencido: "z" }), NONE)).toBeNull();
    expect(CLAIM_STAGES).toEqual(["por_vencer", "ultimo_dia", "vencido"]);
  });
});

describe("numbers and channels", () => {
  it("RC-YYYY-NNNN; only customer channels can carry a claim", () => {
    expect(claimNumber(2026, 7)).toBe("RC-2026-0007");
    expect(claimNumber(2026, 12345)).toBe("RC-2026-12345");
    expect(claimChannelOf("whatsapp")).toBe("whatsapp");
    expect(claimChannelOf("email")).toBe("email");
    expect(claimChannelOf("monitor")).toBeNull();
    expect(claimChannelOf("rmm")).toBeNull();
  });
});
