import { describe, expect, it } from "vitest";

import { accessMetrics, alertMetrics, backupMetrics, deviceMetrics, invoiceMetrics, m365Metrics, ticketMetrics, visitMetrics } from "./metrics.js";
import { periodBounds } from "./time.js";
import type { AccessRow, AlertRow, BackupDayRow, ContractRow, EquipmentRow, InvoiceRow, LinkIncidentRow, M365ChangeRow, TicketRow, VisitRow } from "./types.js";

const at = (s: string) => new Date(s);
const NOV = periodBounds("2026-11");

let n = 0;
function ticket(over: Partial<TicketRow> = {}): TicketRow {
  n += 1;
  return {
    ticketId: `t${n}`,
    number: `TK-2026-${String(n).padStart(4, "0")}`,
    kind: "soporte",
    subject: `Ticket ${n}`,
    status: "resuelto",
    openedAt: at("2026-11-05T15:00:00Z"),
    resolvedAt: at("2026-11-06T15:00:00Z"),
    closedAt: null,
    slaExempt: false,
    responseBusinessMin: 30,
    breachedRespuestaAt: null,
    breachedSitioAt: null,
    ...over,
  };
}

function visit(over: Partial<VisitRow> = {}): VisitRow {
  n += 1;
  return { visitId: `v${n}`, kind: "soporte", checkinAt: at("2026-11-10T14:00:00Z"), checkoutAt: at("2026-11-10T16:00:00Z"), onsiteDueAt: null, onsiteOk: null, billableExtra: false, ...over };
}

function contract(over: Partial<ContractRow> = {}): ContractRow {
  n += 1;
  return {
    contractId: `c${n}`,
    kind: "soporte",
    visitsIncluded: 2,
    startAt: at("2026-01-01T05:00:00Z"),
    endAt: at("2027-01-01T05:00:00Z"),
    effectiveEndAt: null,
    status: "activo",
    ...over,
  };
}

function invoice(over: Partial<InvoiceRow> = {}): InvoiceRow {
  n += 1;
  return { invoiceId: `i${n}`, number: `FAC-2026-${String(n).padStart(6, "0")}`, issuedAt: at("2026-11-01T12:00:00Z"), dueDate: "2026-11-15", total: "100.00", balance: "0.00", status: "pagada", ...over };
}

describe("ticketMetrics", () => {
  it("T-M1 4 resolved, 1 breach, 1 exempt → 3 eligible, 2 met, 66.7", () => {
    const rows = [ticket(), ticket(), ticket({ breachedRespuestaAt: at("2026-11-05T17:00:00Z") }), ticket({ slaExempt: true })];
    const m = ticketMetrics(rows, NOV);
    expect(m.resolved).toBe(4);
    expect(m.slaEligible).toBe(3);
    expect(m.slaMet).toBe(2);
    expect(m.slaMetPercent).toBe(66.7);
  });
  it("T-M2 no eligible ticket → percent and average null", () => {
    const m = ticketMetrics([ticket({ responseBusinessMin: null }), ticket({ kind: "incidente_seguridad" }), ticket({ resolvedAt: null, status: "nuevo" })], NOV);
    expect(m.slaEligible).toBe(0);
    expect(m.slaMetPercent).toBeNull();
    expect(m.avgFirstResponseMin).toBeNull();
  });
  it("T-M3 opened Oct 31 23:59 PA, resolved Nov 1 00:01 PA", () => {
    const m = ticketMetrics([ticket({ openedAt: at("2026-11-01T04:59:00Z"), resolvedAt: at("2026-11-01T05:01:00Z") })], NOV);
    expect(m.opened).toBe(0);
    expect(m.resolved).toBe(1);
    expect(m.list).toEqual([]);
  });
  it("T-M4 opened Nov 3, closed Dec 2 → open at the end of November", () => {
    const m = ticketMetrics([ticket({ openedAt: at("2026-11-03T15:00:00Z"), resolvedAt: null, closedAt: at("2026-12-02T15:00:00Z"), status: "cerrado" })], NOV);
    expect(m.openAtEnd).toBe(1);
    const resolvedInDec = ticketMetrics([ticket({ openedAt: at("2026-11-03T15:00:00Z"), resolvedAt: at("2026-11-29T15:00:00Z"), closedAt: at("2026-12-02T15:00:00Z") })], NOV);
    expect(resolvedInDec.openAtEnd).toBe(0);
    const openedInDec = ticketMetrics([ticket({ openedAt: at("2026-12-01T05:00:00Z"), resolvedAt: null })], NOV);
    expect(openedInDec.openAtEnd).toBe(0);
  });
  it("T-M5 response minutes 30, 45, 46 → average 40", () => {
    const m = ticketMetrics([ticket({ responseBusinessMin: 30 }), ticket({ responseBusinessMin: 45 }), ticket({ responseBusinessMin: 46 })], NOV);
    expect(m.avgFirstResponseMin).toBe(40);
  });
  it("T-M6 breach respuesta Nov 2 and sitio Nov 3 on one ticket → 2", () => {
    const m = ticketMetrics(
      [ticket({ breachedRespuestaAt: at("2026-11-02T15:00:00Z"), breachedSitioAt: at("2026-11-03T15:00:00Z") }), ticket({ breachedSitioAt: at("2026-10-30T15:00:00Z") })],
      NOV,
    );
    expect(m.breaches).toBe(2);
  });
  it("list = 10 newest opened in the period, newest first, Panamá day", () => {
    const rows = Array.from({ length: 12 }, (_, i) => ticket({ openedAt: at(`2026-11-${String(i + 1).padStart(2, "0")}T15:00:00Z`), status: "nuevo", resolvedAt: null }));
    const m = ticketMetrics(rows, NOV);
    expect(m.opened).toBe(12);
    expect(m.openAtEnd).toBe(12);
    expect(m.list).toHaveLength(10);
    expect(m.list[0]).toEqual({ number: rows[11]?.number, subject: rows[11]?.subject, status: "nuevo", openedAt: "2026-11-12" });
    expect(m.list[9]?.openedAt).toBe("2026-11-03");
  });
});

describe("visitMetrics", () => {
  it("T-M7 soporte, preventiva, preventa, extra soporte → done 3, extra 1", () => {
    const m = visitMetrics([visit(), visit({ kind: "preventiva" }), visit({ kind: "preventa" }), visit({ billableExtra: true })], [contract()], NOV);
    expect(m).toMatchObject({ done: 3, soporte: 2, preventiva: 1, extra: 1, included: 2 });
  });
  it("only checkout in the period counts; included only from support contracts in force", () => {
    const m = visitMetrics(
      [visit({ checkoutAt: null }), visit({ checkoutAt: at("2026-12-01T05:00:00Z") })],
      [contract({ visitsIncluded: 3 }), contract({ kind: "internet", visitsIncluded: 9 }), contract({ visitsIncluded: 5, endAt: at("2026-10-01T05:00:00Z") })],
      NOV,
    );
    expect(m.done).toBe(0);
    expect(m.included).toBe(3);
  });
  it("T-M15 three support check-ins with deadline (true, true, false) + one without → 3, 2, 66.7", () => {
    const due = at("2026-11-10T15:00:00Z");
    const m = visitMetrics(
      [visit({ onsiteDueAt: due, onsiteOk: true }), visit({ onsiteDueAt: due, onsiteOk: true }), visit({ onsiteDueAt: due, onsiteOk: false }), visit()],
      [],
      NOV,
    );
    expect(m.onsiteEligible).toBe(3);
    expect(m.onsiteOnTime).toBe(2);
    expect(m.onsiteOnTimePercent).toBe(66.7);
  });
  it("no on-site deadline → percent null", () => {
    expect(visitMetrics([visit()], [], NOV).onsiteOnTimePercent).toBeNull();
  });
});

describe("alertMetrics", () => {
  const alert = (over: Partial<AlertRow> = {}): AlertRow => ({ alertId: "a", hostname: "PC-01", kind: "cpu", at: at("2026-11-04T15:00:00Z"), resolvedAt: null, resolvedBy: null, simulated: true, ...over });
  it("counts critical alerts of the period (simulated included) and the auto-resolved ones", () => {
    const m = alertMetrics([alert({ resolvedBy: "rmm" }), alert({ resolvedBy: "tecnico" }), alert({ at: at("2026-10-31T15:00:00Z") })], [], NOV);
    expect(m).toEqual({ critical: 2, autoResolved: 1, linkOutages: 0, downtimeMin: 0 });
  });
  it("T-M10 incident down Nov 30 23:00 PA, still open → 60 min", () => {
    const m = alertMetrics([], [{ incidentId: "l1", siteName: "Sede", downAt: at("2026-12-01T04:00:00Z"), upAt: null }], NOV);
    expect(m.linkOutages).toBe(1);
    expect(m.downtimeMin).toBe(60);
  });
  it("T-M16 reopened incident (up_at cleared) counts once and runs until the end", () => {
    const reopened: LinkIncidentRow = { incidentId: "l2", siteName: "Sede", downAt: at("2026-11-30T05:00:00Z"), upAt: null };
    const m = alertMetrics([], [reopened], NOV);
    expect(m.linkOutages).toBe(1);
    expect(m.downtimeMin).toBe(24 * 60);
  });
  it("clips incidents to the period and ignores ones outside", () => {
    const m = alertMetrics(
      [],
      [
        { incidentId: "x1", siteName: "A", downAt: at("2026-11-01T04:00:00Z"), upAt: at("2026-11-01T05:30:00Z") },
        { incidentId: "x2", siteName: "B", downAt: at("2026-11-10T15:00:00Z"), upAt: at("2026-11-10T15:45:00Z") },
        { incidentId: "x3", siteName: "C", downAt: at("2026-10-10T15:00:00Z"), upAt: at("2026-10-10T16:00:00Z") },
        { incidentId: "x4", siteName: "D", downAt: at("2026-12-01T05:00:00Z"), upAt: null },
      ],
      NOV,
    );
    expect(m.linkOutages).toBe(2);
    expect(m.downtimeMin).toBe(30 + 45);
  });
});

describe("backupMetrics", () => {
  const day = (d: string, agentId: string, ok: boolean, lastOkAt: string | null = null, hostname = agentId.toUpperCase()): BackupDayRow => ({
    day: d,
    agentId,
    hostname,
    ok,
    lastOkAt: lastOkAt ? at(lastOkAt) : null,
  });
  it("T-M8 three days, one agent fails on day 2 → 3, 2, 66.7, 1", () => {
    const rows = [
      day("2026-11-01", "a", true, "2026-11-01T08:00:00Z"),
      day("2026-11-01", "b", true, "2026-11-01T08:00:00Z"),
      day("2026-11-02", "a", true, "2026-11-02T08:00:00Z"),
      day("2026-11-02", "b", false, "2026-11-01T08:00:00Z"),
      day("2026-11-03", "a", true, "2026-11-03T08:00:00Z", "SRV-A"),
      day("2026-11-03", "b", true, "2026-11-03T09:00:00Z"),
      day("2026-10-31", "b", false),
    ];
    const m = backupMetrics(rows, NOV);
    expect(m).toMatchObject({ devices: 2, daysWithData: 3, okDays: 2, okPercent: 66.7, failures: 1 });
    expect(m.perDevice).toEqual([
      { hostname: "B", lastOkAt: "2026-11-03T09:00:00.000Z", failures: 1 },
      { hostname: "SRV-A", lastOkAt: "2026-11-03T08:00:00.000Z", failures: 0 },
    ]);
  });
  it("no data → percent null; a device never OK keeps lastOkAt null", () => {
    expect(backupMetrics([], NOV)).toEqual({ devices: 0, daysWithData: 0, okDays: 0, okPercent: null, failures: 0, perDevice: [] });
    const m = backupMetrics([day("2026-11-05", "c", false), day("2026-11-04", "c", false, null, "OLD")], NOV);
    expect(m.perDevice).toEqual([{ hostname: "C", lastOkAt: null, failures: 2 }]);
  });
});

describe("deviceMetrics", () => {
  const eq = (type: string, source: "manual" | "rmm" = "rmm", status: EquipmentRow["status"] = "activo"): EquipmentRow => ({ equipmentId: type, type, hostname: type, status, source });
  it("uses monitoreo's count when present, else active RMM equipment", () => {
    const rows = [eq("laptop"), eq("laptop", "manual"), eq("servidor"), eq("computadora", "rmm", "retirado"), eq("nevera")];
    expect(deviceMetrics(7, rows).managed).toBe(7);
    const m = deviceMetrics(null, rows);
    expect(m.managed).toBe(3);
    expect(m.byType).toEqual([
      { type: "laptop", label: "Laptops", count: 2 },
      { type: "servidor", label: "Servidores", count: 1 },
      { type: "otro", label: "Otros", count: 1 },
    ]);
  });
});

describe("invoiceMetrics (balances as stored, D28)", () => {
  it("T-M9 totals 452.50 + 484.18, balances 0.00 + 484.18", () => {
    const m = invoiceMetrics([invoice({ total: "452.50", balance: "0.00" }), invoice({ total: "484.18", balance: "484.18", status: "emitida", issuedAt: at("2026-11-02T12:00:00Z") })], [], NOV, "2026-12-01");
    expect(m.issuedTotal).toBe("936.68");
    expect(m.balanceDue).toBe("484.18");
    expect(m.issued.map((i) => i.total)).toEqual(["452.50", "484.18"]);
    expect(m.issued[0]?.issuedDate).toBe("2026-11-01");
  });
  it("T-M12 partial payment + 50 % ITBMS retención → stored balance 242.09 taken as is", () => {
    const m = invoiceMetrics([invoice({ total: "484.18", balance: "242.09", status: "emitida" })], [], NOV, "2026-12-01");
    expect(m.balanceDue).toBe("242.09");
  });
  it("T-M13 credit note on an unpaid invoice → stored balance 352.50, one credit note", () => {
    const inv = invoice({ total: "452.50", balance: "352.50", status: "emitida" });
    const m = invoiceMetrics(
      [inv],
      [
        { creditNoteId: "n1", invoiceId: inv.invoiceId, number: "NC-2026-000001", issuedAt: at("2026-11-20T15:00:00Z"), total: "100.00" },
        { creditNoteId: "n0", invoiceId: inv.invoiceId, number: "NC-2026-000000", issuedAt: at("2026-10-20T15:00:00Z"), total: "5.00" },
      ],
      NOV,
      "2026-12-01",
    );
    expect(m.balanceDue).toBe("352.50");
    expect(m.creditNotes).toEqual([{ number: "NC-2026-000001", issuedDate: "2026-11-20", total: "100.00" }]);
  });
  it("T-M14 day-1 advance invoice is not overdue", () => {
    const m = invoiceMetrics(
      [
        invoice({ total: "484.18", balance: "484.18", dueDate: "2026-11-15", status: "vencida" }),
        invoice({ total: "452.50", balance: "452.50", dueDate: "2026-12-08", status: "emitida", issuedAt: at("2026-12-01T12:00:00Z") }),
      ],
      [],
      NOV,
      "2026-12-01",
    );
    expect(m.balanceDue).toBe("936.68");
    expect(m.overdueBalance).toBe("484.18");
    expect(m.notYetDue).toBe("452.50");
    expect(m.issued).toHaveLength(1);
  });
  it("nothing issued → zeros as strings", () => {
    expect(invoiceMetrics([], [], NOV, "2026-12-01")).toEqual({ issued: [], issuedTotal: "0.00", balanceDue: "0.00", overdueBalance: "0.00", notYetDue: "0.00", creditNotes: [] });
  });
});

describe("m365Metrics", () => {
  const ch = (action: "alta" | "baja", status: "aplicado" | "fallido", licensedUsers: number, when: string): M365ChangeRow => ({
    changeId: when,
    action,
    status,
    userPrincipalName: "x@empresa.com",
    licensedUsers,
    at: at(when),
  });
  it("T-M11 alta(aplicado 4), baja(aplicado 3), alta(fallido) → 3, 1, 1, 1", () => {
    const m = m365Metrics([ch("alta", "aplicado", 4, "2026-11-02T15:00:00Z"), ch("baja", "aplicado", 3, "2026-11-03T15:00:00Z"), ch("alta", "fallido", 3, "2026-11-04T15:00:00Z")], NOV);
    expect(m).toEqual({ licensedUsersAtEnd: 3, altas: 1, bajas: 1, fallidos: 1 });
  });
  it("never linked → null; changes after the period are ignored; older changes give the count", () => {
    expect(m365Metrics([], NOV).licensedUsersAtEnd).toBeNull();
    const m = m365Metrics([ch("alta", "aplicado", 5, "2026-12-02T15:00:00Z"), ch("alta", "aplicado", 2, "2026-10-02T15:00:00Z")], NOV);
    expect(m).toEqual({ licensedUsersAtEnd: 2, altas: 0, bajas: 0, fallidos: 0 });
  });
});

describe("accessMetrics", () => {
  it("vijor = staff or remote session; portal sign-ins apart", () => {
    const e = (source: AccessRow["source"], actorKind: AccessRow["actorKind"], when = "2026-11-10T15:00:00Z"): AccessRow => ({ id: `${source}${actorKind}${when}`, at: at(when), source, actorKind });
    const m = accessMetrics(
      [e("consulta", "staff"), e("consulta", "cliente"), e("sesion_remota", "staff"), e("portal_login", "cliente"), e("consulta", "sistema"), e("consulta", "staff", "2026-12-01T05:00:00Z")],
      NOV,
    );
    expect(m).toEqual({ vijorAccesses: 2, remoteSessions: 1, portalSignIns: 1 });
  });
});
