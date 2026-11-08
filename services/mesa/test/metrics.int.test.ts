import type { INestApplication } from "@nestjs/common";
import { eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { TicketsService } from "../src/application/tickets.service.js";
import * as schema from "../src/infrastructure/db/index.js";

import { type MesaTestDb, type TestAccount, bootMesa, cleanup, cleanupLeftovers, seedAccount } from "./support.js";

/**
 * Phase 7 (CONTRACT §10.1, WP-P7-SVC-METRICS): mesa's gauges on `GET /metrics` (outside `/api`), the sweep timestamp
 * after `POST /jobs/sweep`, and the breach count: TEST accounts excluded, split by `simulated`, one per breached kind.
 */
let app: INestApplication;
let db: MesaTestDb;
let acc: TestAccount;
let ticketId = "";
const testStart = new Date();
const desk = { sub: "TEST-desk", name: "TEST Coordinadora", roles: ["coordinador" as const] };

const GAUGES = [
  "vijor_mesa_last_sweep_timestamp_seconds",
  "vijor_mesa_sweep_interval_seconds",
  "vijor_mesa_sla_breaches",
  "vijor_mesa_tickets_open",
  "vijor_mesa_security_incidents_open",
] as const;

async function scrape(): Promise<string> {
  const res = await request(app.getHttpServer()).get("/metrics").expect(200);
  expect(res.headers["content-type"]).toMatch(/^text\/plain/);
  return res.text;
}

/** The value of one sample line (`name` or `name{labels}`); undefined when absent. */
function value(text: string, series: string): number | undefined {
  const line = text.split("\n").find((l) => l.startsWith(`${series} `));
  return line === undefined ? undefined : Number(line.slice(series.length + 1));
}

const breaches = async (simulated: boolean): Promise<number> => value(await scrape(), `vijor_mesa_sla_breaches{simulated="${simulated}"}`) ?? Number.NaN;

beforeAll(async () => {
  process.env["METRICS_ENABLED"] = "true";
  ({ app, db } = await bootMesa());
  await cleanupLeftovers(db);
  acc = await seedAccount(app, db);
  const t = await db.transaction((tx) =>
    app.get(TicketsService).createManual(tx, { channel: "manual", subject: "TEST WP7 métricas", accountId: acc.accountId, notifyCustomer: false }, desk, new Date()),
  );
  ticketId = t.id;
  const at = new Date(Date.now() - 3_600_000).toISOString();
  // Two breached kinds; no SLA check due, so no sweep touches this ticket.
  await db
    .update(schema.tickets)
    .set({ nextSlaCheckAt: null, slaState: { plan: 0, escalated: {}, breached: { respuesta: at, sitio: at } } })
    .where(eq(schema.tickets.id, ticketId));
});

afterAll(async () => {
  await db.update(schema.accountRm).set({ company: acc.company }).where(eq(schema.accountRm.accountId, acc.accountId));
  await cleanup(db, [acc.accountId], testStart);
  await app.close();
});

describe("mesa metrics (§10.1)", () => {
  it("MET-M1 GET /metrics lists every mesa gauge with a numeric value; /api/v1/metrics is 404", async () => {
    const text = await scrape();
    for (const g of GAUGES) {
      expect(text).toContain(`# TYPE ${g} gauge`);
      const line = text.split("\n").find((l) => l.startsWith(`${g} `) || l.startsWith(`${g}{`));
      expect(line, g).toBeDefined();
      expect(Number.isFinite(Number(line?.split(" ").pop()))).toBe(true);
    }
    expect(value(text, "vijor_mesa_sweep_interval_seconds")).toBe(60);
    expect(value(text, "vijor_mesa_tickets_open")).toBeGreaterThanOrEqual(1);
    await request(app.getHttpServer()).get("/api/v1/metrics").expect(404);
  });

  it("MET-M2 after POST /jobs/sweep the last-sweep timestamp is within 5 s of now", async () => {
    await request(app.getHttpServer()).post("/api/v1/jobs/sweep").send({}).expect(200);
    const ts = value(await scrape(), "vijor_mesa_last_sweep_timestamp_seconds") ?? 0;
    expect(Math.abs(Date.now() / 1000 - ts)).toBeLessThanOrEqual(5);
  });

  it("MET-M3 breaches: TEST accounts excluded, one per breached kind, split by simulated", async () => {
    const real0 = await breaches(false);
    const sim0 = await breaches(true);
    expect(Number.isFinite(real0) && Number.isFinite(sim0)).toBe(true);

    // The same ticket under a non-TEST company name counts its two breached kinds.
    await db.update(schema.accountRm).set({ company: `WP7 Métricas ${Date.now()}` }).where(eq(schema.accountRm.accountId, acc.accountId));
    expect(await breaches(false)).toBe(real0 + 2);
    expect(await breaches(true)).toBe(sim0);

    // Marked simulated: it moves to simulated="true".
    const [row] = await db.select().from(schema.tickets).where(eq(schema.tickets.id, ticketId));
    if (!row) throw new Error("ticket missing");
    await db
      .update(schema.tickets)
      .set({ slaState: { ...row.slaState, simulated: true } })
      .where(eq(schema.tickets.id, ticketId));
    expect(await breaches(false)).toBe(real0);
    expect(await breaches(true)).toBe(sim0 + 2);

    // Back to TEST: excluded again.
    await db.update(schema.accountRm).set({ company: acc.company }).where(eq(schema.accountRm.accountId, acc.accountId));
    expect(await breaches(true)).toBe(sim0);
  });
});
