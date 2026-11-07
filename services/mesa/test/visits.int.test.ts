import type { INestApplication } from "@nestjs/common";
import { EventBus } from "@vijor/service-kit";
import { and, eq, inArray } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AgendaService } from "../src/application/agenda.service.js";
import { PreventiveService } from "../src/application/preventive.service.js";
import { TechniciansService } from "../src/application/technicians.service.js";
import { TicketsService } from "../src/application/tickets.service.js";
import { VisitsService } from "../src/application/visits.service.js";
import { quotaPeriod } from "../src/domain/quota.js";
import { addDays, fromPanama } from "../src/domain/time.js";
import * as schema from "../src/infrastructure/db/index.js";

import { type MesaTestDb, type TestAccount, bootMesa, cleanup, cleanupLeftovers, outboxPayloads, seedAccount } from "./support.js";

/** §12.3 V1–V10: next on-site day, events, ledger replays, quota and extra visits, the watch, preventive booking, technician scoping, photos, device clock. */
let app: INestApplication;
let db: MesaTestDb;
let tickets: TicketsService;
let visits: VisitsService;
let agenda: AgendaService;
let preventive: PreventiveService;
const accounts: TestAccount[] = [];
const testStart = new Date();
const desk = { sub: "TEST-desk", name: "TEST Coordinadora", roles: ["coordinador" as const] };
const TEST_TECH_EMAIL = "tecnico2.test@vijor.test";
/** The test process gets Garage keys only when the runner exports them (V9 upload, `it.skipIf` otherwise). */
const hasStorage = Boolean(process.env["S3_ACCESS_KEY"] && process.env["S3_SECRET_KEY"]);
/** PNG signature + IHDR tag: mesa stores the bytes as sent (no decoding). */
const PNG_BYTES = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
let defaultTech: { id: string; keycloakUserId: string | null };
/** V4 hands its visits to V5 (the watch). */
let watchCase: { extraId: string; extraAt: string; doneId: string } | undefined;

async function account(opts: Parameters<typeof seedAccount>[2] = {}) {
  const a = await seedAccount(app, db, opts);
  accounts.push(a);
  return a;
}

/** A manual ticket of the account and its visit scheduled as of `now`. */
async function book(a: TestAccount, now: Date) {
  const t = await db.transaction((tx) => tickets.createManual(tx, { channel: "manual", subject: "TEST visita", accountId: a.accountId, notifyCustomer: false }, desk));
  const r = await db.transaction((tx) => visits.scheduleForTicket(tx, t.id, { siteId: a.siteId, customerRequested: false }, desk, now));
  if (!r.ok) throw new Error(r.message);
  return { ticketId: t.id, ...r.result };
}

/** A blocked slot of the technician (the agenda's own way of making capacity unavailable). */
const block = (technicianId: string, startAt: Date, note: string) => ({
  technicianId,
  startAt,
  durationMin: 120,
  kind: "bloqueo" as const,
  status: "bloqueado" as const,
  note,
  createdBy: "test",
  updatedBy: "test",
});

const at = (iso: string) => new Date(iso).getTime();

/** The second technician of V7 and everything it holds (its visits and tickets are `TEST `-prefixed and go first). */
async function removeTestTechnicians(): Promise<void> {
  const rows = await db.select({ id: schema.technicians.id }).from(schema.technicians).where(eq(schema.technicians.email, TEST_TECH_EMAIL));
  if (rows.length === 0) return;
  const ids = rows.map((t) => t.id);
  await db.delete(schema.techSlots).where(inArray(schema.techSlots.technicianId, ids));
  await db.delete(schema.technicians).where(inArray(schema.technicians.id, ids));
}

beforeAll(async () => {
  ({ app, db } = await bootMesa());
  await cleanupLeftovers(db);
  await removeTestTechnicians();
  tickets = app.get(TicketsService);
  visits = app.get(VisitsService);
  agenda = app.get(AgendaService);
  preventive = app.get(PreventiveService);
  const tech = await db.transaction((tx) => app.get(TechniciansService).defaultTechnician(tx));
  if (!tech) throw new Error("no default technician");
  defaultTech = { id: tech.id, keycloakUserId: tech.keycloakUserId };
});

afterAll(async () => {
  await cleanup(
    db,
    accounts.map((a) => a.accountId),
    testStart,
  );
  await removeTestTechnicians();
  await db.update(schema.technicians).set({ keycloakUserId: defaultTech.keycloakUserId }).where(eq(schema.technicians.id, defaultTech.id));
  await app.close();
});

describe("visits (§12.3)", () => {
  it("V1 the visit lands on the next on-site business day, first free slot (Thu 16:00 → Fri 08:00, Fri → Mon, holiday, taken slot, full day)", async () => {
    const a = await account();
    const thu = await book(a, fromPanama(2027, 3, 11, 16, 0));
    expect(at(thu.visit.scheduledAt)).toBe(fromPanama(2027, 3, 12, 8, 0).getTime());
    expect(at(thu.onsiteDueAt)).toBe(fromPanama(2027, 3, 12, 18, 0).getTime());
    const fri = await book(a, fromPanama(2027, 3, 12, 10, 0));
    expect(at(fri.visit.scheduledAt)).toBe(fromPanama(2027, 3, 15, 8, 0).getTime());
    const holiday = await book(a, fromPanama(2027, 11, 9, 10, 0)); // Wed 10-Nov-2027 is a holiday
    expect(at(holiday.visit.scheduledAt)).toBe(fromPanama(2027, 11, 11, 8, 0).getTime());
    const taken = await book(a, fromPanama(2027, 3, 11, 16, 0)); // Fri 08:00 is taken now
    expect(at(taken.visit.scheduledAt)).toBe(fromPanama(2027, 3, 12, 10, 0).getTime());

    // A full day: the rest of Fri 19-Mar-2027 blocked → the earliest later free slot, Mon 22 08:00.
    const b = await account();
    const thu18 = fromPanama(2027, 3, 18, 16, 0);
    const first = await book(b, thu18);
    expect(at(first.visit.scheduledAt)).toBe(fromPanama(2027, 3, 19, 8, 0).getTime());
    const rest = await db.transaction((tx) => agenda.listFree(tx, thu18, { kind: "soporte", earliest: fromPanama(2027, 3, 19), until: fromPanama(2027, 3, 20) }));
    expect(rest.slots.map((s) => s.getTime())).toEqual([fromPanama(2027, 3, 19, 10, 0), fromPanama(2027, 3, 19, 13, 0), fromPanama(2027, 3, 19, 15, 0)].map((d) => d.getTime()));
    await db.insert(schema.techSlots).values(rest.slots.map((startAt) => block(rest.technician.id, startAt, "TEST block V1")));
    const full = await book(b, thu18);
    expect(at(full.visit.scheduledAt)).toBe(fromPanama(2027, 3, 22, 8, 0).getTime());
    await db.delete(schema.techSlots).where(eq(schema.techSlots.note, "TEST block V1"));
  });

  it("V1 a check-in after the on-site due records the sitio breach once and publishes it (F3.8)", async () => {
    const a = await account();
    const now = fromPanama(2027, 8, 12, 16, 0); // Thursday → visit Fri 13-Aug-2027 08:00, on-site due 18:00
    const t = await db.transaction((tx) =>
      tickets.createManual(tx, { channel: "manual", subject: "TEST V1 en sitio tarde", accountId: a.accountId, notifyCustomer: false }, desk, now),
    );
    await db.transaction((tx) => tickets.setStatus(tx, t.id, { status: "en_proceso" }, desk, now)); // remote first response: only the on-site clock runs
    const r = await db.transaction((tx) => visits.scheduleForTicket(tx, t.id, { siteId: a.siteId, customerRequested: false }, desk, now));
    if (!r.ok) throw new Error(r.message);
    const due = fromPanama(2027, 8, 13, 18, 0);
    expect(at(r.result.onsiteDueAt)).toBe(due.getTime());
    const late = fromPanama(2027, 8, 13, 19, 0);
    await db.transaction((tx) => visits.checkin(tx, r.result.visit.id, { clientEventId: uuidv7(), at: late }, desk, late));
    const row = await db.query.tickets.findFirst({ where: eq(schema.tickets.id, t.id) });
    expect(row?.status).toBe("en_sitio");
    expect(row?.slaState.breached.sitio).toBeTruthy();
    expect(row?.slaState.breached.respuesta).toBeFalsy();
    const breaches = await outboxPayloads(db, "mesa.sla.incumplido.v1", testStart, (p) => p["ticketId"] === t.id);
    expect(breaches).toHaveLength(1);
    expect(breaches[0]).toMatchObject({ kind: "sitio", accountId: a.accountId, contractId: a.contractId, dueAt: due.toISOString(), simulated: false });
    const checkin = await outboxPayloads(db, "mesa.visita.checkin.v1", testStart, (p) => p["visitId"] === r.result.visit.id);
    expect(checkin[0]).toMatchObject({ late: true, onsiteOk: false, onsiteDueAt: due.toISOString() });
  });

  it("V2 visita.confirmada carries account, ticket and kind without visitRequestId; a full horizon answers 409 sin_cupo, keeps the attempt, no rechazada", async () => {
    const a = await account();
    const v = await book(a, fromPanama(2027, 2, 4, 16, 0));
    const confirmed = await outboxPayloads(db, "mesa.visita.confirmada.v1", testStart, (p) => p["visitId"] === v.visit.id);
    expect(confirmed[0]).toMatchObject({ kind: "soporte", accountId: a.accountId, ticketId: v.ticketId, siteName: "TEST Sede principal" });
    expect(confirmed[0]).not.toHaveProperty("visitRequestId");

    // The application method with a pinned clock: `{ ok: false }` and the attempt in the timeline.
    const now = fromPanama(2027, 5, 13, 16, 0);
    const free = await db.transaction((tx) => agenda.listFree(tx, now, { kind: "soporte" }));
    await db.insert(schema.techSlots).values(free.slots.map((startAt) => block(free.technician.id, startAt, "TEST block V2")));
    const t0 = new Date();
    const t = await db.transaction((tx) => tickets.createManual(tx, { channel: "manual", subject: "TEST sin cupo", accountId: a.accountId, notifyCustomer: false }, desk));
    const r = await db.transaction((tx) => visits.scheduleForTicket(tx, t.id, { siteId: a.siteId, customerRequested: false }, desk, now));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe("sin_cupo");
      expect(r.message).toContain("próximo horario libre");
    }
    const timeline = await db.select().from(schema.ticketEvents).where(eq(schema.ticketEvents.ticketId, t.id));
    expect(timeline.some((e) => e.kind === "visita" && e.body?.startsWith("Sin cupo en el horizonte"))).toBe(true);
    await db.delete(schema.techSlots).where(eq(schema.techSlots.note, "TEST block V2"));

    // Over HTTP (real clock, every slot of the horizon blocked for a moment): the controller commits the
    // attempt and answers 409 problem+json outside the transaction (F4.2.4).
    const real = new Date();
    const horizon = await db.transaction((tx) => agenda.listFree(tx, real, { kind: "soporte", until: addDays(real, 32) }));
    const h = await db.transaction((tx) =>
      tickets.createManual(tx, { channel: "manual", subject: "TEST sin cupo HTTP", accountId: a.accountId, notifyCustomer: false }, desk),
    );
    await db.insert(schema.techSlots).values(horizon.slots.map((startAt) => block(horizon.technician.id, startAt, "TEST block V2 http")));
    try {
      const res = await request(app.getHttpServer()).post(`/api/v1/tickets/${h.id}/visits`).send({ siteId: a.siteId }).expect(409);
      expect(res.headers["content-type"]).toContain("application/problem+json");
      expect(res.body.errors[0].code).toBe("sin_cupo");
      expect(res.body.errors[0].message).toContain("próximo horario libre");
    } finally {
      await db.delete(schema.techSlots).where(eq(schema.techSlots.note, "TEST block V2 http"));
    }
    const kept = await db.select().from(schema.ticketEvents).where(eq(schema.ticketEvents.ticketId, h.id));
    expect(kept.some((e) => e.kind === "visita" && e.body?.startsWith("Sin cupo en el horizonte"))).toBe(true);
    expect(await db.select({ id: schema.visits.id }).from(schema.visits).where(eq(schema.visits.ticketId, h.id))).toHaveLength(0);
    expect(await outboxPayloads(db, "mesa.visita.rechazada.v1", t0)).toHaveLength(0);
  });

  it("V3 check-in replay returns the identical body; check-out before check-in is 409; an early check-out frees the slot", async () => {
    const a = await account();
    const t = await db.transaction((tx) => tickets.createManual(tx, { channel: "manual", subject: "TEST V3 visita", accountId: a.accountId, notifyCustomer: false }, desk));
    const scheduled = await request(app.getHttpServer()).post(`/api/v1/tickets/${t.id}/visits`).send({ siteId: a.siteId }).expect(201);
    const visitId: string = scheduled.body.visit.id;
    expect(scheduled.body.visit).toMatchObject({ kind: "soporte", status: "confirmada", ticketId: t.id });
    const slotId = (await db.query.visits.findFirst({ where: eq(schema.visits.id, visitId) }))?.slotId;
    if (!slotId) throw new Error("the visit has no slot");

    const early = await request(app.getHttpServer())
      .post(`/api/v1/visits/${visitId}/checkout`)
      .send({ clientEventId: uuidv7(), at: new Date().toISOString() })
      .expect(409);
    expect(early.headers["content-type"]).toContain("application/problem+json");
    expect(early.body.errors[0].code).toBe("checkin_required");

    const checkin = { clientEventId: uuidv7(), at: new Date().toISOString(), sentAt: new Date().toISOString(), geo: { lat: 8.9824, lng: -79.5199, accuracyM: 12 } };
    const first = await request(app.getHttpServer()).post(`/api/v1/visits/${visitId}/checkin`).send(checkin).expect(200);
    const replay = await request(app.getHttpServer()).post(`/api/v1/visits/${visitId}/checkin`).send(checkin).expect(200);
    expect(replay.headers["idempotent-replayed"]).toBe("true");
    expect(replay.body).toEqual(first.body);
    expect(first.body).toMatchObject({ visitId, status: "en_sitio", ticketId: t.id, ticketStatus: "en_sitio" });
    const again = await request(app.getHttpServer())
      .post(`/api/v1/visits/${visitId}/checkin`)
      .send({ ...checkin, clientEventId: uuidv7() })
      .expect(409);
    expect(again.body.errors[0].code).toBe("already_done");
    const reused = await request(app.getHttpServer())
      .post(`/api/v1/visits/${visitId}/checkout`)
      .send({ clientEventId: checkin.clientEventId, at: new Date().toISOString() })
      .expect(409);
    expect(reused.body.errors[0].code).toBe("idempotency_key_reused");

    const beforeCheckout = new Date();
    const out = await request(app.getHttpServer())
      .post(`/api/v1/visits/${visitId}/checkout`)
      .send({ clientEventId: uuidv7(), at: new Date().toISOString(), summary: "TEST se cambió el cable" })
      .expect(200);
    expect(out.body).toMatchObject({ status: "hecha", ticketStatus: "en_proceso" });
    const row = await db.query.visits.findFirst({ where: eq(schema.visits.id, visitId) });
    expect(row?.slotId).toBeNull(); // N32: the slot row is gone and the capacity is offered again
    expect(await db.query.techSlots.findFirst({ where: eq(schema.techSlots.id, slotId) })).toBeUndefined();
    expect((await outboxPayloads(db, "mesa.agenda.cupos.v1", beforeCheckout)).length).toBeGreaterThan(0);
    expect(await outboxPayloads(db, "mesa.visita.checkin.v1", testStart, (p) => p["visitId"] === visitId)).toHaveLength(1);
    const checkout = await outboxPayloads(db, "mesa.visita.checkout.v1", testStart, (p) => p["visitId"] === visitId);
    expect(checkout[0]).toMatchObject({ summary: "TEST se cambió el cable", billableExtra: false, quota: { included: 2, used: 1 } });
  });

  it("V4 two included visits, the third is extra with its event; check-outs recompute used; the next month starts at zero; pre-sale never counts", async () => {
    const a = await account();
    const now = fromPanama(2027, 4, 8, 10, 0); // Thursday → Friday 9-Apr-2027
    const v1 = await book(a, now);
    expect(v1.quota).toMatchObject({ included: 2, committed: 1, available: 1 });
    const v2 = await book(a, now);
    expect(v2.quota).toMatchObject({ included: 2, committed: 2, available: 0 });
    const v3 = await book(a, now);
    expect(v3.billableExtra).toBe(true);
    const extra = await outboxPayloads(db, "mesa.visita_extra.requerida.v1", testStart, (p) => p["visitId"] === v3.visit.id);
    expect(extra).toHaveLength(1);
    expect(extra[0]).toMatchObject({ visitsUsed: 2, visitsIncluded: 2, accountId: a.accountId, contractId: a.contractId, period: "2027-04", ticketId: v3.ticketId });
    // A1: the requerida carries the ticket number and the visit waits for the automatic quote
    expect(extra[0]?.["ticketNumber"]).toMatch(/^TK-\d{4}-\d{4,}$/);
    expect((await db.query.visits.findFirst({ where: eq(schema.visits.id, v3.visit.id) }))?.extraQuoteStatus).toBe("pendiente");
    expect(v3.visit.extraQuote).toEqual({ status: "pendiente", number: null, validUntil: null });
    expect(v1.visit.extraQuote).toBeUndefined();

    const presale = await db.transaction((tx) =>
      agenda.reserve(tx, { kind: "preventa", visitRequestId: uuidv7(), leadId: uuidv7(), accountId: a.accountId, address: "TEST preventa", durationMin: 120 }, now),
    );
    expect(presale.ok).toBe(true);
    if (presale.ok) expect(quotaPeriod(presale.startAt)).toBe("2027-04");
    // The ERP account tab sends accountId, from and to together (visitsQuery)
    const range = (from: Date, to: Date) => `from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`;
    const april = await request(app.getHttpServer()).get(`/api/v1/visits?accountId=${a.accountId}&${range(fromPanama(2027, 4, 1), fromPanama(2027, 5, 1))}`).expect(200);
    expect(april.body.map((v: { id: string }) => v.id).sort()).toEqual([v1.visit.id, v2.visit.id, v3.visit.id, ...(presale.ok ? [presale.visitId] : [])].sort());
    expect(april.body.every((v: { accountId: string | null }) => v.accountId === a.accountId)).toBe(true);
    const mayList = await request(app.getHttpServer()).get(`/api/v1/visits?accountId=${a.accountId}&${range(fromPanama(2027, 5, 1), fromPanama(2027, 6, 1))}`).expect(200);
    expect(mayList.body).toEqual([]);
    for (const v of [v1, v2]) {
      await db.transaction((tx) => visits.checkin(tx, v.visit.id, { clientEventId: uuidv7(), at: new Date() }, desk));
      await db.transaction((tx) => visits.checkout(tx, v.visit.id, { clientEventId: uuidv7(), at: new Date() }, desk));
    }
    const aprilQuota = await db.transaction((tx) => visits.quotaOf(tx, a.accountId, "2027-04"));
    expect(aprilQuota).toMatchObject({ included: 2, used: 2, committed: 2, extra: 1, available: 0 });
    const may = await db.transaction((tx) => visits.quotaOf(tx, a.accountId, "2027-05"));
    expect(may).toMatchObject({ used: 0, committed: 0, available: 2 });
    const quota = await db.query.visitQuotas.findFirst({
      where: and(eq(schema.visitQuotas.accountId, a.accountId), eq(schema.visitQuotas.period, "2027-04")),
    });
    expect(quota).toMatchObject({ included: 2, used: 2, extraUsed: 0 }); // F6.3: recomputed from visits at check-out
    watchCase = { extraId: v3.visit.id, extraAt: v3.visit.scheduledAt, doneId: v1.visit.id };
  });

  it("V5 the missing check-in watch alerts once (dev endpoint), then ya_alertado; a checked-in visit is con_llegada; inside the grace nothing", async () => {
    const w = watchCase;
    if (!w) throw new Error("V4 must run first");
    const late = new Date(at(w.extraAt) + 16 * 60_000);
    const res = await request(app.getHttpServer()).post(`/api/v1/dev/visits/${w.extraId}/checkin-watch`).send({ at: late.toISOString() }).expect(200);
    expect(res.body).toEqual({ visitId: w.extraId, alerted: true, reason: "alertado" });
    expect(await db.transaction((tx) => visits.watch(tx, w.extraId, late))).toMatchObject({ alerted: false, reason: "ya_alertado" });
    expect(await db.transaction((tx) => visits.watch(tx, w.doneId, late))).toMatchObject({ alerted: false, reason: "con_llegada" });
    const sin = await outboxPayloads(db, "mesa.visita.sin_checkin.v1", testStart, (p) => p["visitId"] === w.extraId);
    expect(sin).toHaveLength(1);
    expect(sin[0]).toMatchObject({ simulated: true, graceMin: 15, kind: "soporte" });
    expect(await db.select({ id: schema.ticketEvents.id }).from(schema.ticketEvents).where(eq(schema.ticketEvents.dedupeKey, `watch:${w.extraId}`))).toHaveLength(1);

    const a = await account();
    const v = await book(a, fromPanama(2027, 1, 14, 16, 0));
    const soon = new Date(at(v.visit.scheduledAt) + 5 * 60_000);
    expect(await db.transaction((tx) => visits.watch(tx, v.visit.id, soon))).toMatchObject({ alerted: false, reason: "dentro_de_tolerancia" });
    await request(app.getHttpServer()).post(`/api/v1/dev/visits/${uuidv7()}/checkin-watch`).send({}).expect(404);
  });

  it("V6 the preventive run books once per period, remote without coverage, skips contracts started during the period; the endpoint books once", async () => {
    const withSite = await account();
    const remote = await account({ onsiteCoverage: false });
    const late = await account({ contractStart: fromPanama(2027, 6, 15, 10, 0) });
    const now = new Date();
    const r1 = await preventive.run("2027-06", now, { accountId: withSite.accountId });
    expect(r1).toMatchObject({ booked: 1, remoteOnly: 0 });
    const scheduled = new Date(r1.visits[0]!.scheduledAt);
    expect(scheduled >= fromPanama(2027, 6, 1) && scheduled < fromPanama(2027, 7, 1)).toBe(true);
    const t = await db.query.tickets.findFirst({ where: eq(schema.tickets.id, r1.visits[0]!.ticketId) });
    expect(t).toMatchObject({ kind: "mantenimiento", slaExempt: true, externalRef: `preventiva:${withSite.accountId}:2027-06`, notifyCustomer: false });
    const confirmed = await outboxPayloads(db, "mesa.visita.confirmada.v1", testStart, (p) => p["visitId"] === r1.visits[0]!.visitId);
    expect(confirmed[0]).toMatchObject({ kind: "preventiva", accountId: withSite.accountId });
    expect(await preventive.run("2027-06", now, { accountId: withSite.accountId })).toMatchObject({ booked: 0, skipped: { ya_existe: 1 } });

    const r2 = await preventive.run("2027-06", now, { accountId: remote.accountId });
    expect(r2).toMatchObject({ booked: 0, remoteOnly: 1 });
    const remoteTicket = await db.query.tickets.findFirst({ where: eq(schema.tickets.externalRef, `preventiva:${remote.accountId}:2027-06`) });
    expect(remoteTicket).toMatchObject({ kind: "mantenimiento", slaExempt: true, notifyCustomer: false });
    expect(remoteTicket?.subject).toMatch(/^Mantenimiento preventivo remoto/);
    expect(await db.select({ id: schema.visits.id }).from(schema.visits).where(eq(schema.visits.accountId, remote.accountId))).toHaveLength(0);

    expect(await preventive.run("2027-06", now, { accountId: late.accountId })).toMatchObject({ booked: 0, remoteOnly: 0, skipped: { cupo_agotado: 0, sin_cupo: 0, ya_existe: 0 } });
    expect(await db.query.tickets.findFirst({ where: eq(schema.tickets.externalRef, `preventiva:${late.accountId}:2027-06`) })).toBeUndefined();

    const viaHttp = await request(app.getHttpServer()).post("/api/v1/jobs/preventive-visits").send({ period: "2027-07", accountId: withSite.accountId }).expect(200);
    expect(viaHttp.body).toMatchObject({ period: "2027-07", booked: 1 });
    const twice = await request(app.getHttpServer()).post("/api/v1/jobs/preventive-visits").send({ period: "2027-07", accountId: withSite.accountId }).expect(200);
    expect(twice.body).toMatchObject({ booked: 0, skipped: { ya_existe: 1 } });
  });

  it("V7 technician scoping with AuthUser fixtures (the e-mail anchors the Keycloak user); V8 the dev user sees the default technician's visit", async () => {
    const a = await account();
    await request(app.getHttpServer()).post("/api/v1/technicians").send({ name: "TEST Técnico Dos", email: TEST_TECH_EMAIL }).expect(201);
    const taken = await request(app.getHttpServer()).post("/api/v1/technicians").send({ name: "TEST Técnico Tres", email: TEST_TECH_EMAIL }).expect(409);
    expect(taken.body.errors[0].code).toBe("email_taken");
    const other = await request(app.getHttpServer())
      .post("/api/v1/dev/visits/seed")
      .send({ technicianEmail: TEST_TECH_EMAIL, accountId: a.accountId, address: "TEST Calle 2, Bella Vista" })
      .expect(201);
    const mine = await request(app.getHttpServer()).post("/api/v1/dev/visits/seed").send({ accountId: a.accountId, address: "TEST Calle 3, Obarrio" }).expect(201);
    expect(mine.body.technicianId).toBe(defaultTech.id);
    const seededTicket = await db.query.tickets.findFirst({ where: eq(schema.tickets.id, mine.body.ticketId as string) });
    expect(seededTicket).toMatchObject({ subject: "TEST E2E visita", slaExempt: true, notifyCustomer: false });
    expect(await outboxPayloads(db, "mesa.visita.confirmada.v1", testStart, (p) => p["visitId"] === mine.body.visitId)).toHaveLength(0); // N39: no customer message

    const tecnico = { sub: uuidv7(), email: "tecnico@vijor.test", roles: ["tecnico" as const] };
    const resolved = await db.transaction((tx) => app.get(TechniciansService).resolve(tx, tecnico));
    expect(resolved?.id).toBe(defaultTech.id);
    expect((await db.query.technicians.findFirst({ where: eq(schema.technicians.id, defaultTech.id) }))?.keycloakUserId).toBe(tecnico.sub);
    const from = new Date(Date.now() - 86_400_000);
    const to = new Date(Date.now() + 30 * 86_400_000);
    const list = await db.transaction((tx) => visits.meVisits(tx, defaultTech.id, from, to));
    expect(list.some((v) => v.id === mine.body.visitId)).toBe(true);
    expect(list.some((v) => v.id === other.body.visitId)).toBe(false);
    await expect(db.transaction((tx) => visits.checkin(tx, other.body.visitId as string, { clientEventId: uuidv7(), at: new Date() }, tecnico))).rejects.toMatchObject({
      status: 403,
      response: { errors: [{ code: "not_your_visit" }] },
    });
    const stranger = { sub: uuidv7(), email: "nadie@vijor.test", roles: ["tecnico" as const] };
    await expect(db.transaction((tx) => visits.checkin(tx, mine.body.visitId as string, { clientEventId: uuidv7(), at: new Date() }, stranger))).rejects.toMatchObject({
      status: 403,
      response: { errors: [{ code: "not_technician" }] },
    });

    const me = await request(app.getHttpServer()).get("/api/v1/me/visits?from=" + encodeURIComponent(from.toISOString())).expect(200);
    expect(me.body.some((v: { id: string }) => v.id === mine.body.visitId)).toBe(true);
    expect(me.body.some((v: { id: string }) => v.id === other.body.visitId)).toBe(false);
    const meAccount = me.body.find((v: { id: string }) => v.id === mine.body.visitId);
    expect(meAccount.account).toMatchObject({ id: a.accountId, company: a.company });
    const who = await request(app.getHttpServer()).get("/api/v1/me").expect(200);
    expect(who.body.technician.id).toBe(defaultTech.id);
  });

  it("V9 photos: 415 for text, 413 over the limit, 503 without storage keys", async () => {
    const a = await account();
    const seeded = await request(app.getHttpServer()).post("/api/v1/dev/visits/seed").send({ accountId: a.accountId, address: "TEST Calle 4, Marbella" }).expect(201);
    const url = `/api/v1/visits/${seeded.body.visitId}/photos?clientEventId=${uuidv7()}`;
    const text = await request(app.getHttpServer()).post(url).set("content-type", "text/plain").send("hola").expect(415);
    expect(text.body.errors[0].code).toBe("unsupported_media_type");
    const big = await request(app.getHttpServer()).post(url).set("content-type", "image/png").send(Buffer.alloc(5_242_881)).expect(413);
    expect(big.body.errors[0].code).toBe("payload_too_large");
    if (!hasStorage) {
      const none = await request(app.getHttpServer()).post(url).set("content-type", "image/png").send(PNG_BYTES).expect(503);
      expect(none.body.errors[0].code).toBe("storage_unavailable");
    }
  });

  it.skipIf(!hasStorage)("V9 with storage keys a photo is stored in the fotos bucket (201), replayed identically and served back", async () => {
    const a = await account();
    const seeded = await request(app.getHttpServer()).post("/api/v1/dev/visits/seed").send({ accountId: a.accountId, address: "TEST Calle 5, Paitilla" }).expect(201);
    const visitId = seeded.body.visitId as string;
    const clientEventId = uuidv7();
    const url = `/api/v1/visits/${visitId}/photos?clientEventId=${clientEventId}`;
    const first = await request(app.getHttpServer()).post(url).set("content-type", "image/png").send(PNG_BYTES).expect(201);
    expect(first.body).toMatchObject({ visitId, photoId: expect.any(String) });
    const replay = await request(app.getHttpServer()).post(url).set("content-type", "image/png").send(PNG_BYTES).expect(201);
    expect(replay.headers["idempotent-replayed"]).toBe("true");
    expect(replay.body).toEqual(first.body);
    const photo = await db.query.visitPhotos.findFirst({ where: eq(schema.visitPhotos.clientEventId, clientEventId) });
    expect(photo).toMatchObject({ visitId, key: `visits/${visitId}/${clientEventId}.png`, contentType: "image/png", bytes: PNG_BYTES.length });
    const file = await request(app.getHttpServer()).get(`/api/v1/visits/${visitId}/photos/${first.body.photoId}`).expect(200);
    expect(file.headers["content-type"]).toContain("image/png");
    expect(file.headers["cache-control"]).toBe("private, max-age=300");
    expect(Buffer.isBuffer(file.body) && Buffer.compare(file.body, PNG_BYTES) === 0).toBe(true);
    const attached = await db.select().from(schema.ticketEvents).where(eq(schema.ticketEvents.ticketId, seeded.body.ticketId as string));
    expect(attached.filter((e) => e.kind === "adjunto")).toHaveLength(1);
  });

  it("V10 the device time is corrected with the send offset and stored with the raw times (N4)", async () => {
    const a = await account();
    const v = await book(a, fromPanama(2027, 1, 21, 16, 0));
    const base = Date.now();
    const receivedAt = new Date(base + 2 * 3_600_000);
    const deviceAt = new Date(base + 1 * 3_600_000);
    const sentAt = new Date(base + 90 * 60_000);
    await db.transaction((tx) => visits.checkin(tx, v.visit.id, { clientEventId: uuidv7(), at: deviceAt, sentAt }, desk, receivedAt));
    const row = await db.query.visits.findFirst({ where: eq(schema.visits.id, v.visit.id) });
    expect(row?.checkinAt?.getTime()).toBe(deviceAt.getTime() + 30 * 60_000);
    expect(row?.checkinDeviceAt?.getTime()).toBe(deviceAt.getTime());
    expect(row?.checkinReceivedAt?.getTime()).toBe(receivedAt.getTime());
    const event = await outboxPayloads(db, "mesa.visita.checkin.v1", testStart, (p) => p["visitId"] === v.visit.id);
    expect(event[0]).toMatchObject({ at: new Date(deviceAt.getTime() + 30 * 60_000).toISOString(), deviceAt: deviceAt.toISOString(), receivedAt: receivedAt.toISOString() });
  });

  it("V11 two accounts racing for the same first slot: one books it, the other retries once on the next free slot (F4.2.6)", async () => {
    const a = await account();
    const b = await account();
    const now = fromPanama(2027, 10, 14, 16, 0); // Thursday → Friday 15-Oct-2027 08:00 for the first booking
    const ta = await db.transaction((tx) => tickets.createManual(tx, { channel: "manual", subject: "TEST V11 carrera A", accountId: a.accountId, notifyCustomer: false }, desk));
    const tb = await db.transaction((tx) => tickets.createManual(tx, { channel: "manual", subject: "TEST V11 carrera B", accountId: b.accountId, notifyCustomer: false }, desk));
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = () => resolve();
    });
    let booked: () => void = () => undefined;
    const holding = new Promise<void>((resolve) => {
      booked = () => resolve();
    });
    // A keeps its slot row uncommitted while B, which saw the slot free, runs into the unique index
    // (technician, start): B's savepoint fails with 23505 once A commits and B retries on the next slot.
    const first = db.transaction(async (tx) => {
      try {
        return await visits.scheduleForTicket(tx, ta.id, { siteId: a.siteId, customerRequested: false }, desk, now);
      } finally {
        booked();
        await gate;
      }
    });
    await holding;
    const second = db.transaction((tx) => visits.scheduleForTicket(tx, tb.id, { siteId: b.siteId, customerRequested: false }, desk, now));
    await new Promise((resolve) => setTimeout(resolve, 500));
    release();
    const [ra, rb] = await Promise.all([first, second]);
    if (!ra.ok || !rb.ok) throw new Error("both bookings must succeed");
    expect(at(ra.result.visit.scheduledAt)).toBe(fromPanama(2027, 10, 15, 8, 0).getTime());
    expect(at(rb.result.visit.scheduledAt)).toBe(fromPanama(2027, 10, 15, 10, 0).getTime());
    const rows = await db.select({ id: schema.visits.id }).from(schema.visits).where(inArray(schema.visits.ticketId, [ta.id, tb.id]));
    expect(rows).toHaveLength(2);
  });

  it("V12 a check-out or no-show and a booking for the same ticket and month never deadlock (lock order visit → ticket → quota)", async () => {
    const cases = [
      { op: "checkout", thursday: fromPanama(2027, 12, 2, 16, 0) }, // → Friday 3-Dec-2027 08:00, then 10:00
      { op: "no_show", thursday: fromPanama(2027, 12, 16, 16, 0) }, // → Friday 17-Dec-2027 08:00, then 10:00
    ] as const;
    for (const { op, thursday } of cases) {
      const a = await account();
      const first = await book(a, thursday);
      if (op === "checkout") await db.transaction((tx) => visits.checkin(tx, first.visit.id, { clientEventId: uuidv7(), at: new Date() }, desk));
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = () => resolve();
      });
      let locked: () => void = () => undefined;
      const holding = new Promise<void>((resolve) => {
        locked = () => resolve();
      });
      // The booking holds the ticket row (its first lock) while the command starts. The command must wait for that row
      // before it locks the quota row, or the booking's quota lock closes a cycle and Postgres aborts one of them (40P01).
      const booking = db.transaction(async (tx) => {
        await tickets.lock(tx, first.ticketId);
        locked();
        await gate;
        return visits.scheduleForTicket(tx, first.ticketId, { siteId: a.siteId, customerRequested: false }, desk, thursday);
      });
      await holding;
      const command = db.transaction((tx) =>
        op === "checkout"
          ? visits.checkout(tx, first.visit.id, { clientEventId: uuidv7(), at: new Date() }, desk)
          : visits.noShow(tx, first.visit.id, { clientEventId: uuidv7(), at: new Date() }, desk),
      );
      await new Promise((resolve) => setTimeout(resolve, 500));
      release();
      const [booked, done] = await Promise.all([booking, command]);
      if (!booked.ok) throw new Error(booked.message);
      expect(at(booked.result.visit.scheduledAt)).toBe(at(first.visit.scheduledAt) + 2 * 3_600_000);
      expect(booked.result.billableExtra).toBe(false);
      expect(done.body).toMatchObject({ visitId: first.visit.id, status: op === "checkout" ? "hecha" : "no_show", ticketId: first.ticketId });
    }
  });

  it("V13 POST /visits/:id/cancel without a JSON body cancels the visit ({reason?} is optional)", async () => {
    const a = await account();
    const v = await book(a, fromPanama(2027, 12, 23, 16, 0));
    const cancelled = await request(app.getHttpServer()).post(`/api/v1/visits/${v.visit.id}/cancel`).expect(200);
    expect(cancelled.body).toMatchObject({ id: v.visit.id, status: "cancelada" });
    const timeline = await db.select().from(schema.ticketEvents).where(eq(schema.ticketEvents.ticketId, v.ticketId));
    expect(timeline.some((e) => e.kind === "visita" && e.body === "Visita cancelada")).toBe(true);
  });
});

// ── A1 (§5.4, §6.2 V-A1-1…7): the extra-visit quote loop, mesa side ─────────────────────────────

const money = (amount: string) => ({ amount, currency: "USD" as const });
let quoteSeq = 0;

/** An account with no included visit: its first booking is a billable extra visit. */
async function extraVisit(now: Date) {
  const a = await account({ visitsIncluded: 0 });
  const v = await book(a, now);
  expect(v.billableExtra).toBe(true);
  return { a, ...v };
}

function extraRef(a: TestAccount, v: { ticketId: string; visit: { id: string; scheduledAt: string } }) {
  return { accountId: a.accountId, ticketId: v.ticketId, visitId: v.visit.id, scheduledAt: v.visit.scheduledAt, visitsIncluded: 0 };
}

function quoteSent(a: TestAccount, v: { ticketId: string; visit: { id: string; scheduledAt: string } }, validUntil: Date) {
  quoteSeq++;
  return {
    quoteId: uuidv7(),
    number: `COT-2027-9${String(quoteSeq).padStart(3, "0")}`,
    leadId: uuidv7(),
    contact: { name: "TEST Ana Pérez", phone: a.whatsapp },
    lines: [{ code: "visita_adicional", description: "Visita adicional en sitio — ticket TEST", qty: 1, unitPrice: money("40.00"), lineTotal: money("40.00") }],
    subtotal: money("40.00"),
    discount: money("0.00"),
    itbms: money("2.80"),
    total: money("42.80"),
    monthlyTotal: money("0.00"),
    validUntil: validUntil.toISOString(),
    pdfKey: "cotizaciones/TEST.pdf",
    link: { url: "http://localhost:3100/cotizacion/test?token=x" },
    kind: "visita_extra" as const,
    extraVisit: extraRef(a, v),
  };
}

async function visitRow(id: string) {
  const row = await db.query.visits.findFirst({ where: eq(schema.visits.id, id) });
  if (!row) throw new Error("visit missing");
  return row;
}

describe("extra-visit quotes (A1 §5.4)", () => {
  it("V-A1-1 onExtraQuoteSent → enviada with number and deadline; V-A1-2 onExtraQuoteAccepted → aceptada", async () => {
    const now = fromPanama(2027, 6, 9, 10, 0); // Wednesday → Thursday 10-Jun-2027 08:00
    const x = await extraVisit(now);
    const deadline = new Date(at(x.visit.scheduledAt) - 2 * 3_600_000);
    const q = quoteSent(x.a, x, deadline);
    await db.transaction((tx) => visits.onExtraQuoteSent(tx, q, { correlationId: uuidv7(), causationId: uuidv7(), occurredAt: now.toISOString() }, now));
    let row = await visitRow(x.visit.id);
    expect(row).toMatchObject({ extraQuoteStatus: "enviada", extraQuoteId: q.quoteId, extraQuoteNumber: q.number });
    expect(row.extraQuoteValidUntil?.getTime()).toBe(deadline.getTime());
    const view = await request(app.getHttpServer()).get(`/api/v1/visits/${x.visit.id}`).expect(200);
    expect(view.body.extraQuote).toEqual({ status: "enviada", number: q.number, validUntil: deadline.toISOString() });
    const timeline = await db.select().from(schema.ticketEvents).where(eq(schema.ticketEvents.ticketId, x.ticketId));
    expect(timeline.some((e) => e.dedupeKey === `xq:${q.quoteId}:enviada` && e.body?.includes(q.number) && e.body.includes("$42.80"))).toBe(true);
    expect(timeline.some((e) => e.body === "Visita extra: la cotizamos al cliente")).toBe(true);

    const accepted = { quoteId: q.quoteId, leadId: q.leadId, acceptedAt: now.toISOString(), kind: "visita_extra" as const, accountId: x.a.accountId, extraVisit: q.extraVisit, total: money("42.80") };
    await db.transaction((tx) => visits.onExtraQuoteAccepted(tx, accepted, { correlationId: uuidv7(), causationId: uuidv7(), occurredAt: now.toISOString() }, now));
    row = await visitRow(x.visit.id);
    expect(row.extraQuoteStatus).toBe("aceptada");
    // an accepted visit is never expired by the deadline
    const r = await db.transaction((tx) => visits.expireExtraVisit(tx, x.visit.id, new Date(deadline.getTime() + 60_000)));
    expect(r?.expired).toBe(false);
  });

  it("V-A1-3 onExtraQuoteRejected on a confirmada visit → cancelada, deferred by the customer, anulada {reason rechazada}", async () => {
    const now = fromPanama(2027, 6, 16, 10, 0);
    const x = await extraVisit(now);
    const q = quoteSent(x.a, x, new Date(at(x.visit.scheduledAt) - 2 * 3_600_000));
    const m = { correlationId: uuidv7(), causationId: uuidv7(), occurredAt: now.toISOString() };
    await db.transaction((tx) => visits.onExtraQuoteSent(tx, q, m, now));
    const t0 = new Date();
    await db.transaction((tx) =>
      visits.onExtraQuoteRejected(
        tx,
        { quoteId: q.quoteId, number: q.number, accountId: x.a.accountId, ticketId: x.ticketId, visitId: x.visit.id, rejectedAt: now.toISOString(), reason: "TEST lo resolvimos" },
        m,
        now,
      ),
    );
    const row = await visitRow(x.visit.id);
    expect(row).toMatchObject({ status: "cancelada", extraQuoteStatus: "rechazada", slotId: null });
    const ticket = await db.query.tickets.findFirst({ where: eq(schema.tickets.id, x.ticketId) });
    expect(ticket?.slaState.onsiteDeferredByCustomer).toBe(true);
    const voided = await outboxPayloads(db, "mesa.visita_extra.anulada.v1", t0, (p) => p["visitId"] === x.visit.id);
    expect(voided).toHaveLength(1);
    expect(voided[0]).toMatchObject({ reason: "rechazada", quoteId: q.quoteId, accountId: x.a.accountId, ticketId: x.ticketId });
    expect(voided[0]?.["ticketNumber"]).toMatch(/^TK-/);
  });

  it("V-A1-4 dev expire of an enviada visit → cancelada, anulada {reason sin_aceptar}, deferred; a pendiente visit is never expired", async () => {
    const now = fromPanama(2027, 6, 23, 10, 0);
    const x = await extraVisit(now);
    const deadline = new Date(at(x.visit.scheduledAt) - 2 * 3_600_000);
    const q = quoteSent(x.a, x, deadline);
    await db.transaction((tx) => visits.onExtraQuoteSent(tx, q, { correlationId: uuidv7(), causationId: uuidv7(), occurredAt: now.toISOString() }, now));
    const t0 = new Date();
    const res = await request(app.getHttpServer()).post(`/api/v1/dev/visits/${x.visit.id}/extra-quote/expire`).send({}).expect(200);
    expect(res.body).toMatchObject({ id: x.visit.id, status: "cancelada", extraQuote: { status: "anulada", number: q.number } });
    const voided = await outboxPayloads(db, "mesa.visita_extra.anulada.v1", t0, (p) => p["visitId"] === x.visit.id);
    expect(voided).toHaveLength(1);
    expect(voided[0]).toMatchObject({ reason: "sin_aceptar", quoteId: q.quoteId });
    const ticket = await db.query.tickets.findFirst({ where: eq(schema.tickets.id, x.ticketId) });
    expect(ticket?.slaState.onsiteDeferredByCustomer).toBe(true);
    const timeline = await db.select().from(schema.ticketEvents).where(eq(schema.ticketEvents.ticketId, x.ticketId));
    expect(timeline.some((e) => e.dedupeKey === `xq:${x.visit.id}:sin_aceptar`)).toBe(true);

    const p = await extraVisit(fromPanama(2027, 6, 30, 10, 0));
    const r = await db.transaction((tx) => visits.expireExtraVisit(tx, p.visit.id, new Date(at(p.visit.scheduledAt) + 3_600_000)));
    expect(r?.expired).toBe(false);
    expect((await visitRow(p.visit.id)).status).toBe("confirmada");
    await request(app.getHttpServer()).post(`/api/v1/visits/${p.visit.id}/cancel`).send({ reason: "TEST limpieza" }).expect(200);
  });

  it("V-A1-5 a staff cancel → anulada {cancelada}; a no-show → anulada {no_show}; a non-extra visit cancelled → no anulada", async () => {
    const t0 = new Date();
    const c = await extraVisit(fromPanama(2027, 7, 7, 10, 0));
    await request(app.getHttpServer()).post(`/api/v1/visits/${c.visit.id}/cancel`).send({}).expect(200);
    expect(await outboxPayloads(db, "mesa.visita_extra.anulada.v1", t0, (p) => p["visitId"] === c.visit.id && p["reason"] === "cancelada")).toHaveLength(1);
    expect((await visitRow(c.visit.id)).extraQuoteStatus).toBe("anulada");

    const n = await extraVisit(fromPanama(2027, 7, 14, 10, 0));
    await db.transaction((tx) => visits.noShow(tx, n.visit.id, { clientEventId: uuidv7(), at: new Date(at(n.visit.scheduledAt) + 20 * 60_000) }, desk));
    expect(await outboxPayloads(db, "mesa.visita_extra.anulada.v1", t0, (p) => p["visitId"] === n.visit.id && p["reason"] === "no_show")).toHaveLength(1);
    expect((await visitRow(n.visit.id)).extraQuoteStatus).toBe("anulada");

    const a = await account();
    const plain = await book(a, fromPanama(2027, 7, 21, 10, 0));
    expect(plain.billableExtra).toBe(false);
    await request(app.getHttpServer()).post(`/api/v1/visits/${plain.visit.id}/cancel`).send({}).expect(200);
    expect(await outboxPayloads(db, "mesa.visita_extra.anulada.v1", t0, (p) => p["visitId"] === plain.visit.id)).toHaveLength(0);
  });

  it("V-A1-6 republish re-emits only future pendiente billable visits", async () => {
    const x = await extraVisit(fromPanama(2027, 8, 4, 10, 0)); // a future pendiente billable visit
    const sent = await extraVisit(fromPanama(2027, 8, 11, 10, 0));
    const q = quoteSent(sent.a, sent, new Date(at(sent.visit.scheduledAt) - 2 * 3_600_000));
    await db.transaction((tx) => visits.onExtraQuoteSent(tx, q, { correlationId: uuidv7(), causationId: uuidv7(), occurredAt: new Date().toISOString() }));
    const t0 = new Date();
    const res = await request(app.getHttpServer()).post("/api/v1/admin/extra-visits/republish").send({ visitId: x.visit.id }).expect(200);
    expect(res.body).toEqual({ emitted: 1 });
    const again = await request(app.getHttpServer()).post("/api/v1/admin/extra-visits/republish").send({ visitId: sent.visit.id }).expect(200);
    expect(again.body).toEqual({ emitted: 0 });
    const events = await outboxPayloads(db, "mesa.visita_extra.requerida.v1", t0, (p) => p["visitId"] === x.visit.id || p["visitId"] === sent.visit.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ visitId: x.visit.id, accountId: x.a.accountId, contractId: x.a.contractId, visitsIncluded: 0, visitsUsed: 0, period: "2027-08" });
    expect(events[0]?.["ticketNumber"]).toMatch(/^TK-/);
    // the period filter narrows the same way (the quoted visit of August is never re-emitted)
    const byPeriod = await request(app.getHttpServer()).post("/api/v1/admin/extra-visits/republish").send({ visitId: sent.visit.id, period: "2027-08" }).expect(200);
    expect(byPeriod.body).toEqual({ emitted: 0 });
    await request(app.getHttpServer()).post("/api/v1/admin/extra-visits/republish").send({ period: "13-2027" }).expect(400);
  });

  it("V-A1-7 the durable mesa-on-ventas includes the three ventas subjects", () => {
    const subjects = [...app.get(EventBus).subjects];
    for (const s of ["ventas.cotizacion.enviada.v1", "ventas.cotizacion.aceptada.v1", "ventas.visita_extra.rechazada.v1"]) expect(subjects).toContain(s);
  });
});
