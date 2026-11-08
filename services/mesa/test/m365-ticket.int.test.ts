import type { INestApplication } from "@nestjs/common";
import type { MicrosoftUsuarioCambiado, PayloadOf } from "@vijor/events";
import { DEV_USER_HEADER, encodeDevUser } from "@vijor/service-kit";
import { eq } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { TicketsService } from "../src/application/tickets.service.js";
import * as schema from "../src/infrastructure/db/index.js";

import { type MesaTestDb, type TestAccount, bootMesa, cleanup, cleanupLeftovers, meta, outboxEnvelopes, outboxPayloads, seedAccount } from "./support.js";

/**
 * Phase 5 D12 / §5.2: `clientes.microsoft.usuario_cambiado` → one ticket in the single queue with the id
 * pre-allocated by clientes: `aplicado` → created and resolved (`aplicado_automatico`, SLA-exempt, no customer
 * notice); `fallido` → an open `media` ticket for the staff; a redelivery creates nothing.
 */
let app: INestApplication;
let db: MesaTestDb;
let tickets: TicketsService;
let acc: TestAccount;
const accounts: string[] = [];
const testStart = new Date();

function change(over: Partial<PayloadOf<typeof MicrosoftUsuarioCambiado>> = {}): PayloadOf<typeof MicrosoftUsuarioCambiado> {
  return {
    changeId: uuidv7(),
    ticketId: uuidv7(),
    accountId: acc.accountId,
    company: acc.company,
    action: "alta",
    status: "aplicado",
    userPrincipalName: "test.nuevo@test-mesa.onmicrosoft.com",
    displayName: "TEST Nuevo Usuario",
    requestedBy: { kind: "cliente", sub: "TEST-portal-user", name: "TEST Ana Portal", app: "portal" },
    licensedUsers: 4,
    enabledUsers: 4,
    at: new Date().toISOString(),
    simulated: true,
    ...over,
  };
}

beforeAll(async () => {
  ({ app, db } = await bootMesa());
  await cleanupLeftovers(db);
  tickets = app.get(TicketsService);
  acc = await seedAccount(app, db);
  accounts.push(acc.accountId);
});

afterAll(async () => {
  await cleanup(db, accounts, testStart);
  await app.close();
});

describe("Microsoft 365 change → ticket (D12)", () => {
  it("M1 aplicado: one ticket created already resolved with aplicado_automatico, SLA-exempt, no customer notice", async () => {
    const p = change();
    const m = meta();
    const r = await db.transaction((tx) => tickets.fromM365Change(tx, p, m));
    expect(r).toEqual({ action: "resolved", ticketId: p.ticketId });
    const t = await db.query.tickets.findFirst({ where: eq(schema.tickets.id, p.ticketId) });
    expect(t).toMatchObject({
      channel: "portal",
      kind: "solicitud",
      status: "resuelto",
      resolutionCode: "aplicado_automatico",
      customerSummary: "Cambio aplicado automáticamente en Microsoft 365.",
      slaExempt: true,
      notifyCustomer: false,
      accountId: acc.accountId,
      subject: "Microsoft 365: alta de test.nuevo@test-mesa.onmicrosoft.com",
      requesterName: "TEST Ana Portal",
      correlationId: m.correlationId,
    });
    expect(t?.resolvedAt?.toISOString()).toBe(p.at);
    const created = await outboxEnvelopes(db, "mesa.ticket.creado.v1", testStart, (x) => x["ticketId"] === p.ticketId);
    expect(created).toHaveLength(1);
    expect(created[0]?.correlationId).toBe(m.correlationId);
    expect(created[0]?.payload).toMatchObject({ channel: "portal", kind: "solicitud", notifyCustomer: false, slaExempt: true });
    const resolved = await outboxPayloads(db, "mesa.ticket.resuelto.v1", testStart, (x) => x["ticketId"] === p.ticketId);
    expect(resolved).toHaveLength(1);
    expect(resolved[0]).toMatchObject({ resolutionCode: "aplicado_automatico", notifyCustomer: false, slaExempt: true });
    const ev = await db.select().from(schema.ticketEvents).where(eq(schema.ticketEvents.ticketId, p.ticketId));
    expect(ev.find((e) => e.kind === "estado")?.body).toBe("Resolución: aplicado automáticamente");

    // the customer sees it in the portal as a resolved ticket, without internal wording
    const portalUser = encodeDevUser({ sub: "TEST-portal-user", roles: ["cliente"], accountId: acc.accountId, clientId: "portal" });
    const detail = await request(app.getHttpServer()).get(`/api/v1/portal/tickets/${p.ticketId}`).set(DEV_USER_HEADER, portalUser).expect(200);
    expect(detail.body).toMatchObject({ status: "resuelto", statusLabel: "Resuelto", customerSummary: "Cambio aplicado automáticamente en Microsoft 365." });
    expect(detail.body.events).toEqual([expect.objectContaining({ kind: "estado", body: "Estado: Nuevo → Resuelto" })]);
  });

  it("M2 a redelivered event (same ticketId) creates no second ticket and no second event", async () => {
    const p = change({ userPrincipalName: "test.dup@test-mesa.onmicrosoft.com" });
    expect((await db.transaction((tx) => tickets.fromM365Change(tx, p, meta()))).action).toBe("resolved");
    expect(await db.transaction((tx) => tickets.fromM365Change(tx, p, meta()))).toEqual({ action: "exists", ticketId: p.ticketId });
    const rows = await db.select().from(schema.tickets).where(eq(schema.tickets.subject, "Microsoft 365: alta de test.dup@test-mesa.onmicrosoft.com"));
    expect(rows).toHaveLength(1);
    expect(await outboxPayloads(db, "mesa.ticket.creado.v1", testStart, (x) => x["ticketId"] === p.ticketId)).toHaveLength(1);
    expect(await outboxPayloads(db, "mesa.ticket.resuelto.v1", testStart, (x) => x["ticketId"] === p.ticketId)).toHaveLength(1);
  });

  it("M3 fallido (staff baja from the ERP): an open media ticket, channel manual, internal note with the code, customer notified", async () => {
    const p = change({
      action: "baja",
      status: "fallido",
      errorCode: "graph_forbidden",
      userPrincipalName: "test.baja@test-mesa.onmicrosoft.com",
      displayName: "TEST Baja",
      requestedBy: { kind: "staff", sub: "TEST-staff", name: "TEST Coordinadora", app: "erp" },
    });
    const r = await db.transaction((tx) => tickets.fromM365Change(tx, p, meta()));
    expect(r).toEqual({ action: "created", ticketId: p.ticketId });
    const t = await db.query.tickets.findFirst({ where: eq(schema.tickets.id, p.ticketId) });
    expect(t).toMatchObject({
      channel: "manual",
      kind: "solicitud",
      priority: "media",
      status: "nuevo",
      slaExempt: false,
      notifyCustomer: true,
      customerWhatsapp: acc.whatsapp,
      resolutionCode: null,
      subject: "Microsoft 365: baja de test.baja@test-mesa.onmicrosoft.com",
    });
    const ev = await db.select().from(schema.ticketEvents).where(eq(schema.ticketEvents.ticketId, p.ticketId));
    expect(ev.find((e) => e.kind === "nota")?.body).toBe(
      "Microsoft 365 rechazó el cambio (código graph_forbidden). Revisa el usuario en el centro de administración.",
    );
    const created = await outboxPayloads(db, "mesa.ticket.creado.v1", testStart, (x) => x["ticketId"] === p.ticketId);
    expect(created[0]).toMatchObject({ channel: "manual", priority: "media", notifyCustomer: true });
    expect(await outboxPayloads(db, "mesa.ticket.resuelto.v1", testStart, (x) => x["ticketId"] === p.ticketId)).toHaveLength(0);
    // the internal note never reaches the customer's timeline
    const portalUser = encodeDevUser({ sub: "TEST-portal-user", roles: ["cliente"], accountId: acc.accountId, clientId: "portal" });
    const detail = await request(app.getHttpServer()).get(`/api/v1/portal/tickets/${p.ticketId}`).set(DEV_USER_HEADER, portalUser).expect(200);
    expect(JSON.stringify(detail.body)).not.toContain("graph_forbidden");
  });
});
