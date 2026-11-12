import type { INestApplication } from "@nestjs/common";
import { and, eq, ne, sql } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { EquipmentService } from "../src/application/equipment.service.js";
import { LOCK_EQUIPMENT, xactLock } from "../src/application/support.js";
import * as schema from "../src/infrastructure/db/index.js";

import { type MesaTestDb, type TestAccount, bootMesa, cleanup, cleanupLeftovers, outboxPayloads, seedAccount } from "./support.js";

/**
 * §12.3 E1, E4 + Phase 8 (D13, B3): manual register through the ledger, duplicate serial, retire; the RMM sync is gone,
 * old `source rmm` rows are history (retired by the migration) and never block a manual registration of the same
 * serial; reactivating a retired row whose serial is now held answers 409; lock order of two writers.
 */
let app: INestApplication;
let db: MesaTestDb;
let equipment: EquipmentService;
let acc: TestAccount;
const testStart = new Date();

const http = () => request(app.getHttpServer());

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

describe("equipment (§12.3, Phase 8)", () => {
  it("E1 a manual POST replayed with one clientEventId writes one row and one event; duplicate serial; retire", async () => {
    const clientEventId = uuidv7();
    const body = { clientEventId, type: "router", hostname: "TEST-router-principal", serial: "TEST-RT-001", siteId: acc.siteId };
    const first = await http().post(`/api/v1/accounts/${acc.accountId}/equipment`).send(body).expect(201);
    const replay = await http().post(`/api/v1/accounts/${acc.accountId}/equipment`).send(body).expect(201);
    expect(replay.headers["idempotent-replayed"]).toBe("true");
    expect(replay.body).toEqual(first.body);
    expect(first.body).toMatchObject({ source: "manual", status: "activo", serial: "TEST-RT-001" });
    // Phase 8: the view has no RMM fields any more
    expect(first.body).not.toHaveProperty("assetId");
    expect(first.body).not.toHaveProperty("lastSeenAt");
    const rows = await db.select().from(schema.equipment).where(eq(schema.equipment.accountId, acc.accountId));
    expect(rows).toHaveLength(1);
    const events = await outboxPayloads(db, "mesa.equipo.inventariado.v1", testStart, (p) => p["accountId"] === acc.accountId);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ source: "manual" });
    const item = (events[0]!["equipment"] as Record<string, unknown>[])[0]!;
    expect(item).not.toHaveProperty("assetId");
    expect(item).not.toHaveProperty("lastSeenAt");

    const dup = await http().post(`/api/v1/accounts/${acc.accountId}/equipment`).send({ type: "router", hostname: "TEST-otro", serial: "test rt 001" }).expect(409);
    expect(dup.body.errors[0].code).toBe("duplicate_serial");
    await http()
      .post(`/api/v1/accounts/${acc.accountId}/equipment`)
      .send({ ...body, hostname: "TEST-otro-nombre" })
      .expect(201); // same clientEventId → the stored response, not a new row
    const reused = await http().patch(`/api/v1/equipment/${first.body.id}`).send({ clientEventId, status: "retirado" }).expect(409);
    expect(reused.body.errors[0].code).toBe("idempotency_key_reused");

    const retired = await http().patch(`/api/v1/equipment/${first.body.id}`).send({ status: "retirado" }).expect(200);
    expect(retired.body.status).toBe("retirado");
    const after = await outboxPayloads(db, "mesa.equipo.inventariado.v1", testStart, (p) => p["accountId"] === acc.accountId);
    expect(after).toHaveLength(2);
    const list = await http().get(`/api/v1/accounts/${acc.accountId}/equipment`).expect(200);
    expect(list.body.map((e: { status: string }) => e.status)).toEqual(["retirado"]);
  });

  it("E2 a retired RMM row (history) never blocks the manual registration of the same serial → 201 (B3)", async () => {
    // What the Phase-8 migration leaves: an old RMM-synced row, retired, still holding its serial value.
    const [rmm] = await db
      .insert(schema.equipment)
      .values({
        accountId: acc.accountId,
        type: "computadora",
        hostname: "TEST-PC-RMM-VIEJA",
        hostnameNorm: "test-pc-rmm-vieja",
        serial: "TEST-SN-RMM-1",
        serialNorm: "TESTSNRMM1",
        status: "retirado",
        source: "rmm",
        note: "Inventario técnico trasladado a Vijor NetOps (Fase 8).",
        createdBy: "rmm",
        updatedBy: "fase8",
      })
      .returning();
    const manual = await http()
      .post(`/api/v1/accounts/${acc.accountId}/equipment`)
      .send({ type: "laptop", hostname: "TEST-LAP-RECEPCION", serial: "test sn rmm 1" })
      .expect(201);
    expect(manual.body).toMatchObject({ source: "manual", status: "activo", type: "laptop" });
    // the same holds for the RMM source filter (history stays readable)
    const history = await http().get(`/api/v1/equipment?accountId=${acc.accountId}&source=rmm`).expect(200);
    expect((history.body as { id: string; status: string }[]).map((e) => [e.id, e.status])).toEqual([[rmm!.id, "retirado"]]);

    // E3 reactivating the retired row while its serial belongs to an active row → 409 duplicate_serial
    const back = await http().patch(`/api/v1/equipment/${rmm!.id}`).send({ status: "activo" }).expect(409);
    expect(back.body.errors[0].code).toBe("duplicate_serial");
    // a retired manual row comes back when nobody holds its serial
    const solo = await http().post(`/api/v1/accounts/${acc.accountId}/equipment`).send({ type: "ups", hostname: "TEST-UPS-1", serial: "TEST-UPS-SN" }).expect(201);
    await http().patch(`/api/v1/equipment/${solo.body.id}`).send({ status: "retirado" }).expect(200);
    await http().patch(`/api/v1/equipment/${solo.body.id}`).send({ status: "activo" }).expect(200);
  });

  it("E3 the migration retired every RMM row and the serial index skips retired rows", async () => {
    const live = await db
      .select({ id: schema.equipment.id })
      .from(schema.equipment)
      .where(and(eq(schema.equipment.source, "rmm"), ne(schema.equipment.status, "retirado"), ne(schema.equipment.accountId, acc.accountId)));
    expect(live).toHaveLength(0);
    const idx = await db.execute(sql`select indexdef from pg_indexes where tablename = 'equipment' and indexname = 'equipment_serial_uq'`);
    expect(String(idx.rows[0]?.["indexdef"])).toMatch(/serial_norm IS NOT NULL\) AND \(status <> 'retirado'/);
    const asset = await db.execute(sql`select count(*)::int as n from pg_indexes where tablename = 'equipment' and indexname = 'equipment_asset_uq'`);
    expect(asset.rows[0]?.["n"]).toBe(0);
    const cols = await db.execute(
      sql`select column_name from information_schema.columns where table_name = 'equipment' and column_name in ('asset_id', 'last_seen_at')`,
    );
    expect(cols.rows).toHaveLength(0);
  });

  it("E4 two writers of the same account never deadlock (lock 7302 before the row, C13)", async () => {
    const pc = await http().post(`/api/v1/accounts/${acc.accountId}/equipment`).send({ type: "computadora", hostname: "TEST-PC-GERENCIA" }).expect(201);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = () => resolve();
    });
    let locked: () => void = () => undefined;
    const holding = new Promise<void>((resolve) => {
      locked = () => resolve();
    });
    // The first writer holds 7302 of the account and then updates the row; the PATCH must wait for 7302 before it
    // locks the row, or the two close a cycle and Postgres aborts one (40P01).
    const first = db.transaction(async (tx) => {
      await xactLock(tx, LOCK_EQUIPMENT, acc.accountId);
      locked();
      await gate;
      return equipment.update(tx, pc.body.id as string, { os: "TEST Windows 11 Enterprise" }, undefined);
    });
    await holding;
    const patch = db.transaction((tx) => equipment.update(tx, pc.body.id as string, { note: "TEST nota E4" }, undefined));
    await new Promise((resolve) => setTimeout(resolve, 500));
    release();
    const [a, b] = await Promise.all([first, patch]);
    expect(a.body).toMatchObject({ os: "TEST Windows 11 Enterprise" });
    expect(b.body).toMatchObject({ id: pc.body.id, note: "TEST nota E4", os: "TEST Windows 11 Enterprise", type: "computadora" });
  });
});
