import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { DB, type Database, bootstrapService, loadEnv, outbox } from "@vijor/service-kit";
import { and, asc, desc, eq, gte, inArray, isNull, like, sql } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AgendaService } from "../src/application/agenda.service.js";
import { HOLIDAYS_SEEDED_UNTIL_KEY, holidaysToSeed } from "../src/domain/agenda.js";
import { PANAMA_HOLIDAYS } from "../src/domain/holidays-pa.js";
import { quotaPeriod } from "../src/domain/quota.js";
import { fromPanama } from "../src/domain/time.js";
import * as schema from "../src/infrastructure/db/index.js";

/** Against the dev stack: calendar defaults, free slots, reservation, race (second request for the same slot), cancellation, snapshot. */
process.env["SERVICE_NAME"] ??= "mesa";
process.env["ENV_NAME"] = "test";
process.env["AUTH_DISABLED"] = "true";
process.env["DATABASE_URL"] ??= "postgresql://mesa:mesa_dev_password@localhost:5432/vijor_mesa";
process.env["NATS_URL"] ??= "nats://localhost:4222";
process.env["MESA_DEFAULT_TECHNICIAN_EMAIL"] ??= "tecnico@vijor.test"; // the dev value (N42)

let app: INestApplication;
let db: Database<typeof schema>;
let agenda: AgendaService;
const ADDRESS = "TEST calle 50, San Francisco";
const testStart = new Date();

/** The newest outbox payload of `subject` written since `since` that matches (C10: subject + payload, never "the last row"). */
async function outboxPayload(subject: string, since: Date, match: (p: Record<string, unknown>) => boolean) {
  const rows = await db
    .select()
    .from(outbox)
    .where(and(eq(outbox.subject, subject), gte(outbox.occurredAt, since)))
    .orderBy(desc(outbox.occurredAt))
    .limit(50);
  return rows.map((r) => (r.envelope as { payload: Record<string, unknown> }).payload).find(match);
}

beforeAll(async () => {
  const env = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false });
  db = app.get<Database<typeof schema>>(DB);
  agenda = app.get(AgendaService);
});

afterAll(async () => {
  const visits = await db.select({ id: schema.visits.id, slotId: schema.visits.slotId }).from(schema.visits).where(like(schema.visits.address, "TEST %"));
  if (visits.length > 0) {
    await db.delete(schema.visits).where(inArray(schema.visits.id, visits.map((v) => v.id)));
    const slotIds = visits.map((v) => v.slotId).filter((id): id is string => id !== null);
    if (slotIds.length > 0) await db.delete(schema.techSlots).where(inArray(schema.techSlots.id, slotIds));
  }
  await db.delete(schema.techSlots).where(eq(schema.techSlots.note, "TEST block"));
  // N31: the service is stopped while this runs, so every unpublished row since the start is ours.
  await db
    .update(outbox)
    .set({ publishedAt: new Date() })
    .where(and(isNull(outbox.publishedAt), gte(outbox.occurredAt, testStart)));
  await app.close();
});

describe("agenda", () => {
  it("has the brief's calendar, the Panamá holidays and one technician without running the seed", async () => {
    const res = await request(app.getHttpServer()).get("/api/v1/calendar").expect(200);
    expect(res.body.config.visitStarts).toEqual(["08:00", "10:00", "13:00", "15:00"]);
    expect(res.body.holidays.some((h: { day: string }) => h.day === "2026-11-03")).toBe(true);
    // decision 26: the holiday horizon the ERP /agenda banner reads
    const days = (res.body.holidays as { day: string }[]).map((h) => h.day);
    expect(res.body.holidaysUntil).toBe(days[days.length - 1]);
    expect(typeof res.body.holidayWarning).toBe("boolean");
    const techs = await request(app.getHttpServer()).get("/api/v1/technicians").expect(200);
    expect(techs.body.length).toBeGreaterThanOrEqual(1);
  });

  it("offers free slots at least 20 h ahead, on business days only", async () => {
    const res = await request(app.getHttpServer()).get("/api/v1/agenda/slots").expect(200);
    expect(res.body.slots.length).toBeGreaterThan(10);
    expect(new Date(res.body.slots[0]).getTime()).toBeGreaterThan(Date.now() + 19 * 3600 * 1000);
    expect(res.body.durationMin).toBe(120);
  });

  it("reserves a slot, refuses the same slot for a second request, frees it on cancellation and republishes the snapshot", async () => {
    const free = await db.transaction((tx) => agenda.listFree(tx));
    const wantedAt = free.slots[free.slots.length - 1]!; // the last slot: least likely to collide with real bookings
    const reqA = uuidv7();
    const reqB = uuidv7();

    const a = await db.transaction((tx) => agenda.reserve(tx, { visitRequestId: reqA, leadId: uuidv7(), kind: "preventa", wantedAt, address: ADDRESS, durationMin: 120 }));
    expect(a.ok).toBe(true);
    if (a.ok) expect(a.startAt.getTime()).toBe(wantedAt.getTime());

    const b = await db.transaction((tx) => agenda.reserve(tx, { visitRequestId: reqB, leadId: uuidv7(), kind: "preventa", wantedAt, address: ADDRESS, durationMin: 120 }));
    expect(b.ok).toBe(false);
    if (!b.ok) {
      expect(b.reason).toBe("sin_cupo");
      expect(b.nextAvailableAt?.getTime()).not.toBe(wantedAt.getTime());
    }

    const recent = await db.select().from(outbox).orderBy(desc(outbox.occurredAt)).limit(6);
    const subjects = recent.map((r) => r.subject);
    expect(subjects).toContain("mesa.visita.confirmada.v1");
    expect(subjects).toContain("mesa.visita.rechazada.v1");
    expect(subjects).toContain("mesa.agenda.cupos.v1");
    const snapshot = recent.find((r) => r.subject === "mesa.agenda.cupos.v1")!.envelope as { payload: { slots: { startAt: string }[] } };
    expect(snapshot.payload.slots.some((s) => new Date(s.startAt).getTime() === wantedAt.getTime())).toBe(false);

    const cancelled = await db.transaction((tx) => agenda.cancelByRequest(tx, reqA, "cambio de planes"));
    expect(cancelled).toBe(true);
    const again = await db.transaction((tx) => agenda.listFree(tx));
    expect(again.slots.some((s) => s.getTime() === wantedAt.getTime())).toBe(true);
  });

  it("blocks a range for the technician and unblocks it", async () => {
    const free = await db.transaction((tx) => agenda.listFree(tx));
    const target = free.slots[free.slots.length - 2]!;
    const res = await request(app.getHttpServer())
      .post("/api/v1/agenda/blocks")
      .send({ from: target.toISOString(), to: new Date(target.getTime() + 1).toISOString(), note: "TEST block" })
      .expect(201);
    expect(res.body.blocked).toBe(1);
    const after = await db.transaction((tx) => agenda.listFree(tx));
    expect(after.slots.some((s) => s.getTime() === target.getTime())).toBe(false);
    const rows = await db.select({ id: schema.techSlots.id }).from(schema.techSlots).where(eq(schema.techSlots.note, "TEST block"));
    await request(app.getHttpServer()).post("/api/v1/agenda/unblock").send({ ids: rows.map((r) => r.id) }).expect(201);
  });
});

describe("agenda, Phase 3 (§6.2, §5.1)", () => {
  it("self-seeds the estandar SLA policy, the replay cutovers, the default technician e-mail and the N28 back-fills", async () => {
    const policy = await db.query.slaPolicies.findFirst({ where: eq(schema.slaPolicies.code, "estandar") });
    expect(policy).toMatchObject({ responseMinutes: 120, onsiteNextBusinessDay: true, escalateAtMinutes1: 60, escalateAtMinutes2: 90 });
    const settings = await db.select().from(schema.mesaSettings);
    const since = (rows: typeof settings, key: string) => rows.find((s) => s.key === key)?.value;
    const value = since(settings, "whatsapp_tickets_since");
    expect(typeof value === "string" && !Number.isNaN(Date.parse(value))).toBe(true);
    // Phase 8: the monitoreo cutover is no longer created (an existing row of an older database stays, unused)
    const first = await db.query.technicians.findFirst({ where: eq(schema.technicians.active, true), orderBy: [asc(schema.technicians.createdAt)] });
    expect(first?.email).toBe("tecnico@vijor.test");
    const orphans = await db.execute(sql`select count(*)::int as n from visits v join tech_slots s on s.id = v.slot_id where v.technician_id is null`);
    expect(orphans.rows[0]?.["n"]).toBe(0);
    const unbucketed = await db.execute(sql`select count(*)::int as n from visits where period is null and kind <> 'preventa'`);
    expect(unbucketed.rows[0]?.["n"]).toBe(0);

    await db.transaction((tx) => agenda.ensureDefaults(tx)); // idempotent: the cutovers are written once
    const again = await db.select().from(schema.mesaSettings);
    expect(since(again, "whatsapp_tickets_since")).toEqual(since(settings, "whatsapp_tickets_since"));
    const policies = await db.select().from(schema.slaPolicies).where(eq(schema.slaPolicies.code, "estandar"));
    expect(policies).toHaveLength(1);
  });

  it("books a support visit without a visit request, refuses a taken slot without mesa.visita.rechazada and cancels it", async () => {
    const t0 = new Date();
    const free = await db.transaction((tx) => agenda.listFree(tx, t0, { kind: "soporte" }));
    const presale = await db.transaction((tx) => agenda.listFree(tx, t0));
    expect(free.slots[0]!.getTime()).toBeLessThanOrEqual(presale.slots[0]!.getTime()); // no 20 h notice for support visits
    const wantedAt = free.slots[free.slots.length - 3]!;
    const accountId = uuidv7();
    const r = await db.transaction((tx) =>
      agenda.reserve(tx, {
        kind: "soporte",
        accountId,
        ticketNumber: "TK-2026-9999",
        siteName: "TEST sede",
        customerWhatsapp: "50769990001",
        wantedAt,
        address: ADDRESS,
        durationMin: 120,
        billableExtra: false,
      }),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const row = await db.query.visits.findFirst({ where: eq(schema.visits.id, r.visitId) });
    expect(row).toMatchObject({ kind: "soporte", status: "confirmada", technicianId: r.technicianId, period: quotaPeriod(wantedAt), visitRequestId: null, billableExtra: false });
    const confirmed = await outboxPayload("mesa.visita.confirmada.v1", t0, (p) => p["visitId"] === r.visitId);
    expect(confirmed).toMatchObject({ kind: "soporte", accountId, ticketNumber: "TK-2026-9999", siteName: "TEST sede", customerWhatsapp: "50769990001", billableExtra: false });
    expect(confirmed).not.toHaveProperty("visitRequestId");

    const t1 = new Date();
    const taken = await db.transaction((tx) => agenda.reserve(tx, { kind: "soporte", accountId, wantedAt, address: ADDRESS, durationMin: 120 }));
    expect(taken.ok).toBe(false);
    const rejected = await db
      .select({ id: outbox.id })
      .from(outbox)
      .where(and(eq(outbox.subject, "mesa.visita.rechazada.v1"), gte(outbox.occurredAt, t1)));
    expect(rejected).toHaveLength(0);

    const cancelled = await db.transaction((tx) => agenda.cancelVisit(tx, r.visitId, "TEST motivo", undefined));
    expect(cancelled.ok).toBe(true);
    if (cancelled.ok) expect(cancelled.visit).toMatchObject({ status: "cancelada", cancelReason: "TEST motivo", slotId: null, technicianId: r.technicianId });
    expect(await db.transaction((tx) => agenda.cancelVisit(tx, r.visitId, undefined, undefined))).toEqual({ ok: false, code: "already_done" });
    expect(await db.transaction((tx) => agenda.cancelVisit(tx, uuidv7(), undefined, undefined))).toEqual({ ok: false, code: "not_found" });
    const after = await db.transaction((tx) => agenda.listFree(tx, new Date(), { kind: "soporte" }));
    expect(after.slots.some((s) => s.getTime() === wantedAt.getTime())).toBe(true);
  });

  it("a block covers the slots support visits book (no pre-sale notice) and days past the horizon (decision 25)", async () => {
    await db.delete(schema.techSlots).where(eq(schema.techSlots.note, "TEST block"));
    const thu = fromPanama(2027, 9, 16, 16, 0); // Thursday 16:00: the pre-sale list starts Friday 12:00 (20 h notice)
    const fri = (hour: number) => fromPanama(2027, 9, 17, hour, 0);
    const mark = new Date();
    expect(await db.transaction((tx) => agenda.block(tx, fri(8), fri(18), "TEST block", undefined, thu))).toEqual({ blocked: 4 });
    // the public snapshot ignores the business clock: a fake 2027 `now` must never reach ventas' SLOT_RM
    const snapshot = await outboxPayload("mesa.agenda.cupos.v1", mark, () => true);
    expect(snapshot).toBeDefined();
    const wall = Date.now();
    expect(Date.parse(snapshot!["generatedAt"] as string)).toBeLessThanOrEqual(wall);
    expect(Date.parse(snapshot!["generatedAt"] as string)).toBeGreaterThanOrEqual(mark.getTime());
    const firstSlot = (snapshot!["slots"] as { startAt: string }[])[0];
    expect(firstSlot && Date.parse(firstSlot.startAt)).toBeLessThan(thu.getTime());
    const left = await db.transaction((tx) => agenda.listFree(tx, thu, { kind: "soporte", earliest: fri(8), until: fromPanama(2027, 9, 18) }));
    expect(left.slots).toHaveLength(0);
    const taken = await db.transaction((tx) =>
      agenda.reserve(tx, { kind: "soporte", accountId: uuidv7(), wantedAt: fri(8), earliest: fri(8), address: ADDRESS, durationMin: 120 }, thu),
    );
    expect(taken).toMatchObject({ ok: false, reason: "sin_cupo" });
    // 81 days ahead: outside the 30-day pre-sale horizon, inside what a preventive run may book (N38)
    const mon = (hour: number) => fromPanama(2027, 9, 20, hour, 0);
    expect(await db.transaction((tx) => agenda.block(tx, mon(8), mon(18), "TEST block", undefined, fromPanama(2027, 7, 1, 10, 0)))).toEqual({ blocked: 4 });
    await db.delete(schema.techSlots).where(eq(schema.techSlots.note, "TEST block"));
  });

  it("seeds each static holiday once: a holiday the admin deleted is not re-inserted by the next boot (decision 26)", async () => {
    const last = holidaysToSeed(PANAMA_HOLIDAYS, null).seededUntil!;
    const [mark] = await db.select().from(schema.mesaSettings).where(eq(schema.mesaSettings.key, HOLIDAYS_SEEDED_UNTIL_KEY));
    expect(mark?.value).toBe(last);
    const rollback = new Error("TEST rollback");
    await expect(
      db.transaction(async (tx) => {
        await tx.delete(schema.holidays).where(eq(schema.holidays.day, last));
        await agenda.ensureDefaults(tx); // what a reboot runs
        expect(await tx.select({ day: schema.holidays.day }).from(schema.holidays).where(eq(schema.holidays.day, last))).toHaveLength(0);
        throw rollback; // nothing of this case is committed: the dev holiday list stays intact
      }),
    ).rejects.toBe(rollback);
    expect(await db.select({ day: schema.holidays.day }).from(schema.holidays).where(eq(schema.holidays.day, last))).toHaveLength(1);
  });
});
