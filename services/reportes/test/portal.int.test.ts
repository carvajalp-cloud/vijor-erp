import "reflect-metadata";

import { StorageService } from "@vijor/service-kit";
import { and, eq } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import * as schema from "../src/infrastructure/db/index.js";

import { type Booted, asCustomer, bootRep, cleanup, pa, seedAccount } from "./support.js";

/**
 * Isolation (§16.2 MUST): two TEST accounts A/B; every portal endpoint with A's dev identity answers only A's rows;
 * B's ids → 404; the dev admin, a cliente without account, admin+cliente+account and a token of the ERP client → 403
 * solo_clientes; rows of tenant `otro` never appear.
 */
let b: Booted;
let A: string;
let B: string;
let reportA: string;
let reportB: string;
let otroReport: string;
const accounts: string[] = [];

async function generatedReport(accountId: string, period: string, tenantId?: string): Promise<string> {
  const id = uuidv7();
  await b.db.insert(schema.monthlyReports).values({
    id,
    tenantId: tenantId ?? b.env.TENANT_ID,
    accountId,
    period,
    status: "generado",
    dueAt: pa(2030, 12, 1, 8),
    nextAttemptAt: new Date(),
    publicToken: "b".repeat(48),
    tokenExpiresAt: pa(2031, 1, 15),
    correlationId: uuidv7(),
    pdfKey: `${accountId}/${period}/${id}.pdf`,
    generatedAt: pa(2030, 12, 1, 8),
  });
  return id;
}

function access(accountId: string, over: Partial<typeof schema.accessLog.$inferInsert> = {}) {
  return {
    id: `test-${uuidv7()}`,
    tenantId: b.env.TENANT_ID,
    accountId,
    at: new Date(),
    source: "consulta" as const,
    producer: "mesa",
    actorKind: "staff" as const,
    actorSub: "staff-1",
    actorName: "TEST Ana Pérez",
    app: "erp" as const,
    resource: "ticket",
    resourceLabel: "TK-2030-0001",
    action: "consulta" as const,
    ...over,
  };
}

beforeAll(async () => {
  b = await bootRep();
  A = (await seedAccount(b)).accountId;
  B = (await seedAccount(b)).accountId;
  accounts.push(A, B);
  reportA = await generatedReport(A, "2030-11");
  reportB = await generatedReport(B, "2030-11");
  otroReport = await generatedReport(A, "2030-10", "otro");
  await b.db.insert(schema.accessLog).values([
    access(A, { at: new Date(Date.now() - 3000) }),
    access(A, { at: new Date(Date.now() - 2000), source: "sesion_remota", producer: "integraciones", actorName: null, actorSub: "tecnico1", app: "api", resource: "equipos" }),
    access(A, { at: new Date(Date.now() - 1000), actorKind: "cliente", app: "portal", actorName: "TEST Cliente" }),
    access(A, { at: new Date(Date.now() - 500), actorKind: "sistema", actorSub: "enlace", actorName: "Enlace de descarga", app: "api", resource: "reporte", action: "descarga" }),
    access(A, { id: `otro-${uuidv7()}`, tenantId: "otro" }),
    access(B),
  ]);
});

// restoreMocks (vitest base config) undoes spies after each test
beforeEach(() => {
  vi.spyOn(b.app.get(StorageService), "get").mockResolvedValue(Buffer.from("%PDF-1.4 TEST portal"));
});

afterAll(async () => {
  if (b) {
    await cleanup(b.db, accounts, b.since);
    await b.app.close();
  }
});

const http = () => request(b.app.getHttpServer());

describe("portal isolation", () => {
  it("GET /portal/reports lists only the account's generated reports of the tenant", async () => {
    const res = await http().get("/api/v1/portal/reports").set(asCustomer(A)).expect(200);
    expect(res.body.map((r: { id: string }) => r.id)).toEqual([reportA]);
    expect(res.body[0]).toMatchObject({ period: "2030-11", periodLabel: "noviembre de 2030", status: "generado", late: false });
    expect(res.body.map((r: { id: string }) => r.id)).not.toContain(otroReport);
  });

  it("PDF of the own report 200; of B's or of another tenant → 404", async () => {
    const own = await http().get(`/api/v1/portal/reports/${reportA}/pdf`).set(asCustomer(A)).expect(200);
    expect(own.headers["content-type"]).toContain("application/pdf");
    await http().get(`/api/v1/portal/reports/${reportB}/pdf`).set(asCustomer(A)).expect(404);
    await http().get(`/api/v1/portal/reports/${otroReport}/pdf`).set(asCustomer(A)).expect(404);
    await http().get("/api/v1/portal/reports/no-es-un-id/pdf").set(asCustomer(A)).expect(404);
    // the customer's own download is recorded (DirectAccessSink, producer reportes)
    const rows = await b.db.select().from(schema.accessLog).where(and(eq(schema.accessLog.accountId, A), eq(schema.accessLog.resource, "reporte"), eq(schema.accessLog.producer, "reportes")));
    expect(rows.some((r) => r.actorKind === "cliente" && r.app === "portal" && r.action === "descarga")).toBe(true);
  });

  it("GET /portal/access-log: only A's rows of the tenant; quien filters; sistema only under todos; cursor pages", async () => {
    const todos = await http().get("/api/v1/portal/access-log").set(asCustomer(A)).expect(200);
    const ids: string[] = todos.body.items.map((i: { id: string }) => i.id);
    expect(ids.some((i) => i.startsWith("otro-"))).toBe(false);
    const rows = await b.db.select().from(schema.accessLog).where(eq(schema.accessLog.accountId, B));
    expect(ids).not.toContain(rows[0]?.id);
    expect(todos.body.items.some((i: { actor: { kind: string } }) => i.actor.kind === "sistema")).toBe(true);
    const vijor = await http().get("/api/v1/portal/access-log?quien=vijor").set(asCustomer(A)).expect(200);
    expect(vijor.body.items.every((i: { actor: { kind: string }; source: string }) => i.actor.kind === "staff" || i.source === "sesion_remota")).toBe(true);
    expect(vijor.body.items.some((i: { source: string; actor: { name: string } }) => i.source === "sesion_remota" && i.actor.name === "tecnico1")).toBe(true);
    const equipo = await http().get("/api/v1/portal/access-log?quien=equipo").set(asCustomer(A)).expect(200);
    expect(equipo.body.items.length).toBeGreaterThan(0);
    expect(equipo.body.items.every((i: { actor: { kind: string } }) => i.actor.kind === "cliente")).toBe(true);
    const p1 = await http().get("/api/v1/portal/access-log?limit=2").set(asCustomer(A)).expect(200);
    expect(p1.body.items).toHaveLength(2);
    expect(p1.body.nextCursor).toEqual(expect.any(String));
    const p2 = await http().get(`/api/v1/portal/access-log?limit=2&cursor=${p1.body.nextCursor}`).set(asCustomer(A)).expect(200);
    const both = [...p1.body.items, ...p2.body.items].map((i: { id: string }) => i.id);
    expect(new Set(both).size).toBe(both.length);
    await http().get("/api/v1/portal/access-log?quien=otros").set(asCustomer(A)).expect(400);
    const item = todos.body.items[0];
    expect(Object.keys(item).sort()).toEqual(["action", "actor", "at", "detail", "id", "resource", "resourceLabel", "source"]);
  });

  it("POST /portal/sessions records one portal_login per 10 minutes", async () => {
    await http().post("/api/v1/portal/sessions").set(asCustomer(A)).expect(204);
    await http().post("/api/v1/portal/sessions").set(asCustomer(A)).expect(204);
    const rows = await b.db.select().from(schema.accessLog).where(and(eq(schema.accessLog.accountId, A), eq(schema.accessLog.source, "portal_login")));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actorKind: "cliente", app: "portal", producer: "reportes" });
  });

  const PORTAL = ["/api/v1/portal/reports", `/api/v1/portal/reports/${uuidv7()}/pdf`, "/api/v1/portal/access-log"];

  it("dev admin without header, cliente without account, admin+cliente+account, clientId erp → 403 solo_clientes", async () => {
    const identities: Record<string, string>[] = [
      {},
      asCustomer(A, { noAccount: true }),
      asCustomer(A, { roles: ["admin", "cliente"] }),
      asCustomer(A, { roles: ["coordinador", "cliente"] }),
      asCustomer(A, { clientId: "erp" }),
    ];
    for (const h of identities) {
      for (const path of PORTAL) {
        const res = await http().get(path).set(h).expect(403);
        expect(res.body.errors?.[0]?.code ?? res.body.code).toBe("solo_clientes");
      }
      const s = await http().post("/api/v1/portal/sessions").set(h).expect(403);
      expect(s.body.errors?.[0]?.code).toBe("solo_clientes");
    }
  });

  it("staff: the account's reports and access log (recorded as bitacora by reportes itself)", async () => {
    const rep = await http().get(`/api/v1/accounts/${A}/reports`).expect(200);
    expect(rep.body.map((r: { id: string }) => r.id)).toEqual([reportA]);
    expect(rep.body[0]).toMatchObject({ attempts: 0, error: null, deliveredWhatsappAt: null, deliveryErrors: {} });
    const log = await http().get(`/api/v1/accounts/${A}/access-log?quien=todos`).expect(200);
    expect(log.body.items.length).toBeGreaterThan(0);
    // the interceptor records after the answer (fire and forget): poll briefly
    let recorded = false;
    for (let i = 0; i < 20 && !recorded; i++) {
      const rows = await b.db.select().from(schema.accessLog).where(and(eq(schema.accessLog.accountId, A), eq(schema.accessLog.resource, "bitacora")));
      recorded = rows.some((r) => r.actorKind === "staff" && r.producer === "reportes");
      if (!recorded) await new Promise((r) => setTimeout(r, 100));
    }
    expect(recorded).toBe(true);
    await http().get(`/api/v1/reports/${reportB}/pdf`).expect(200);
    await http().get(`/api/v1/reports/${otroReport}/pdf`).expect(404);
    const list = await http().get("/api/v1/reports?period=2030-11&status=generado").expect(200);
    const listed = list.body.map((r: { id: string }) => r.id);
    expect(listed).toEqual(expect.arrayContaining([reportA, reportB]));
    expect(listed).not.toContain(otroReport);
  });
});
