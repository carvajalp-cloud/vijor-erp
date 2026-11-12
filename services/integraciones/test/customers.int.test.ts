import { type IncomingMessage, type Server, type ServerResponse, createServer } from "node:http";
import type { AddressInfo } from "node:net";

import type { INestApplication } from "@nestjs/common";
import type { ContratoCancelado, CuentaActualizada, PayloadOf } from "@vijor/events";
import { LOGGER, type Logger } from "@vijor/service-kit";
import { eq } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CustomerSyncService } from "../src/application/customer-sync.service.js";
import * as schema from "../src/infrastructure/db/index.js";
import { RealNetopsClient } from "../src/infrastructure/real-netops.client.js";

import { COMPANY_PREFIX, type Db, RUN, accountCreated, cleanup, contractActivated, meta, silenceOutbox, startApp } from "./support.js";

/** CONTRACT §16 row "integraciones API": customer push (simulated + stub real client), hash dedupe, renewal, recompute, allow-list. */
const A = uuidv7();
const B = uuidv7();
const C = uuidv7();
const SITE_1 = uuidv7();
const SITE_2 = uuidv7();
const SUPPORT = uuidv7();
const INTERNET = uuidv7();
const DAY = 86_400_000;

let app: INestApplication;
let db: Db;
let sync: CustomerSyncService;
const http = () => request(app.getHttpServer());

const simBody = async (accountId: string) => {
  const r = await http().get(`/api/v1/dev/netops/customers/${accountId}`).expect(200);
  return r.body as { puts: number; hash: string; body: { status: string; services: { support: boolean; conecta: boolean }; sites: { externalId: string; conecta: boolean }[]; noticeContacts: Record<string, string>[] } };
};
const syncRow = async (accountId: string) => (await db.select().from(schema.customerSync).where(eq(schema.customerSync.accountId, accountId)))[0];

const cancelled = (accountId: string, contractId: string, effectiveAt: Date, withinGuarantee: boolean): PayloadOf<typeof ContratoCancelado> => ({
  accountId,
  contractId,
  kind: "internet",
  cancelledAt: new Date().toISOString(),
  effectiveAt: effectiveAt.toISOString(),
  withinGuarantee,
});

beforeAll(async () => {
  ({ app, db } = await startApp());
  sync = app.get(CustomerSyncService);
  await cleanup(db, [A, B, C]);
});

afterAll(async () => {
  await silenceOutbox(db);
  await cleanup(db, [A, B, C]);
  await app.close();
});

describe("clientes → account_rm → customer_sync → NetOps (simulated)", () => {
  it("cuenta.creada with temporaryPassword/keycloakUserIds → stored contacts carry only name, role, phone, email (m2)", async () => {
    await db.transaction((tx) => sync.applyAccountCreated(tx, accountCreated(A, `${COMPANY_PREFIX} Push ${RUN}, S.A.`, [{ siteId: SITE_1, name: "Sede principal" }, { siteId: SITE_2, name: "Bodega" }]), meta()));
    const [rm] = await db.select().from(schema.accountRm).where(eq(schema.accountRm.accountId, A));
    expect(rm?.contacts).toEqual([{ name: "Ana Pérez", role: "Gerente", phone: "+50760000001", email: "ana@cliente.test" }, { name: "Sin Rol", phone: "+50760000002" }]);
    expect(JSON.stringify(rm)).not.toContain("Temp-Secret");
    expect(JSON.stringify(rm)).not.toContain("kc-test-user");
  });

  it("contrato.activado (support + Conecta on Sede principal) → push → simulated NetOps has the snapshot", async () => {
    await db.transaction(async (tx) => {
      await sync.applyContract(tx, A, sync.activated(contractActivated(A, "soporte", undefined, SUPPORT)), meta());
      await sync.applyContract(tx, A, sync.activated(contractActivated(A, "internet", ["Sede principal"], INTERNET)), meta());
    });
    expect((await syncRow(A))?.status).toBe("pendiente");
    const r = await sync.pushPass(new Date());
    expect(r.sent).toBeGreaterThanOrEqual(1);
    const sim = await simBody(A);
    expect(sim.body).toMatchObject({ status: "activo", services: { support: true, conecta: true } });
    expect(sim.body.sites).toEqual([
      expect.objectContaining({ externalId: SITE_1, conecta: true }),
      expect.objectContaining({ externalId: SITE_2, conecta: false }),
    ]);
    expect(sim.body.noticeContacts.map((c) => c["name"])).toEqual([`${COMPANY_PREFIX} Push ${RUN}, S.A.`, "Ana Pérez"]);
    expect((await syncRow(A))?.status).toBe("enviado");
  });

  it("a republish with the same facts does not PUT again (hash)", async () => {
    const before = (await simBody(A)).puts;
    const [rm] = await db.select().from(schema.accountRm).where(eq(schema.accountRm.accountId, A));
    const snapshot: PayloadOf<typeof CuentaActualizada> = {
      accountId: A,
      company: rm!.company,
      ruc: rm!.ruc,
      dv: rm!.dv,
      billingEmail: `x+${RUN}@vijor.test`,
      whatsapp: rm!.whatsapp ?? "+50761120000",
      status: "activo",
      contacts: [
        { contactId: uuidv7(), name: "Ana Pérez", role: "Gerente", phone: "+50760000001", email: "ana@cliente.test", portalAccess: true },
        { contactId: uuidv7(), name: "Sin Rol", phone: "+50760000002", portalAccess: false },
      ],
      sites: rm!.sites.map((s) => ({ ...s, onsiteCoverage: true })),
      contracts: rm!.contracts.map((c) => ({
        contractId: c.contractId,
        salesContractId: uuidv7(),
        number: `C-${RUN}`,
        kind: c.kind,
        planCode: "p",
        planName: "Plan",
        users: 10,
        visitsIncluded: 1,
        slaPolicy: { responseMin: 120, onsiteNextBusinessDay: true },
        sites: c.sites,
        startAt: c.startAt,
        endAt: c.endAt,
        status: c.status,
      })),
      reason: "republish",
    };
    const r = await db.transaction((tx) => sync.applyAccountUpdated(tx, snapshot, meta()));
    expect(r.changed).toBe(false);
    await sync.pushPass(new Date());
    expect((await simBody(A)).puts).toBe(before);
  });

  it("contrato.renovado keeps the customer activo and the push dedupes", async () => {
    const r = await db.transaction((tx) => sync.applyContract(tx, A, sync.renewed({ accountId: A, contractId: SUPPORT, newEndAt: new Date(Date.now() + 720 * DAY).toISOString() }), meta()));
    expect(r.applied).toBe(true);
    await sync.pushPass(new Date());
    expect((await simBody(A)).body.status).toBe("activo");
  });

  it("internet cancelled outside the guarantee → conecta true until effectiveEndAt; recompute then pushes conecta false with no clientes event", async () => {
    const end = new Date(Date.now() + 10 * DAY);
    await db.transaction((tx) => sync.applyContract(tx, A, sync.cancelled(cancelled(A, INTERNET, end, false)), meta()));
    await sync.pushPass(new Date());
    expect((await simBody(A)).body.services.conecta).toBe(true);
    expect((await syncRow(A))?.recomputeAt?.toISOString()).toBe(end.toISOString());
    const later = new Date(end.getTime() + 60_000);
    const rc = await sync.recomputePass(later);
    expect(rc.changed).toBeGreaterThanOrEqual(1);
    await sync.pushPass(later);
    const sim = await simBody(A);
    expect(sim.body).toMatchObject({ status: "activo", services: { support: true, conecta: false } });
    expect(sim.body.sites.every((s) => !s.conecta)).toBe(true);
    expect((await syncRow(A))?.recomputeAt).toBeNull();
  });

  it("support cancelled inside the guarantee as well → the customer goes cancelado at once", async () => {
    await db.transaction((tx) => sync.applyContract(tx, A, sync.cancelled({ ...cancelled(A, SUPPORT, new Date(), true), kind: "soporte" }), meta()));
    await sync.pushPass(new Date(Date.now() + 11 * DAY));
    expect((await simBody(A)).body.status).toBe("cancelado");
  });

  it("contract events that arrive before their account are kept: nothing is pushed until cuenta.creada, whose first push carries the services and Conecta sites", async () => {
    const SITE_C = uuidv7();
    const r = await db.transaction(async (tx) => {
      const s = await sync.applyContract(tx, C, sync.activated(contractActivated(C, "soporte")), meta());
      await sync.applyContract(tx, C, sync.activated(contractActivated(C, "internet", ["Sede C"])), meta());
      return s;
    });
    expect(r).toMatchObject({ applied: true, reason: "cuenta_pendiente", changed: false });
    expect(await syncRow(C)).toBeUndefined();
    expect(await db.transaction((tx) => sync.account(tx, C))).toBeUndefined();
    await http().get(`/api/v1/dev/netops/customers/${C}`).expect(404);

    const created = await db.transaction((tx) => sync.applyAccountCreated(tx, accountCreated(C, `${COMPANY_PREFIX} Temprano ${RUN}, S.A.`, [{ siteId: SITE_C, name: "Sede C" }]), meta()));
    expect(created).toMatchObject({ applied: true, changed: true });
    const [rm] = await db.select().from(schema.accountRm).where(eq(schema.accountRm.accountId, C));
    expect(rm?.contracts).toHaveLength(2);
    expect(rm?.company).toBe(`${COMPANY_PREFIX} Temprano ${RUN}, S.A.`);
    await sync.pushPass(new Date());
    const sim = await simBody(C);
    expect(sim.puts).toBe(1);
    expect(sim.body).toMatchObject({ status: "activo", services: { support: true, conecta: true } });
    expect(sim.body.sites).toEqual([expect.objectContaining({ externalId: SITE_C, conecta: true })]);
  });

  it("an older cuenta.actualizada does not overwrite newer identity", async () => {
    await db.transaction((tx) => sync.applyAccountCreated(tx, accountCreated(B, `${COMPANY_PREFIX} Nueva ${RUN}, S.A.`, []), meta()));
    const old: PayloadOf<typeof CuentaActualizada> = {
      accountId: B,
      company: `${COMPANY_PREFIX} Vieja ${RUN}, S.A.`,
      ruc: "1",
      dv: "1",
      billingEmail: `b+${RUN}@vijor.test`,
      whatsapp: "+50761120000",
      status: "suspendido",
      contacts: [],
      sites: [],
      contracts: [],
      reason: "estado",
    };
    const r = await db.transaction((tx) => sync.applyAccountUpdated(tx, old, meta(new Date(Date.now() - DAY))));
    expect(r.applied).toBe(false);
    const [rm] = await db.select().from(schema.accountRm).where(eq(schema.accountRm.accountId, B));
    expect(rm).toMatchObject({ company: `${COMPANY_PREFIX} Nueva ${RUN}, S.A.`, status: "activo" });
  });

  it("POST /customers/:id/push really sends again; POST /admin/resync counts accounts; GET /customers lists", async () => {
    await sync.pushPass(new Date(Date.now() + 12 * DAY));
    const before = (await simBody(A)).puts;
    await http().post(`/api/v1/customers/${A}/push`).expect(200, { status: "pendiente" });
    await sync.pushPass(new Date(Date.now() + 12 * DAY));
    expect((await simBody(A)).puts).toBe(before + 1);
    await http().post(`/api/v1/customers/${uuidv7()}/push`).expect(404);
    const rs = await http().post("/api/v1/admin/resync").expect(200);
    expect(rs.body.accounts).toBeGreaterThanOrEqual(2);
    const list = await http().get("/api/v1/customers?limit=500").expect(200);
    expect((list.body as { accountId: string }[]).some((c) => c.accountId === A)).toBe(true);
  });
});

describe("the real client against a local stub server", () => {
  let server: Server;
  let answer = 200;
  let calls = 0;
  let mode: "ok" | "slow" = "ok";

  beforeAll(async () => {
    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      calls++;
      req.resume();
      req.on("end", () => {
        if (mode === "slow") {
          setTimeout(() => res.end("{}"), 1500);
          return;
        }
        res.statusCode = answer;
        res.end("{}");
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("200 → enviado; 503 → pendiente with backoff; 400 → error; timeout → pendiente", async () => {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const real = new CustomerSyncService(db, app.get<Logger>(LOGGER), new RealNetopsClient({ baseUrl: base, token: "stub-token", timeoutMs: 300 }));
    // Only B is due at the epoch: other rows of the shared dev DB are never claimed by these passes (now = epoch + 1 s).
    const only = async () => {
      await db.update(schema.customerSync).set({ status: "pendiente", pushedHash: null, nextAttemptAt: new Date(0), attempts: 0 }).where(eq(schema.customerSync.accountId, B));
    };
    const now = new Date(1000);

    await only();
    answer = 200;
    calls = 0;
    await real.pushPass(now);
    expect(calls).toBe(1);
    expect((await syncRow(B))?.status).toBe("enviado");

    await only();
    answer = 503;
    const t0 = Date.now();
    await real.pushPass(now);
    const r503 = await syncRow(B);
    expect(r503).toMatchObject({ status: "pendiente", attempts: 1, lastHttpStatus: 503 });
    const next = r503?.nextAttemptAt?.getTime() ?? 0;
    expect(next).toBeGreaterThanOrEqual(t0 + 59_000);
    expect(next).toBeLessThanOrEqual(Date.now() + 61_000);

    await only();
    answer = 400;
    await real.pushPass(now);
    expect(await syncRow(B)).toMatchObject({ status: "error", attempts: 1, lastHttpStatus: 400 });

    await only();
    mode = "slow";
    await real.pushPass(now);
    expect(await syncRow(B)).toMatchObject({ status: "pendiente", attempts: 1, lastHttpStatus: null });
    mode = "ok";
  });
});
