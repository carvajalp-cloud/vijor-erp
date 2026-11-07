import type { INestApplication } from "@nestjs/common";
import { eq } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ReadModelService } from "../src/application/read-model.service.js";
import * as schema from "../src/infrastructure/db/index.js";

import { type MesaTestDb, TEST_COMPANY, bootMesa, cleanup, cleanupLeftovers, meta } from "./support.js";

/** §12.3 R1–R2: read models from clientes in any order, `last_event_at` guards, no revival of a cancelled contract, snapshots. */
let app: INestApplication;
let db: MesaTestDb;
let rm: ReadModelService;
const accounts: string[] = [];
const testStart = new Date();
const t = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000);

const contract = (accountId: string, contractId: string) => ({
  accountId,
  contractId,
  salesContractId: uuidv7(),
  kind: "soporte" as const,
  planCode: "negocio",
  users: 15,
  visitsIncluded: 2,
  slaPolicy: { responseMin: 120, onsiteNextBusinessDay: true },
  startAt: t(60 * 24).toISOString(),
  endAt: new Date(Date.now() + 365 * 86_400_000).toISOString(),
  autoRenew: true,
});
const account = (accountId: string, company: string) => ({
  accountId,
  company,
  ruc: "TEST-155",
  dv: "00",
  billingEmail: "test@vijor.test",
  whatsapp: "50769990123",
  contacts: [{ contactId: uuidv7(), name: "TEST Ana", phone: "50769990123", portalAccess: true, keycloakUserId: "kc-TEST", temporaryPassword: "TEST-secret" }],
  sites: [{ siteId: uuidv7(), name: "TEST Sede", address: "TEST Calle 1", onsiteCoverage: true }],
  keycloakUserIds: ["kc-TEST"],
});

const company = (name: string) => `${TEST_COMPANY} ${name}, S.A.`;

beforeAll(async () => {
  ({ app, db } = await bootMesa());
  await cleanupLeftovers(db);
  rm = app.get(ReadModelService);
});

afterAll(async () => {
  await cleanup(db, accounts, testStart);
  await app.close();
});

describe("read models (§12.3)", () => {
  it("R1 contrato.activado before cuenta.creada; older events never overwrite newer state; no revival; snapshots", async () => {
    const accountId = uuidv7();
    const contractId = uuidv7();
    accounts.push(accountId);
    await db.transaction((tx) => rm.applyContractActivated(tx, contract(accountId, contractId), meta(t(30))));
    await db.transaction((tx) => rm.applyAccountCreated(tx, account(accountId, company("Nueva")), meta(t(29))));
    const a = await db.query.accountRm.findFirst({ where: eq(schema.accountRm.accountId, accountId) });
    expect(a).toMatchObject({ company: company("Nueva"), status: "activo" });
    expect(JSON.stringify(a?.contacts)).not.toContain("TEST-secret");
    expect(JSON.stringify(a?.contacts)).not.toContain("kc-TEST");
    expect(await db.query.contractRm.findFirst({ where: eq(schema.contractRm.contractId, contractId) })).toMatchObject({ status: "activo", visitsIncluded: 2 });

    const stale = await db.transaction((tx) => rm.applyAccountCreated(tx, account(accountId, company("Vieja")), meta(t(60))));
    expect(stale.applied).toBe(false);
    expect((await db.query.accountRm.findFirst({ where: eq(schema.accountRm.accountId, accountId) }))?.company).toBe(company("Nueva"));

    await db.transaction((tx) =>
      rm.applyContractCancelled(
        tx,
        { accountId, contractId, kind: "soporte", cancelledAt: t(20).toISOString(), effectiveAt: t(20).toISOString(), withinGuarantee: false },
        meta(t(20)),
      ),
    );
    const revive = await db.transaction((tx) => rm.applyContractActivated(tx, contract(accountId, contractId), meta(t(10))));
    expect(revive.applied).toBe(false);
    expect((await db.query.contractRm.findFirst({ where: eq(schema.contractRm.contractId, contractId) }))?.status).toBe("cancelado");

    const second = uuidv7();
    const snapshot = await db.transaction((tx) =>
      rm.applyAccountUpdated(
        tx,
        {
          ...account(accountId, company("Renombrada")),
          status: "activo",
          contacts: [{ contactId: uuidv7(), name: "TEST Luis", phone: "50769990124", portalAccess: false }],
          contracts: [
            {
              contractId: second,
              salesContractId: uuidv7(),
              number: "CON-2026-9999",
              kind: "internet",
              planCode: "fibra",
              planName: "Fibra TEST",
              users: 0,
              visitsIncluded: 0,
              slaPolicy: { responseMin: 120, onsiteNextBusinessDay: true },
              sites: ["TEST Sede"],
              startAt: t(5).toISOString(),
              endAt: new Date(Date.now() + 365 * 86_400_000).toISOString(),
              status: "activo",
            },
          ],
          reason: "republish",
        },
        meta(t(5)),
      ),
    );
    expect(snapshot).toEqual({ applied: true, contracts: 1 });
    expect(await db.query.contractRm.findFirst({ where: eq(schema.contractRm.contractId, second) })).toMatchObject({
      kind: "internet",
      number: "CON-2026-9999",
      planName: "Fibra TEST",
      sites: ["TEST Sede"],
    });
    const renamed = await db.query.accountRm.findFirst({ where: eq(schema.accountRm.accountId, accountId) });
    expect(renamed?.company).toBe(company("Renombrada"));
    expect(renamed?.contacts.map((c) => c.name)).toEqual(["TEST Luis"]); // the snapshot replaces the contacts
    expect(await db.query.contractRm.findFirst({ where: eq(schema.contractRm.contractId, contractId) })).toMatchObject({ status: "cancelado" });
  });

  it("R3 a cancelled account that signs a new contract is active again (cuenta.actualizada reason contrato_nuevo); an older snapshot never undoes it", async () => {
    const accountId = uuidv7();
    const oldId = uuidv7();
    const newId = uuidv7();
    accounts.push(accountId);
    const snapshotContract = (contractId: string, status: "activo" | "cancelado", startMinutesAgo: number) => ({
      contractId,
      salesContractId: uuidv7(),
      number: `CON-TEST-${contractId.slice(-6)}`,
      kind: "soporte" as const,
      planCode: "negocio",
      planName: "Negocio",
      users: 15,
      visitsIncluded: 2,
      slaPolicy: { responseMin: 120, onsiteNextBusinessDay: true },
      sites: [], // ContratoActivado/snapshots carry site names only for internet contracts
      startAt: t(startMinutesAgo).toISOString(),
      endAt: new Date(Date.now() + 365 * 86_400_000).toISOString(),
      status,
      ...(status === "cancelado" ? { effectiveEndAt: t(40).toISOString() } : {}),
    });
    const snapshot = (status: "activo" | "cancelado", reason: "estado" | "contrato_nuevo", contracts: ReturnType<typeof snapshotContract>[]) => ({
      ...account(accountId, company("Regresa")),
      status,
      contacts: [{ contactId: uuidv7(), name: "TEST Rosa", phone: "50769990125", portalAccess: true }],
      contracts,
      reason,
    });
    await db.transaction((tx) => rm.applyContractActivated(tx, contract(accountId, oldId), meta(t(60))));
    await db.transaction((tx) => rm.applyAccountCreated(tx, account(accountId, company("Regresa")), meta(t(59))));
    await db.transaction((tx) => rm.applyAccountUpdated(tx, snapshot("cancelado", "estado", [snapshotContract(oldId, "cancelado", 60 * 24)]), meta(t(40))));
    expect((await db.query.accountRm.findFirst({ where: eq(schema.accountRm.accountId, accountId) }))?.status).toBe("cancelado");

    const back = await db.transaction((tx) =>
      rm.applyAccountUpdated(tx, snapshot("activo", "contrato_nuevo", [snapshotContract(oldId, "cancelado", 60 * 24), snapshotContract(newId, "activo", 30)]), meta(t(20))),
    );
    expect(back).toEqual({ applied: true, contracts: 2 });
    expect((await db.query.accountRm.findFirst({ where: eq(schema.accountRm.accountId, accountId) }))?.status).toBe("activo");
    expect(await db.query.contractRm.findFirst({ where: eq(schema.contractRm.contractId, newId) })).toMatchObject({ status: "activo", sites: [] });
    expect(await db.query.contractRm.findFirst({ where: eq(schema.contractRm.contractId, oldId) })).toMatchObject({ status: "cancelado" });
    expect((await db.transaction((tx) => rm.activeContract(tx, accountId, new Date())))?.contractId).toBe(newId);

    const replayed = await db.transaction((tx) => rm.applyAccountUpdated(tx, snapshot("cancelado", "estado", [snapshotContract(oldId, "cancelado", 60 * 24)]), meta(t(40))));
    expect(replayed.applied).toBe(false);
    expect((await db.query.accountRm.findFirst({ where: eq(schema.accountRm.accountId, accountId) }))?.status).toBe("activo");
  });

  it("R2 the visit quota of a fresh account: included 2, used 0", async () => {
    const accountId = uuidv7();
    accounts.push(accountId);
    await db.transaction((tx) => rm.applyContractActivated(tx, contract(accountId, uuidv7()), meta()));
    await db.transaction((tx) => rm.applyAccountCreated(tx, account(accountId, company("Cupo")), meta()));
    const res = await request(app.getHttpServer()).get(`/api/v1/accounts/${accountId}/visit-quota`).expect(200);
    expect(res.body).toMatchObject({ accountId, included: 2, used: 0, committed: 0, available: 2, extra: 0 });
    await request(app.getHttpServer()).get(`/api/v1/accounts/${uuidv7()}/visit-quota`).expect(404);
  });
});
