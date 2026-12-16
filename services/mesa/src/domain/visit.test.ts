import { describe, expect, it } from "vitest";

import { fromPanama } from "./time.js";
import {
  CLIENT_COMMAND_OPS,
  EXTRA_QUOTE_STATUSES,
  VISIT_KINDS,
  VISIT_STATUSES,
  type VisitOp,
  type VisitStatus,
  appendVisitNote,
  checkinFlags,
  checkinWatchJobId,
  correctDeviceTime,
  countsTowardQuota,
  formatVisitNote,
  visitTransition,
} from "./visit.js";

const MIN = 60_000;
const HOUR = 60 * MIN;
const plus = (d: Date, ms: number): Date => new Date(d.getTime() + ms);

/** §6.5 table: target status or error code. */
const MATRIX: Record<VisitOp, Record<VisitStatus, string>> = {
  checkin: { confirmada: "en_sitio", en_camino: "en_sitio", en_sitio: "already_done", hecha: "already_done", no_show: "visit_closed", cancelada: "visit_closed" },
  checkout: { confirmada: "checkin_required", en_camino: "checkin_required", en_sitio: "hecha", hecha: "already_done", no_show: "visit_closed", cancelada: "visit_closed" },
  no_show: { confirmada: "no_show", en_camino: "no_show", en_sitio: "visit_closed", hecha: "visit_closed", no_show: "already_done", cancelada: "visit_closed" },
  depart: { confirmada: "en_camino", en_camino: "already_done", en_sitio: "already_done", hecha: "already_done", no_show: "visit_closed", cancelada: "visit_closed" },
  cancel: { confirmada: "cancelada", en_camino: "cancelada", en_sitio: "visit_closed", hecha: "visit_closed", no_show: "visit_closed", cancelada: "already_done" },
};

describe("extra-visit quote statuses (A1 §5.4)", () => {
  it("are the five statuses of the quote tracking, pendiente first", () => {
    expect([...EXTRA_QUOTE_STATUSES]).toEqual(["pendiente", "enviada", "aceptada", "rechazada", "anulada"]);
  });
});

describe("visitTransition (§6.5)", () => {
  it("covers every op × status", () => {
    for (const op of Object.keys(MATRIX) as VisitOp[]) {
      for (const status of VISIT_STATUSES) {
        const r = visitTransition(status, op);
        expect(r.ok ? r.to : r.code, `${op} on ${status}`).toBe(MATRIX[op][status]);
      }
    }
  });

  it("vocabularies", () => {
    expect(VISIT_KINDS).toEqual(["preventa", "soporte", "preventiva", "instalacion"]);
    expect(CLIENT_COMMAND_OPS).toContain("equipment_update");
    expect(CLIENT_COMMAND_OPS).toHaveLength(11);
  });
});

describe("correctDeviceTime (N4)", () => {
  const received = new Date("2026-11-13T15:00:00.000Z");
  const created = new Date("2026-11-12T15:00:00.000Z");
  const at = new Date("2026-11-13T14:30:00.000Z");

  it("applies the send offset and clamps to [visit creation, receive time]", () => {
    expect(correctDeviceTime({ at, sentAt: received, receivedAt: received, notBefore: created })).toEqual(at);
    expect(correctDeviceTime({ at, sentAt: plus(received, -10 * MIN), receivedAt: received, notBefore: created })).toEqual(plus(at, 10 * MIN));
    expect(correctDeviceTime({ at, sentAt: plus(received, HOUR), receivedAt: received, notBefore: created })).toEqual(plus(at, -HOUR));
    expect(correctDeviceTime({ at: plus(received, 5 * MIN), sentAt: received, receivedAt: received, notBefore: created })).toEqual(received);
    expect(correctDeviceTime({ at: plus(created, -HOUR), receivedAt: received, notBefore: created })).toEqual(created);
    expect(correctDeviceTime({ at, receivedAt: received, notBefore: created })).toEqual(at);
  });
});

describe("check-in flags and quota", () => {
  const start = fromPanama(2026, 11, 13, 8, 0);

  it("late after the grace, early more than 12 h before", () => {
    expect(checkinFlags(plus(start, 10 * MIN), start, 15)).toEqual({ late: false, early: false });
    expect(checkinFlags(plus(start, 15 * MIN), start, 15)).toEqual({ late: false, early: false });
    expect(checkinFlags(plus(start, 20 * MIN), start, 15)).toEqual({ late: true, early: false });
    expect(checkinFlags(plus(start, -13 * HOUR), start, 15)).toEqual({ late: false, early: true });
    expect(checkinFlags(plus(start, -11 * HOUR), start, 15)).toEqual({ late: false, early: false });
  });

  it("only support and preventive visits count toward the included visits", () => {
    expect(countsTowardQuota("soporte")).toBe(true);
    expect(countsTowardQuota("preventiva")).toBe(true);
    expect(countsTowardQuota("preventa")).toBe(false);
  });
});

describe("watch ids and notes", () => {
  it("job id without colon", () => {
    expect(checkinWatchJobId("v1")).toBe("checkin-watch-v1");
  });

  it("formats a ticketless note in Panamá time and appends it", () => {
    const line = formatVisitNote(fromPanama(2026, 11, 3, 9, 5), "  cambio de disco ");
    expect(line).toBe("[03/11 09:05] cambio de disco");
    expect(appendVisitNote(null, line)).toBe(line);
    expect(appendVisitNote("[02/11 10:00] otra", line)).toBe(`[02/11 10:00] otra\n${line}`);
  });
});
