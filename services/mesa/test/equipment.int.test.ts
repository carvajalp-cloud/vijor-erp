import type { INestApplication } from "@nestjs/common";
import { eq } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { EquipmentService } from "../src/application/equipment.service.js";
import { LOCK_EQUIPMENT, xactLock } from "../src/application/support.js";
import * as schema from "../src/infrastructure/db/index.js";

import { type MesaTestDb, type TestAccount, bootMesa, cleanup, cleanupLeftovers, meta, outboxPayloads, seedAccount } from "./support.js";

/** §12.3 E1–E4: manual register through the ledger, duplicate serial, retire; RMM sync by asset → serial → hostname; types; lock order. */
let app: INestApplication;
let db: MesaTestDb;
let equipment: EquipmentService;
let acc: TestAccount;
const testStart = new Date();

beforeAll(async () => {
  ({ app, db } = await bootMesa());
  await cleanupLeftovers(db);
  equipment = app.get(EquipmentService);
  acc = await seedAccount(app, db);
});

afterAll(async () => {
  await cleanup(db, [acc.accountId], testStart);
  await app.close();
});

describe("equipment (§12.3)", () => {
  it("E1 a manual POST replayed with one clientEventId writes one row and one event; duplicate serial; retire", async () => {
    const clientEventId = uuidv7();
    const body = { clientEventId, type: "router", hostname: "TEST-router-principal", serial: "TEST-RT-001", siteId: acc.siteId };
    const first = await request(app.getHttpServer()).post(`/api/v1/accounts/${acc.accountId}/equipment`).send(body).expect(201);
    const replay = await request(app.getHttpServer()).post(`/api/v1/accounts/${acc.accountId}/equipment`).send(body).expect(201);
    expect(replay.headers["idempotent-replayed"]).toBe("true");
    expect(replay.body).toEqual(first.body);
    expect(first.body).toMatchObject({ source: "manual", status: "activo", serial: "TEST-RT-001" });
    const rows = await db.select().from(schema.equipment).where(eq(schema.equipment.accountId, acc.accountId));
    expect(rows).toHaveLength(1);
    const events = await outboxPayloads(db, "mesa.equipo.inventariado.v1", testStart, (p) => p["accountId"] === acc.accountId);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ source: "manual" });

    const dup = await request(app.getHttpServer())
      .post(`/api/v1/accounts/${acc.accountId}/equipment`)
      .send({ type: "router", hostname: "TEST-otro", serial: "test rt 001" })
      .expect(409);
    expect(dup.body.errors[0].code).toBe("duplicate_serial");
    await request(app.getHttpServer())
      .post(`/api/v1/accounts/${acc.accountId}/equipment`)
      .send({ ...body, hostname: "TEST-otro-nombre" })
      .expect(201); // same clientEventId → the stored response, not a new row
    const reused = await request(app.getHttpServer())
      .patch(`/api/v1/equipment/${first.body.id}`)
      .send({ clientEventId, status: "retirado" })
      .expect(409);
    expect(reused.body.errors[0].code).toBe("idempotency_key_reused");

    const retired = await request(app.getHttpServer()).patch(`/api/v1/equipment/${first.body.id}`).send({ status: "retirado" }).expect(200);
    expect(retired.body.status).toBe("retirado");
    const after = await outboxPayloads(db, "mesa.equipo.inventariado.v1", testStart, (p) => p["accountId"] === acc.accountId);
    expect(after).toHaveLength(2);
    const list = await request(app.getHttpServer()).get(`/api/v1/accounts/${acc.accountId}/equipment`).expect(200);
    expect(list.body.map((e: { status: string }) => e.status)).toEqual(["retirado"]);
  });

  it("E2 the RMM sync links a manual row by serial, inserts new agents and marks absent ones desconocido", async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/accounts/${acc.accountId}/equipment`)
      .send({ type: "computadora", hostname: "TEST-PC-RECEPCION", serial: "TEST-SN-77" })
      .expect(201);
    const snapshot = (items: { rmmAgentId: string; hostname: string; serial?: string }[]) => ({
      accountId: acc.accountId,
      syncedAt: new Date().toISOString(),
      source: "simulado" as const,
      equipment: items.map((i) => ({ agentId: uuidv7(), status: "online" as const, lastSeenAt: new Date().toISOString(), ...i })),
    });
    const r1 = await db.transaction((tx) =>
      equipment.syncFromRmm(
        tx,
        snapshot([
          { rmmAgentId: "TEST-agent-1", hostname: "TEST-PC-RECEPCION", serial: "test sn 77" },
          { rmmAgentId: "TEST-agent-2", hostname: "TEST-PC-CONTABILIDAD" },
        ]),
        meta(),
      ),
    );
    expect(r1.changed).toBe(2);
    const rows = await db.select().from(schema.equipment).where(eq(schema.equipment.accountId, acc.accountId));
    const linked = rows.find((e) => e.hostname === "TEST-PC-RECEPCION");
    expect(linked).toMatchObject({ assetId: "TEST-agent-1", source: "rmm", status: "activo" });
    expect(rows.find((e) => e.assetId === "TEST-agent-2")).toMatchObject({ source: "rmm", type: "computadora" });
    const rmmEvent = await outboxPayloads(db, "mesa.equipo.inventariado.v1", testStart, (p) => p["accountId"] === acc.accountId && p["source"] === "rmm");
    expect(rmmEvent).toHaveLength(1);

    const same = await db.transaction((tx) =>
      equipment.syncFromRmm(
        tx,
        snapshot([
          { rmmAgentId: "TEST-agent-1", hostname: "TEST-PC-RECEPCION", serial: "test sn 77" },
          { rmmAgentId: "TEST-agent-2", hostname: "TEST-PC-CONTABILIDAD" },
        ]),
        meta(),
      ),
    );
    expect(same.changed).toBe(0);

    const r3 = await db.transaction((tx) => equipment.syncFromRmm(tx, snapshot([{ rmmAgentId: "TEST-agent-1", hostname: "TEST-PC-RECEPCION" }]), meta()));
    expect(r3.changed).toBe(1);
    const gone = await db.query.equipment.findFirst({ where: eq(schema.equipment.assetId, "TEST-agent-2") });
    expect(gone?.status).toBe("desconocido");
  });

  type Item = { rmmAgentId: string; hostname: string; type?: "computadora" | "servidor"; os?: string };
  const inventory = (items: Item[]) => ({
    accountId: acc.accountId,
    syncedAt: new Date().toISOString(),
    source: "simulado" as const,
    equipment: items.map((i) => ({ agentId: uuidv7(), status: "online" as const, lastSeenAt: new Date().toISOString(), ...i })),
  });
  const laptop: Item = { rmmAgentId: "TEST-agent-lap", hostname: "TEST-LAP-CONTA", type: "computadora" };

  it("E3 a linked or updated row keeps the type a person chose; the RMM type only fills the rows the sync inserts (F8.4)", async () => {
    const lap = await request(app.getHttpServer())
      .post(`/api/v1/accounts/${acc.accountId}/equipment`)
      .send({ type: "laptop", hostname: "TEST-LAP-CONTA" })
      .expect(201);
    // linked by hostname: the RMM's coarse "computadora" never replaces the registered laptop
    await db.transaction((tx) => equipment.syncFromRmm(tx, inventory([laptop]), meta()));
    expect(await db.query.equipment.findFirst({ where: eq(schema.equipment.id, lap.body.id as string) })).toMatchObject({
      assetId: "TEST-agent-lap",
      source: "rmm",
      type: "laptop",
    });

    // a row the sync inserts takes the RMM type; a staff correction survives the next snapshot that changes the row
    const pc: Item = { rmmAgentId: "TEST-agent-ger", hostname: "TEST-PC-GERENCIA", type: "computadora" };
    await db.transaction((tx) => equipment.syncFromRmm(tx, inventory([laptop, pc]), meta()));
    const ger = await db.query.equipment.findFirst({ where: eq(schema.equipment.assetId, "TEST-agent-ger") });
    if (!ger) throw new Error("the sync did not insert TEST-agent-ger");
    expect(ger).toMatchObject({ source: "rmm", type: "computadora" });
    await request(app.getHttpServer()).patch(`/api/v1/equipment/${ger.id}`).send({ type: "laptop" }).expect(200);
    const r = await db.transaction((tx) => equipment.syncFromRmm(tx, inventory([laptop, { ...pc, os: "TEST Windows 11 Pro" }]), meta()));
    expect(r.changed).toBe(1);
    expect(await db.query.equipment.findFirst({ where: eq(schema.equipment.id, ger.id) })).toMatchObject({ type: "laptop", os: "TEST Windows 11 Pro" });
    expect(await db.query.equipment.findFirst({ where: eq(schema.equipment.id, lap.body.id as string) })).toMatchObject({ type: "laptop" });
  });

  it("E4 a PATCH and an inventory snapshot of the same account never deadlock (lock 7302 before the row, C13)", async () => {
    const ger = await db.query.equipment.findFirst({ where: eq(schema.equipment.assetId, "TEST-agent-ger") });
    if (!ger) throw new Error("E3 must run first");
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = () => resolve();
    });
    let locked: () => void = () => undefined;
    const holding = new Promise<void>((resolve) => {
      locked = () => resolve();
    });
    // The snapshot holds 7302 of the account (its first lock) while the PATCH starts. The PATCH must wait for 7302
    // before it locks the row, or the snapshot's update of that row closes a cycle and Postgres aborts one (40P01).
    const sync = db.transaction(async (tx) => {
      await xactLock(tx, LOCK_EQUIPMENT, acc.accountId);
      locked();
      await gate;
      return equipment.syncFromRmm(tx, inventory([laptop, { rmmAgentId: "TEST-agent-ger", hostname: "TEST-PC-GERENCIA", os: "TEST Windows 11 Enterprise" }]), meta());
    });
    await holding;
    const patch = db.transaction((tx) => equipment.update(tx, ger.id, { note: "TEST nota E4" }, undefined));
    await new Promise((resolve) => setTimeout(resolve, 500));
    release();
    const [synced, patched] = await Promise.all([sync, patch]);
    expect(synced.changed).toBe(1);
    expect(patched.body).toMatchObject({ id: ger.id, note: "TEST nota E4", os: "TEST Windows 11 Enterprise", type: "laptop" });
  });
});
