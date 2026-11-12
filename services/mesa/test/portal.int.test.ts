import type { INestApplication } from "@nestjs/common";
import { DEV_USER_HEADER, type DevUser, encodeDevUser } from "@vijor/service-kit";
import { and, eq } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import * as schema from "../src/infrastructure/db/index.js";

import { type MesaTestDb, type TestAccount, bootMesa, cleanup, cleanupLeftovers, outboxPayloads, seedAccount } from "./support.js";

/**
 * Phase 5 §16.2 (mesa): portal tickets and equipment scoped to the token's account (isolation MUST), the
 * customer timeline, create/reply through the ticket machinery, the cross-account / cross-ticket ledger
 * checks, staff resolve without `aplicado_automatico`, and `mesa.consulta.registrada` on the staff reads.
 */
let app: INestApplication;
let db: MesaTestDb;
let A: TestAccount;
let B: TestAccount;
const accounts: string[] = [];
const testStart = new Date();
const hasStorage = Boolean(process.env["S3_ACCESS_KEY"] && process.env["S3_SECRET_KEY"]);
const PNG_BYTES = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

let ticketA: { id: string; number: string; clientRequestId: string };
let ticketB: { id: string; number: string };
let otherTenantTicket: string;

const http = () => request(app.getHttpServer());
const customerOf = (accountId: string, extra: Partial<DevUser> = {}): string =>
  encodeDevUser({
    sub: `TEST-portal-${accountId.slice(-8)}`,
    name: "TEST Ana Portal",
    email: "ana.portal@vijor.test",
    roles: ["cliente"],
    accountId,
    clientId: "portal",
    ...extra,
  });
const asA = () => customerOf(A.accountId);
const asB = () => customerOf(B.accountId);

/** Access rows are written after the answer (interceptor, `void`): poll the outbox for a while. */
async function accessRows(match: (p: Record<string, unknown>) => boolean, want = 1): Promise<Record<string, unknown>[]> {
  let rows: Record<string, unknown>[] = [];
  for (let i = 0; i < 50; i++) {
    rows = await outboxPayloads(db, "mesa.consulta.registrada.v1", testStart, match);
    if (rows.length >= want) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  return rows;
}

async function createPortalTicket(as: string, subject: string, extra: Record<string, unknown> = {}) {
  const clientRequestId = uuidv7();
  const res = await http()
    .post("/api/v1/portal/tickets")
    .set(DEV_USER_HEADER, as)
    .send({ clientRequestId, subject, description: `${subject}: detalle del cliente`, ...extra })
    .expect(201);
  return { id: res.body.id as string, number: res.body.number as string, clientRequestId, body: res.body as Record<string, unknown> };
}

beforeAll(async () => {
  ({ app, db } = await bootMesa());
  await cleanupLeftovers(db);
  A = await seedAccount(app, db);
  B = await seedAccount(app, db);
  accounts.push(A.accountId, B.accountId);
  ticketA = await createPortalTicket(asA(), "TEST portal la impresora no imprime");
  ticketB = await createPortalTicket(asB(), "TEST portal ticket de B");
  // a row of another tenant on A's account: never returned to the portal
  const other = await http().post("/api/v1/tickets").send({ subject: "TEST portal otro tenant", accountId: A.accountId }).expect(201);
  otherTenantTicket = other.body.id as string;
  await db.update(schema.tickets).set({ tenantId: "otro" }).where(eq(schema.tickets.id, otherTenantTicket));
  const eq_ = (accountId: string, hostname: string, status: "activo" | "retirado" | "desconocido", tenantId = "vijor") => ({
    accountId,
    siteId: accountId === A.accountId ? A.siteId : B.siteId,
    type: "computadora" as const,
    hostname,
    hostnameNorm: hostname.toLowerCase(),
    status,
    source: "manual" as const,
    tenantId,
    createdBy: "test",
    updatedBy: "test",
  });
  await db
    .insert(schema.equipment)
    .values([
      eq_(A.accountId, "TEST-PC-A1", "activo"),
      // Phase 8: an old RMM row is retired history and never reaches the portal
      { ...eq_(A.accountId, "TEST-PC-A5-RMM", "retirado"), source: "rmm" as const },
      { ...eq_(A.accountId, "TEST-AP-A2", "desconocido"), type: "ap" as const },
      eq_(A.accountId, "TEST-PC-A3-RETIRADA", "retirado"),
      eq_(A.accountId, "TEST-PC-A4-OTRO", "activo", "otro"),
      eq_(B.accountId, "TEST-PC-B1", "activo"),
    ]);
});

afterAll(async () => {
  await cleanup(db, accounts, testStart);
  await app.close();
});

describe("portal isolation (§16.2 MUST)", () => {
  const forbidden: [string, () => string | undefined][] = [
    ["dev admin without header", () => undefined],
    ["cliente without accountId", () => encodeDevUser({ sub: "TEST-sin-cuenta", roles: ["cliente"], clientId: "portal" })],
    ["admin + cliente + accountId", () => customerOf(A.accountId, { roles: ["admin", "cliente"] })],
    ["coordinador + cliente + accountId", () => customerOf(A.accountId, { roles: ["coordinador", "cliente"] })],
    ["dev header with clientId erp", () => customerOf(A.accountId, { clientId: "erp" })],
  ];

  it.each(forbidden)("P1 %s → 403 solo_clientes on every portal endpoint", async (_name, who) => {
    const h = who();
    // built one at a time: a supertest request binds the (non-listening) server when it is created
    const calls = [
      () => http().get("/api/v1/portal/tickets"),
      () => http().get(`/api/v1/portal/tickets/${ticketA.id}`),
      () => http().post("/api/v1/portal/tickets").send({ clientRequestId: uuidv7(), subject: "TEST no debe crearse" }),
      () => http().post(`/api/v1/portal/tickets/${ticketA.id}/messages`).send({ clientRequestId: uuidv7(), body: "TEST no debe guardarse" }),
      () => http().get("/api/v1/portal/equipment"),
    ];
    for (const make of calls) {
      const call = make();
      const res = await (h ? call.set(DEV_USER_HEADER, h) : call).expect(403);
      expect(res.body.errors[0].code).toBe("solo_clientes");
      expect(res.body.detail).toBe("Esta sección es solo para clientes");
    }
    const leaked = await db.select().from(schema.tickets).where(eq(schema.tickets.subject, "TEST no debe crearse"));
    expect(leaked).toHaveLength(0);
  });

  it("P2 the list and the detail return only the account's rows of this tenant; foreign ids are 404", async () => {
    const listA = await http().get("/api/v1/portal/tickets").set(DEV_USER_HEADER, asA()).expect(200);
    const idsA = (listA.body as { id: string }[]).map((t) => t.id);
    expect(idsA).toContain(ticketA.id);
    expect(idsA).not.toContain(ticketB.id);
    expect(idsA).not.toContain(otherTenantTicket);
    const listB = await http().get("/api/v1/portal/tickets?estado=todos").set(DEV_USER_HEADER, asB()).expect(200);
    expect((listB.body as { id: string }[]).map((t) => t.id)).toEqual([ticketB.id]);

    for (const id of [ticketB.id, otherTenantTicket, uuidv7()]) {
      const res = await http().get(`/api/v1/portal/tickets/${id}`).set(DEV_USER_HEADER, asA()).expect(404);
      expect(res.body.errors[0].code).toBe("no_encontrado");
      expect(res.body.detail).toBe("No encontramos este ticket.");
    }
    const reply = await http()
      .post(`/api/v1/portal/tickets/${ticketB.id}/messages`)
      .set(DEV_USER_HEADER, asA())
      .send({ clientRequestId: uuidv7(), body: "TEST intento ajeno" })
      .expect(404);
    expect(reply.body.errors[0].code).toBe("no_encontrado");
    const foreign = await db.select().from(schema.ticketEvents).where(eq(schema.ticketEvents.body, "TEST intento ajeno"));
    expect(foreign).toHaveLength(0);
  });

  it("P3 equipment: the account's items except retired ones and other tenants, with labels and site", async () => {
    const res = await http().get("/api/v1/portal/equipment").set(DEV_USER_HEADER, asA()).expect(200);
    const items = res.body as { hostname: string; typeLabel: string; siteName: string | null; source: string }[];
    expect(items.map((e) => e.hostname).sort()).toEqual(["TEST-AP-A2", "TEST-PC-A1"]);
    expect(items.find((e) => e.hostname === "TEST-AP-A2")).toMatchObject({ typeLabel: "Punto de acceso", siteName: "TEST Sede principal" });
    const pc = items.find((e) => e.hostname === "TEST-PC-A1");
    expect(pc).toMatchObject({ typeLabel: "Computadora", source: "manual" });
    // Phase 8: no live RMM state in the portal (the technical view is NetOps')
    expect(pc).not.toHaveProperty("assetId");
    expect(pc).not.toHaveProperty("lastSeenAt");
    const b = await http().get("/api/v1/portal/equipment").set(DEV_USER_HEADER, asB()).expect(200);
    expect((b.body as { hostname: string }[]).map((e) => e.hostname)).toEqual(["TEST-PC-B1"]);
  });
});

describe("portal tickets (F2, D6)", () => {
  it("P4 a portal ticket goes through the queue: channel portal, account WhatsApp, customer message first, ticket.creado", async () => {
    const t = await db.query.tickets.findFirst({ where: eq(schema.tickets.id, ticketA.id) });
    expect(t).toMatchObject({
      channel: "portal",
      accountId: A.accountId,
      customerWhatsapp: A.whatsapp,
      notifyCustomer: true,
      requesterName: "TEST Ana Portal",
      requesterEmail: "ana.portal@vijor.test",
      status: "nuevo",
      createdBy: `TEST-portal-${A.accountId.slice(-8)}`,
    });
    expect(t?.classification).toMatchObject({ auto: true });
    expect(ticketA.number).toMatch(/^TK-\d{4}-\d{4,}$/);
    const first = await db.select().from(schema.ticketEvents).where(eq(schema.ticketEvents.ticketId, ticketA.id));
    expect(first.find((e) => e.kind === "mensaje")).toMatchObject({
      direction: "in",
      authorKind: "cliente",
      body: "TEST portal la impresora no imprime: detalle del cliente",
      dedupeKey: `portal:${ticketA.clientRequestId}`,
    });
    const created = await outboxPayloads(db, "mesa.ticket.creado.v1", testStart, (p) => p["ticketId"] === ticketA.id);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ channel: "portal", notifyCustomer: true, customerWhatsapp: A.whatsapp, accountId: A.accountId });
    const detail = await http().get(`/api/v1/portal/tickets/${ticketA.id}`).set(DEV_USER_HEADER, asA()).expect(200);
    expect(detail.body).toMatchObject({ id: ticketA.id, number: ticketA.number, status: "nuevo", statusLabel: "Nuevo", site: null, visits: [] });
    expect(detail.body).not.toHaveProperty("sla");
    expect(detail.body).not.toHaveProperty("assignee");
  });

  it("P5 ledger: a replay answers the stored ticket; another account or another ticket with the same id → 409 conflicto_idempotencia", async () => {
    const replay = await http()
      .post("/api/v1/portal/tickets")
      .set(DEV_USER_HEADER, asA())
      .send({ clientRequestId: ticketA.clientRequestId, subject: "TEST portal la impresora no imprime" })
      .expect(201);
    expect(replay.headers["idempotent-replayed"]).toBe("true");
    expect(replay.body.id).toBe(ticketA.id);
    const same = await db.select().from(schema.tickets).where(eq(schema.tickets.subject, "TEST portal la impresora no imprime"));
    expect(same).toHaveLength(1);

    const cross = await http()
      .post("/api/v1/portal/tickets")
      .set(DEV_USER_HEADER, asB())
      .send({ clientRequestId: ticketA.clientRequestId, subject: "TEST portal replay ajeno" })
      .expect(409);
    expect(cross.body.errors[0].code).toBe("conflicto_idempotencia");

    const badSite = await http()
      .post("/api/v1/portal/tickets")
      .set(DEV_USER_HEADER, asA())
      .send({ clientRequestId: uuidv7(), subject: "TEST portal sede ajena", siteId: B.siteId })
      .expect(400);
    expect(badSite.body.errors[0].code).toBe("site_not_in_account");

    // a reply's clientRequestId reused on another ticket of the same account
    const second = await createPortalTicket(asA(), "TEST portal segundo ticket", { siteId: A.siteId });
    expect(second.body["site"]).toEqual({ name: "TEST Sede principal" });
    const msgId = uuidv7();
    const msg = await http().post(`/api/v1/portal/tickets/${ticketA.id}/messages`).set(DEV_USER_HEADER, asA()).send({ clientRequestId: msgId, body: "TEST mensaje uno" }).expect(201);
    const again = await http().post(`/api/v1/portal/tickets/${ticketA.id}/messages`).set(DEV_USER_HEADER, asA()).send({ clientRequestId: msgId, body: "TEST mensaje uno" }).expect(201);
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect(again.body).toEqual(msg.body);
    const other = await http().post(`/api/v1/portal/tickets/${second.id}/messages`).set(DEV_USER_HEADER, asA()).send({ clientRequestId: msgId, body: "TEST mensaje uno" }).expect(409);
    expect(other.body.errors[0].code).toBe("conflicto_idempotencia");
    const crossMsg = await http().post(`/api/v1/portal/tickets/${ticketB.id}/messages`).set(DEV_USER_HEADER, asB()).send({ clientRequestId: msgId, body: "TEST mensaje uno" }).expect(409);
    expect(crossMsg.body.errors[0].code).toBe("conflicto_idempotencia");
    const stored = await db.select().from(schema.ticketEvents).where(eq(schema.ticketEvents.body, "TEST mensaje uno"));
    expect(stored).toHaveLength(1);
  });

  it("P6 the customer timeline shows messages and status changes, never notes, system lines or SLA", async () => {
    const id = ticketA.id;
    await http().post(`/api/v1/tickets/${id}/events`).send({ kind: "nota", body: "TEST nota interna secreta" }).expect(201);
    await http().post(`/api/v1/tickets/${id}/status`).send({ status: "en_proceso" }).expect(200);
    await http().post(`/api/v1/tickets/${id}/events`).send({ kind: "mensaje", body: "TEST ya lo estamos revisando" }).expect(201);
    const res = await http().get(`/api/v1/portal/tickets/${id}`).set(DEV_USER_HEADER, asA()).expect(200);
    const events = res.body.events as { kind: string; direction: string | null; body: string }[];
    expect(events.every((e) => e.kind === "mensaje" || e.kind === "estado")).toBe(true);
    expect(events.find((e) => e.kind === "estado")?.body).toBe("Estado: Nuevo → En proceso");
    expect(events.find((e) => e.direction === "out")?.body).toBe("TEST ya lo estamos revisando");
    expect(events.filter((e) => e.direction === "in").map((e) => e.body)).toContain("TEST mensaje uno");
    expect(JSON.stringify(res.body)).not.toContain("TEST nota interna secreta");
    expect(JSON.stringify(res.body)).not.toContain("Ticket creado");
    expect(res.body.statusLabel).toBe("En proceso");
    const open = await http().get("/api/v1/portal/tickets?estado=abiertos").set(DEV_USER_HEADER, asA()).expect(200);
    expect((open.body as { id: string }[]).map((t) => t.id)).toContain(id);
  });

  it("P7 a reply resumes a paused ticket (mensaje_cliente, no ack); a resolved ticket refuses replies (409 ticket_closed)", async () => {
    const id = ticketA.id;
    await http().post(`/api/v1/tickets/${id}/status`).send({ status: "esperando_cliente" }).expect(200);
    const res = await http().post(`/api/v1/portal/tickets/${id}/messages`).set(DEV_USER_HEADER, asA()).send({ clientRequestId: uuidv7(), body: "TEST ya reinicié la impresora" }).expect(201);
    expect(res.body).toMatchObject({ kind: "mensaje", direction: "in", authorName: "TEST Ana Portal", body: "TEST ya reinicié la impresora" });
    const t = await db.query.tickets.findFirst({ where: eq(schema.tickets.id, id) });
    expect(t?.status).toBe("en_proceso");
    expect(t?.pausedSince).toBeNull();
    const upd = await outboxPayloads(db, "mesa.ticket.actualizado.v1", testStart, (p) => p["ticketId"] === id && p["eventRef"] === res.body.id);
    expect(upd).toHaveLength(1);
    expect(upd[0]).toMatchObject({ change: "mensaje_cliente", ackCustomer: false, previousStatus: "esperando_cliente", status: "en_proceso" });
    expect(typeof upd[0]?.["withinBusinessHours"]).toBe("boolean");

    await http().post(`/api/v1/tickets/${id}/resolve`).send({ resolutionCode: "resuelto_remoto", customerSummary: "TEST se reinstaló el controlador" }).expect(200);
    const closed = await http().post(`/api/v1/portal/tickets/${id}/messages`).set(DEV_USER_HEADER, asA()).send({ clientRequestId: uuidv7(), body: "TEST sigue fallando" }).expect(409);
    expect(closed.body.errors[0].code).toBe("ticket_closed");
    expect(closed.body.detail).toBe("Este ticket ya está resuelto. Si el problema sigue, abre uno nuevo.");
    const resolved = await http().get("/api/v1/portal/tickets?estado=resueltos").set(DEV_USER_HEADER, asA()).expect(200);
    expect(resolved.body).toEqual(expect.arrayContaining([expect.objectContaining({ id, status: "resuelto", statusLabel: "Resuelto" })]));
    const detail = await http().get(`/api/v1/portal/tickets/${id}`).set(DEV_USER_HEADER, asA()).expect(200);
    expect(detail.body).toMatchObject({ customerSummary: "TEST se reinstaló el controlador" });
    expect(JSON.stringify(detail.body)).not.toContain("resuelto_remoto");
  });

  it("P8 staff can never resolve with aplicado_automatico (400)", async () => {
    const res = await http().post(`/api/v1/tickets/${ticketB.id}/resolve`).send({ resolutionCode: "aplicado_automatico" }).expect(400);
    expect(JSON.stringify(res.body)).toContain("resolutionCode");
    const t = await db.query.tickets.findFirst({ where: eq(schema.tickets.id, ticketB.id) });
    expect(t?.status).toBe("nuevo");
  });
});

describe("access log (D15, §5.2)", () => {
  it("P9 staff reads of an account's tickets emit mesa.consulta.registrada once per 10 minutes; unfiltered lists record nothing", async () => {
    await http().get(`/api/v1/tickets/${ticketB.id}`).expect(200);
    await http().get(`/api/v1/tickets/${ticketB.id}`).expect(200);
    const rows = await accessRows((p) => p["resource"] === "ticket" && p["resourceId"] === ticketB.id && (p["actor"] as { kind: string }).kind === "staff");
    await new Promise((r) => setTimeout(r, 300));
    const again = await accessRows((p) => p["resource"] === "ticket" && p["resourceId"] === ticketB.id && (p["actor"] as { kind: string }).kind === "staff");
    expect(rows).toHaveLength(1);
    expect(again).toHaveLength(1);
    expect(rows[0]).toMatchObject({ accountId: B.accountId, resourceLabel: ticketB.number, action: "consulta", actor: { kind: "staff", sub: "dev", app: "api" } });

    await http().get(`/api/v1/tickets?accountId=${B.accountId}`).expect(200);
    expect(await accessRows((p) => p["resource"] === "tickets" && p["accountId"] === B.accountId && (p["actor"] as { kind: string }).kind === "staff")).toHaveLength(1);
    await http().get(`/api/v1/visits?accountId=${B.accountId}`).expect(200);
    expect(await accessRows((p) => p["resource"] === "visitas" && p["accountId"] === B.accountId && (p["actor"] as { kind: string }).kind === "staff")).toHaveLength(1);
    await http().get(`/api/v1/accounts/${B.accountId}/equipment`).expect(200);
    expect(await accessRows((p) => p["resource"] === "equipos" && p["accountId"] === B.accountId && (p["actor"] as { kind: string }).kind === "staff")).toHaveLength(1);
    await http().get(`/api/v1/accounts/${B.accountId}/visit-quota`).expect(200);
    await http().get(`/api/v1/sla-breaches?accountId=${B.accountId}`).expect(200);
    expect(await accessRows((p) => p["resource"] === "sla" && p["accountId"] === B.accountId && (p["actor"] as { kind: string }).kind === "staff")).toHaveLength(1);
  });

  it("P10 the customer's own portal reads are logged as cliente/portal", async () => {
    await http().get("/api/v1/portal/equipment").set(DEV_USER_HEADER, asB()).expect(200);
    const rows = await accessRows((p) => p["resource"] === "equipos" && p["accountId"] === B.accountId && (p["actor"] as { kind: string }).kind === "cliente");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actor: { kind: "cliente", app: "portal", name: "TEST Ana Portal", email: "ana.portal@vijor.test" }, action: "consulta" });
    await http().get(`/api/v1/portal/tickets/${ticketB.id}`).set(DEV_USER_HEADER, asB()).expect(200);
    const detail = await accessRows((p) => p["resource"] === "ticket" && p["resourceId"] === ticketB.id && (p["actor"] as { kind: string }).kind === "cliente");
    expect(detail[0]).toMatchObject({ resourceLabel: ticketB.number });
  });

  it("P11 a visit read is logged (visita) and, with storage, a photo download too (descarga)", async () => {
    const seeded = await http().post("/api/v1/dev/visits/seed").send({ accountId: B.accountId, address: "TEST Calle 9, Bella Vista" }).expect(201);
    const visitId = seeded.body.visitId as string;
    await http().get(`/api/v1/visits/${visitId}`).expect(200);
    const rows = await accessRows((p) => p["resource"] === "visita" && p["resourceId"] === visitId && p["action"] === "consulta");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ accountId: B.accountId });
    if (!hasStorage) return;
    const up = await http().post(`/api/v1/visits/${visitId}/photos?clientEventId=${uuidv7()}`).set("content-type", "image/png").send(PNG_BYTES).expect(201);
    await http().get(`/api/v1/visits/${visitId}/photos/${up.body.photoId as string}`).expect(200);
    const photo = await accessRows((p) => p["resource"] === "visita" && p["resourceId"] === visitId && p["action"] === "descarga");
    expect(photo).toHaveLength(1);
  });

  it("P12 the ledger rows of the portal target the account", async () => {
    const rows = await db
      .select()
      .from(schema.clientCommands)
      .where(and(eq(schema.clientCommands.clientEventId, ticketA.clientRequestId), eq(schema.clientCommands.op, "portal_ticket")));
    expect(rows[0]).toMatchObject({ targetId: A.accountId, statusCode: 201 });
  });
});
