import type { INestApplication } from "@nestjs/common";
import { eq, inArray } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { MaintenanceService } from "../src/application/maintenance.service.js";
import { TicketsService } from "../src/application/tickets.service.js";
import type { SlaState } from "../src/domain/sla.js";
import { fromPanama } from "../src/domain/time.js";
import * as schema from "../src/infrastructure/db/index.js";

import { type MesaTestDb, type TestAccount, bootMesa, cleanup, cleanupLeftovers, seedAccount } from "./support.js";

/**
 * A1 §6.2 KP1–KP3: KPIs of a fixed past Panamá month (March 2020, far from any real or other test data),
 * the monthly snapshot written once by the hourly maintenance, and the breach record of an account.
 */
const PERIOD = "2020-03";
let app: INestApplication;
let db: MesaTestDb;
let tickets: TicketsService;
let acc: TestAccount;
const testStart = new Date();
const desk = { sub: "TEST-desk", name: "TEST Coordinadora", roles: ["coordinador" as const] };
const http = () => request(app.getHttpServer());
const ids: Record<"a" | "b" | "c" | "d", string> = { a: "", b: "", c: "", d: "" };
const pa = (day: number, hour: number, minute = 0) => fromPanama(2020, 3, day, hour, minute);
const st = (s: Partial<SlaState>): SlaState => ({ plan: 0, escalated: {}, breached: {}, ...s });

async function seedTicket(subject: string, openedAt: Date, cols: Partial<typeof schema.tickets.$inferInsert>): Promise<string> {
  const t = await db.transaction((tx) => tickets.createManual(tx, { channel: "manual", subject, accountId: acc.accountId, notifyCustomer: false }, desk, openedAt));
  await db
    .update(schema.tickets)
    .set({
      openedAt,
      slaClockStartsAt: openedAt,
      firstResponseDueAt: new Date(openedAt.getTime() + 2 * 3_600_000),
      contractId: acc.contractId,
      slaExempt: false,
      nextSlaCheckAt: null,
      ...cols,
    })
    .where(eq(schema.tickets.id, t.id));
  return t.id;
}

beforeAll(async () => {
  ({ app, db } = await bootMesa());
  await cleanupLeftovers(db);
  await db.delete(schema.kpiSnapshots).where(eq(schema.kpiSnapshots.period, PERIOD));
  tickets = app.get(TicketsService);
  acc = await seedAccount(app, db, { contractStart: fromPanama(2020, 1, 1) });
  ids.a = await seedTicket("TEST KP ticket A", pa(10, 9), { firstResponseAt: pa(10, 9, 30) });
  ids.b = await seedTicket("TEST KP ticket B", pa(11, 9), {
    firstResponseAt: pa(11, 10, 30),
    onsiteDueAt: pa(12, 18),
    slaState: st({ breached: { sitio: pa(12, 18).toISOString() }, unpublished: ["sitio"] }),
  });
  ids.c = await seedTicket("TEST KP ticket C", pa(12, 9), { slaState: st({ breached: { respuesta: pa(12, 11).toISOString() } }) });
  ids.d = await seedTicket("TEST KP ticket D simulado", pa(13, 9), { slaState: st({ simulated: true, breached: { respuesta: pa(13, 11).toISOString() } }) });
  await db.insert(schema.visits).values({
    ticketId: ids.a,
    scheduledAt: pa(10, 9),
    accountId: acc.accountId,
    period: PERIOD,
    kind: "soporte",
    status: "hecha",
    address: "TEST KP visita",
    checkinAt: pa(10, 9),
    checkoutAt: pa(10, 10, 30),
    createdBy: "test",
    updatedBy: "test",
  });
  await db.insert(schema.equipment).values(
    (["laptop", "computadora", "router"] as const).map((type, i) => ({
      accountId: acc.accountId,
      type,
      hostname: `TEST-KP-${i}`,
      hostnameNorm: `test-kp-${i}`,
      source: "manual" as const,
      createdBy: "test",
      updatedBy: "test",
    })),
  );
});

afterAll(async () => {
  await db.delete(schema.kpiSnapshots).where(inArray(schema.kpiSnapshots.period, [PERIOD]));
  await cleanup(db, [acc.accountId], testStart);
  await app.close();
});

describe("KPI data (A1 §5.5)", () => {
  it("KP1 GET /stats/kpis?period&includeTest=true equals the hand-computed values", async () => {
    const res = await http().get(`/api/v1/stats/kpis?period=${PERIOD}&includeTest=true`).expect(200);
    expect(res.body).toMatchObject({
      period: PERIOD,
      source: "live",
      ticketsPerUser: { tickets: 3, users: 15, value: 0.2 },
      firstResponse: { count: 2, avgBusinessMin: 60, medianBusinessMin: 60, p90BusinessMin: 90 },
      slaMet: { respuesta: { eligible: 3, met: 2 }, sitio: { eligible: 1, met: 0 }, pct: 50 },
      hoursPerVisit: { visits: 1, totalHours: 1.5, avgHours: 1.5, medianHours: 1.5 },
      excluded: { simulatedTickets: 1, testAccountTickets: 0 },
    });
    const ep = res.body.endpointsPerTechnician as { endpoints: number; technicians: number; value: number | null };
    expect(ep.endpoints).toBeGreaterThanOrEqual(2);
    expect(ep.technicians).toBeGreaterThanOrEqual(1);
    expect(ep.value).toBe(Math.round((ep.endpoints / ep.technicians) * 100) / 100);
    const withSim = await http().get(`/api/v1/stats/kpis?period=${PERIOD}&includeTest=true&includeSimulated=true`).expect(200);
    expect(withSim.body.ticketsPerUser.tickets).toBe(4);
    const plain = await http().get(`/api/v1/stats/kpis?period=${PERIOD}`).expect(200);
    expect(plain.body).toMatchObject({ source: "live", ticketsPerUser: { tickets: 0 }, excluded: { testAccountTickets: 3, simulatedTickets: 1 } });
    await http().get("/api/v1/stats/kpis?period=2020-13").expect(400);
  });

  it("KP2 the hourly maintenance on day 1 writes the snapshot once; GET then answers source snapshot", async () => {
    const maintenance = app.get(MaintenanceService);
    const day1 = fromPanama(2020, 4, 1, 8, 0);
    await maintenance.hourly(day1);
    const first = await db.query.kpiSnapshots.findFirst({ where: eq(schema.kpiSnapshots.period, PERIOD) });
    expect(first).toBeDefined();
    expect(first!.computedAt.getTime()).toBe(day1.getTime());
    await maintenance.hourly(new Date(day1.getTime() + 3_600_000));
    const second = await db.query.kpiSnapshots.findFirst({ where: eq(schema.kpiSnapshots.period, PERIOD) });
    expect(second!.computedAt.getTime()).toBe(day1.getTime());
    expect(second!.updatedAt.getTime()).toBe(first!.updatedAt.getTime());
    const res = await http().get(`/api/v1/stats/kpis?period=${PERIOD}`).expect(200);
    expect(res.body).toMatchObject({ period: PERIOD, source: "snapshot", generatedAt: day1.toISOString(), excluded: { testAccountTickets: 3 } });
    // a widened read is always computed live
    expect((await http().get(`/api/v1/stats/kpis?period=${PERIOD}&includeTest=true`).expect(200)).body.source).toBe("live");
  });

  it("KP3 GET /sla-breaches?accountId lists the TEST breaches; the simulated one only with includeSimulated=true", async () => {
    const range = `from=${encodeURIComponent(fromPanama(2020, 1, 1).toISOString())}&to=${encodeURIComponent(fromPanama(2020, 12, 31).toISOString())}`;
    const res = await http().get(`/api/v1/sla-breaches?accountId=${acc.accountId}&${range}`).expect(200);
    expect(res.body).toEqual([
      { ticketId: ids.b, number: expect.any(String), kind: "sitio", dueAt: pa(12, 18).toISOString(), breachedAt: pa(12, 18).toISOString(), period: PERIOD, published: false, simulated: false },
      { ticketId: ids.c, number: expect.any(String), kind: "respuesta", dueAt: pa(12, 11).toISOString(), breachedAt: pa(12, 11).toISOString(), period: PERIOD, published: true, simulated: false },
    ]);
    const sim = await http().get(`/api/v1/sla-breaches?accountId=${acc.accountId}&${range}&includeSimulated=true`).expect(200);
    expect(sim.body).toHaveLength(3);
    expect(sim.body[0]).toMatchObject({ ticketId: ids.d, kind: "respuesta", simulated: true });
    const recent = await http().get(`/api/v1/sla-breaches?accountId=${acc.accountId}`).expect(200);
    expect(recent.body).toEqual([]); // default window: the last 90 days
  });
});
