import "reflect-metadata";

import type { INestApplication } from "@nestjs/common";
import { DB, type Database, DEV_USER_HEADER, bootstrapService, encodeDevUser, loadEnv } from "@vijor/service-kit";
import { eq, inArray, like } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { panamaDate } from "../src/domain/renewals.js";
import * as schema from "../src/infrastructure/db/index.js";

/** Phase 8: renewals per account — create, 60-day window, contact mark, renew (closes and opens), close, roles. */
process.env["SERVICE_NAME"] ??= "clientes";
process.env["ENV_NAME"] = "test";
process.env["AUTH_DISABLED"] = "true";
process.env["KEYCLOAK_ADMIN_MODE"] = "simulated";
delete process.env["REDIS_URL"];
process.env["DATABASE_URL"] ??= "postgresql://clientes:clientes_dev_password@localhost:5432/vijor_clientes";
process.env["NATS_URL"] ??= "nats://localhost:4222";

let app: INestApplication;
let db: Database<typeof schema>;
const accountId = uuidv7();
const http = () => request(app.getHttpServer());
const inDays = (n: number) => panamaDate(new Date(Date.now() + n * 86_400_000));
const TECNICO = { [DEV_USER_HEADER]: encodeDevUser({ sub: "test-tecnico", roles: ["tecnico"] }) };

beforeAll(async () => {
  const env = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false });
  db = app.get<Database<typeof schema>>(DB);
  await db.insert(schema.accounts).values({ id: accountId, company: "TEST Vencimientos, S.A.", ruc: `TEST-${accountId.slice(-8)}`, dv: "00", billingEmail: "venc@test.vijor", whatsapp: "+50760000000" });
});

afterAll(async () => {
  const rows = await db.select({ id: schema.accounts.id }).from(schema.accounts).where(like(schema.accounts.company, "TEST Vencimientos%"));
  if (rows.length) await db.delete(schema.accounts).where(inArray(schema.accounts.id, rows.map((r) => r.id)));
  await app?.close();
});

describe("Phase 8 · renewals", () => {
  let m365 = "";
  let forti = "";

  it("creates rows and puts them in the right window", async () => {
    const a = await http().post(`/api/v1/accounts/${accountId}/renewals`).send({ kind: "licencia_microsoft", description: "Microsoft 365 Business Standard", vendor: "Intcomex", quantity: 12, expiresOn: inDays(45), priceAmount: "14.10" }).expect(201);
    m365 = a.body.id;
    expect(a.body).toMatchObject({ state: "por_vencer", daysLeft: 45, noticeDays: 60, expiresOn: inDays(45) });
    const b = await http().post(`/api/v1/accounts/${accountId}/renewals`).send({ kind: "licencia_fortinet", description: "FortiGate 60F UTP", expiresOn: inDays(200), noticeDays: 90 }).expect(201);
    forti = b.body.id;
    expect(b.body.state).toBe("al_dia");
    await http().post(`/api/v1/accounts/${accountId}/renewals`).send({ kind: "dominio", description: "x", expiresOn: "2027-02-30" }).expect(400);
    await http().post(`/api/v1/accounts/${uuidv7()}/renewals`).send({ kind: "dominio", description: "dominio.com", expiresOn: inDays(10) }).expect(404);
    const win = await http().get(`/api/v1/renewals?within=60&accountId=${accountId}`).expect(200);
    expect(win.body.map((r: { id: string }) => r.id)).toEqual([m365]);
    expect(win.body[0].account.company).toBe("TEST Vencimientos, S.A.");
    const summary = await http().get("/api/v1/renewals/summary").expect(200);
    expect(summary.body.por_vencer).toBeGreaterThanOrEqual(1);
  });

  it("marks the call, renews (closing the old term) and refuses an earlier date", async () => {
    const c = await http().patch(`/api/v1/renewals/${m365}`).send({ contacted: true, notes: "Renueva en enero" }).expect(200);
    expect(c.body.lastContactAt).not.toBeNull();
    await http().post(`/api/v1/renewals/${m365}/renew`).send({ expiresOn: inDays(30) }).expect(409);
    const next = await http().post(`/api/v1/renewals/${m365}/renew`).send({ expiresOn: inDays(45 + 365), priceAmount: "15.00" }).expect(201);
    expect(next.body).toMatchObject({ previousId: m365, state: "al_dia", priceAmount: "15.00", quantity: 12, vendor: "Intcomex" });
    const old = await db.query.renewals.findFirst({ where: eq(schema.renewals.id, m365) });
    expect(old!.status).toBe("renovado");
    await http().post(`/api/v1/renewals/${m365}/renew`).send({ expiresOn: inDays(900) }).expect(409);
    await http().patch(`/api/v1/renewals/${m365}`).send({ notes: "x" }).expect(409);
  });

  it("closes without renewing (with a reason) and keeps it for history", async () => {
    await http().post(`/api/v1/renewals/${forti}/close`).send({ status: "no_renovar" }).expect(400);
    const r = await http().post(`/api/v1/renewals/${forti}/close`).send({ status: "no_renovar", note: "Cambió a otro proveedor" }).expect(201);
    expect(r.body.state).toBe("cerrado");
    const closed = await http().get(`/api/v1/renewals?state=cerrado&accountId=${accountId}`).expect(200);
    expect(closed.body.map((x: { id: string }) => x.id).sort()).toEqual([m365, forti].sort());
  });

  it("technicians cannot see the list", async () => {
    await http().get("/api/v1/renewals").set(TECNICO).expect(403);
  });
});
