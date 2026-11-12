import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { DB, type Database, EventBus, bootstrapService, loadEnv, outbox } from "@vijor/service-kit";
import { and, count, eq, gte, inArray, isNull, like } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AccountsService, type EventMeta } from "../src/application/accounts.service.js";
import * as schema from "../src/infrastructure/db/index.js";

/**
 * CONTRACT §12.3 K1–K2: monthly device count (Vijor NetOps usage through integraciones since Phase 8, §6.9) →
 * contract user counts (REQ-14, F12.3) and account snapshots
 * (`clientes.cuenta.actualizada`: contrato_nuevo, estado, republish; REQ-6, F13). K3: a cancellation outside the
 * guarantee keeps the account `activo` until the effective end, then the daily pass closes it (trap #45, #46).
 * Keycloak simulated, relay off, the running clientes service stopped (N31); every row this run writes is marked
 * published in `afterAll`.
 */
process.env["SERVICE_NAME"] ??= "clientes";
process.env["ENV_NAME"] = "test";
process.env["AUTH_DISABLED"] = "true";
process.env["KEYCLOAK_ADMIN_MODE"] = "simulated";
delete process.env["REDIS_URL"]; // jobs disabled in tests
process.env["DATABASE_URL"] ??= "postgresql://clientes:clientes_dev_password@localhost:5432/vijor_clientes";
process.env["NATS_URL"] ??= "nats://localhost:4222";

const testStart = new Date();
let app: INestApplication;
let db: Database<typeof schema>;
let accounts: AccountsService;

type OutboxRow = typeof outbox.$inferSelect;
interface Snapshot {
  accountId: string;
  status: string;
  reason: string;
  contacts: { name: string }[];
  sites: { name: string }[];
  contracts: { kind: string; status: string; sites: string[]; effectiveEndAt?: string }[];
}
const payloadOf = (r: OutboxRow) => (r.envelope as { payload: Record<string, unknown> }).payload;
const snapshotOf = (r: OutboxRow) => payloadOf(r) as unknown as Snapshot;
/** This run's outbox rows of one subject whose payload matches (C10: never "the last row"). */
const events = async (subject: string, match: (p: Record<string, unknown>) => boolean) =>
  (await db.select().from(outbox).where(and(eq(outbox.subject, subject), gte(outbox.occurredAt, testStart)))).filter((r) => match(payloadOf(r)));

const cleanup = async () => {
  const rows = await db.select({ id: schema.accounts.id }).from(schema.accounts).where(like(schema.accounts.company, "TEST %, S.A."));
  if (rows.length > 0) await db.delete(schema.accounts).where(inArray(schema.accounts.id, rows.map((r) => r.id))); // cascades
};

beforeAll(async () => {
  const env = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false });
  db = app.get<Database<typeof schema>>(DB);
  accounts = app.get(AccountsService);
  await cleanup();
});

afterAll(async () => {
  await db.update(outbox).set({ publishedAt: new Date() }).where(and(isNull(outbox.publishedAt), gte(outbox.occurredAt, testStart)));
  await cleanup();
  await app.close();
});

let seq = 0;
const newRuc = () => `155${String(Date.now()).slice(-6)}-${++seq}-${Math.floor(Math.random() * 9000 + 1000)}`;
interface SignedOptions {
  company: string;
  ruc?: string | undefined;
  users?: number | undefined;
  planCode?: "negocio" | "conecta" | undefined;
  internet?: boolean | undefined;
  contacts?: { name: string; role?: string; phone?: string; email?: string; portalAccess: boolean }[] | undefined;
  sites?: { name: string; address: string; onsiteCoverage: boolean }[] | undefined;
  startAt?: Date | undefined;
}
const DAY = 86_400_000;
/** A `ventas.contrato.firmado` payload that started yesterday unless `startAt` says otherwise (so its contracts are active now). */
const signed = (o: SignedOptions) => {
  const contractId = uuidv7();
  const email = `ana+${contractId.slice(-6)}@usage.test`;
  return {
    contractId,
    number: `CON-2026-${contractId.slice(-4)}`,
    leadId: uuidv7(),
    quoteId: uuidv7(),
    account: {
      company: o.company,
      ruc: o.ruc ?? newRuc(),
      dv: "45",
      legalRepresentative: "Ana Pérez",
      billingEmail: email,
      whatsapp: "+50761124242",
      contacts: o.contacts ?? [{ name: "Ana Pérez", role: "Gerente", phone: "+50761124242", email, portalAccess: true }],
      sites: o.sites ?? [{ name: "Sede principal", address: "Calle 50, San Francisco", onsiteCoverage: true }],
    },
    planCode: o.planCode ?? "negocio",
    planName: o.planCode === "conecta" ? "Conecta" : "Negocio",
    users: o.users ?? 15,
    visitsIncluded: o.planCode === "conecta" ? 0 : 2,
    monthlyTotal: { amount: "321.00", currency: "USD" as const },
    termMonths: 12 as const,
    startAt: (o.startAt ?? new Date(Date.now() - DAY)).toISOString(),
    ...(o.internet === false ? {} : { internet: { planCode: "conecta", sites: ["Sede principal"] } }),
    pdfKey: "contracts/test/CON-TEST-firmado.pdf",
    ndaKey: "contracts/test/CON-TEST-anexo.pdf",
    signature: { method: "otp_whatsapp" as const, signerName: "Ana Pérez", at: new Date().toISOString(), pdfSha256: "a".repeat(64) },
  };
};
const meta = (): EventMeta => ({ correlationId: uuidv7(), causationId: uuidv7(), occurredAt: new Date().toISOString() });
/** An `integraciones.uso.mensual` payload (Phase 8): `devicesCounted` is what clientes counts; users/servers are informative. */
const usage = (accountId: string, devices: number, period: string, o: { users?: number; servers?: number; revision?: number } = {}) => ({
  accountId,
  period,
  usersCounted: o.users ?? devices,
  devicesCounted: devices,
  servers: o.servers ?? 1,
  revision: o.revision ?? 1,
  receivedAt: new Date().toISOString(),
  simulated: true,
});

describe("K1 NetOps monthly usage (devices counted) → contract user counts (REQ-14, Phase 8 §6.9)", () => {
  const period = "2026-10";
  let accountId: string;
  let contractId: string;
  const usageEvents = () => events("clientes.usuarios.actualizados.v1", (p) => p["contractId"] === contractId && p["period"] === period);
  const stored = () =>
    db.select().from(schema.contractUserCounts).where(and(eq(schema.contractUserCounts.contractId, contractId), eq(schema.contractUserCounts.period, period)));

  beforeAll(async () => {
    const r = await db.transaction((tx) => accounts.onboard(tx, signed({ company: "TEST Conteo Usuarios, S.A.", users: 15 })));
    accountId = r.accountId;
    const [soporte] = await db.select().from(schema.contracts).where(and(eq(schema.contracts.accountId, accountId), eq(schema.contracts.kind, "soporte")));
    contractId = soporte!.id;
  });

  it("3 devices on a 15-user contract → counted 3, billed 15, no event", async () => {
    const r = await db.transaction((tx) => accounts.applyUsage(tx, usage(accountId, 3, period), meta()));
    expect(r).toEqual({ recorded: true, contractId, counted: 3, billed: 15, published: false });
    const rows = await stored();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ counted: 3, billed: 15, source: "netops", approved: false });
    expect(await usageEvents()).toHaveLength(0);
  });

  it("20 devices → billed 20 and clientes.usuarios.actualizados {users 20, contractedUsers 15, source netops_count}, chained to the usage event", async () => {
    const m = meta();
    const r = await db.transaction((tx) => accounts.applyUsage(tx, usage(accountId, 20, period), m));
    expect(r).toEqual({ recorded: true, contractId, counted: 20, billed: 20, published: true });
    const rows = await stored();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ counted: 20, billed: 20, source: "netops" });
    const evs = await usageEvents();
    expect(evs).toHaveLength(1);
    expect(payloadOf(evs[0]!)).toEqual({ accountId, contractId, period, users: 20, contractedUsers: 15, billedUsers: 20, source: "netops_count" });
    expect(evs[0]!.correlationId).toBe(m.correlationId);
    expect(evs[0]!.causationId).toBe(m.causationId);
  });

  it("the same count again (redelivery, replay, or a NetOps revision 2 with the same devices) publishes nothing and keeps one row", async () => {
    const r = await db.transaction((tx) => accounts.applyUsage(tx, usage(accountId, 20, period), meta()));
    expect(r).toEqual({ recorded: true, contractId, counted: 20, billed: 20, published: false });
    const r2 = await db.transaction((tx) => accounts.applyUsage(tx, usage(accountId, 20, period, { users: 25, servers: 3, revision: 2 }), meta()));
    expect(r2).toEqual({ recorded: true, contractId, counted: 20, billed: 20, published: false });
    expect(await stored()).toHaveLength(1);
    expect(await usageEvents()).toHaveLength(1);
  });

  it("GET /accounts/:id/user-counts and the dev outbox show it; other outbox subjects are refused", async () => {
    const res = await request(app.getHttpServer()).get(`/api/v1/accounts/${accountId}/user-counts`).expect(200);
    expect(res.body).toEqual([{ contractId, period, counted: 20, billed: 20, source: "netops", approved: false, createdAt: expect.any(String) }]);
    const missing = await request(app.getHttpServer()).get(`/api/v1/accounts/${uuidv7()}/user-counts`).expect(404);
    expect(missing.body.errors[0].code).toBe("account_unknown");
    const out = await request(app.getHttpServer()).get("/api/v1/dev/outbox?subject=clientes.usuarios.actualizados.v1&limit=200").expect(200);
    expect(out.body.find((r: { payload: { contractId?: string } }) => r.payload.contractId === contractId)).toMatchObject({ subject: "clientes.usuarios.actualizados.v1", payload: { users: 20 } });
    const all = await request(app.getHttpServer()).get("/api/v1/dev/outbox").expect(200);
    expect(all.body.every((r: { subject: string }) => r.subject === "clientes.usuarios.actualizados.v1")).toBe(true);
    const updated = await request(app.getHttpServer()).get("/api/v1/dev/outbox?subject=clientes.cuenta.actualizada.v1&limit=200").expect(200);
    expect(updated.body.length).toBeGreaterThan(0);
    for (const r of updated.body as { subject: string; occurredAt: string; payload: Record<string, unknown> }[]) {
      expect(r.subject).toBe("clientes.cuenta.actualizada.v1");
      expect(Number.isNaN(Date.parse(r.occurredAt))).toBe(false);
      expect(Object.keys(r.payload).every((k) => ["accountId", "status", "reason"].includes(k))).toBe(true);
      expect(r.payload).toMatchObject({ accountId: expect.any(String), status: expect.any(String) });
    }
    const denied = await request(app.getHttpServer()).get("/api/v1/dev/outbox?subject=clientes.cuenta.creada.v1").expect(403);
    expect(denied.body.errors[0].code).toBe("forbidden_field");
    await request(app.getHttpServer()).get("/api/v1/dev/outbox?unknown=1").expect(400);
  });

  it("no active support contract (internet only, unknown account, cancelled) → nothing recorded", async () => {
    const internetOnly = await db.transaction((tx) => accounts.onboard(tx, signed({ company: "TEST Solo Internet, S.A.", planCode: "conecta" })));
    expect(await db.transaction((tx) => accounts.applyUsage(tx, usage(internetOnly.accountId, 20, period), meta()))).toEqual({ recorded: false, reason: "sin_contrato_soporte" });
    expect(await db.transaction((tx) => accounts.applyUsage(tx, usage(uuidv7(), 20, period), meta()))).toEqual({ recorded: false, reason: "sin_contrato_soporte" });
    const cancelled = await db.transaction((tx) => accounts.onboard(tx, signed({ company: "TEST Soporte Cancelado, S.A.", internet: false })));
    const [c] = await db.select().from(schema.contracts).where(eq(schema.contracts.accountId, cancelled.accountId));
    await accounts.cancel(c!.id, "TEST", undefined); // inside the guarantee: effective now
    expect(await db.transaction((tx) => accounts.applyUsage(tx, usage(cancelled.accountId, 20, period), meta()))).toEqual({ recorded: false, reason: "sin_contrato_soporte" });
    const ids = (await db.select({ id: schema.contracts.id }).from(schema.contracts).where(inArray(schema.contracts.accountId, [internetOnly.accountId, cancelled.accountId]))).map((r) => r.id);
    expect(await db.select().from(schema.contractUserCounts).where(inArray(schema.contractUserCounts.contractId, ids))).toHaveLength(0);
  });
});

describe("K1b counted = devicesCounted (Phase 8, CONTRACT §6.9, critique B1)", () => {
  const period = "2026-10";
  let accountId: string;
  let contractId: string;
  const usageEvents = () => events("clientes.usuarios.actualizados.v1", (p) => p["contractId"] === contractId && p["period"] === period);
  const stored = () =>
    db.select().from(schema.contractUserCounts).where(and(eq(schema.contractUserCounts.contractId, contractId), eq(schema.contractUserCounts.period, period)));

  beforeAll(async () => {
    const r = await db.transaction((tx) => accounts.onboard(tx, signed({ company: "TEST Uso NetOps Equipos, S.A.", users: 10 })));
    accountId = r.accountId;
    const [soporte] = await db.select().from(schema.contracts).where(and(eq(schema.contracts.accountId, accountId), eq(schema.contracts.kind, "soporte")));
    contractId = soporte!.id;
  });

  it("users 30, devices 12, plan 10 → counted 12 (2 extra), never the 30 users", async () => {
    const r = await db.transaction((tx) => accounts.applyUsage(tx, usage(accountId, 12, period, { users: 30, servers: 2 }), meta()));
    expect(r).toEqual({ recorded: true, contractId, counted: 12, billed: 12, published: true });
    expect((await stored())[0]).toMatchObject({ counted: 12, billed: 12, source: "netops" });
    const evs = (await usageEvents()).map(payloadOf);
    expect(evs).toEqual([{ accountId, contractId, period, users: 12, contractedUsers: 10, billedUsers: 12, source: "netops_count" }]);
  });

  it("revision 2 with a lower count back to the plan publishes billedUsers 10; the same count again publishes nothing", async () => {
    const r = await db.transaction((tx) => accounts.applyUsage(tx, usage(accountId, 9, period, { users: 28, revision: 2 }), meta()));
    expect(r).toEqual({ recorded: true, contractId, counted: 9, billed: 10, published: true });
    expect(await db.transaction((tx) => accounts.applyUsage(tx, usage(accountId, 9, period, { users: 29, revision: 3 }), meta()))).toMatchObject({ published: false });
    const evs = (await usageEvents()).map(payloadOf);
    expect(evs).toHaveLength(2);
    expect(evs.find((p) => p["users"] === 9)).toEqual({ accountId, contractId, period, users: 9, contractedUsers: 10, billedUsers: 10, source: "netops_count" });
    expect(await stored()).toHaveLength(1);
  });

  it("a Phase ≤ 7 rmm row of the period is taken over by NetOps (source netops), publishing only by the count rules", async () => {
    const other = "2026-09";
    await db.insert(schema.contractUserCounts).values({ id: uuidv7(), contractId, period: other, counted: 14, billed: 14, source: "rmm" });
    const r = await db.transaction((tx) => accounts.applyUsage(tx, usage(accountId, 14, other), meta()));
    expect(r).toEqual({ recorded: true, contractId, counted: 14, billed: 14, published: false });
    const [row] = await db.select().from(schema.contractUserCounts).where(and(eq(schema.contractUserCounts.contractId, contractId), eq(schema.contractUserCounts.period, other)));
    expect(row).toMatchObject({ counted: 14, billed: 14, source: "netops" });
  });
});

describe("K2 account snapshots: contract fields, contrato_nuevo, estado, republish (REQ-6, F13)", () => {
  const company = "TEST Snapshot Cliente, S.A.";
  const ruc = newRuc();
  let accountId: string;
  const updatesOf = (reason: string) => events("clientes.cuenta.actualizada.v1", (p) => p["accountId"] === accountId && p["reason"] === reason);

  it("contrato.activado carries number, planName and sites; a new account gets cuenta.creada only", async () => {
    const p = signed({ company, ruc });
    const r = await db.transaction((tx) => accounts.onboard(tx, p));
    expect(r.created).toBe(true);
    accountId = r.accountId;
    const activated = (await events("clientes.contrato.activado.v1", (x) => x["accountId"] === accountId)).map(payloadOf);
    expect(activated).toHaveLength(2);
    expect(activated.find((x) => x["kind"] === "soporte")).toMatchObject({ number: p.number, planName: "Negocio", sites: [] });
    expect(activated.find((x) => x["kind"] === "internet")).toMatchObject({ number: p.number, planName: "Conecta", sites: ["Sede principal"] });
    expect(await events("clientes.cuenta.actualizada.v1", (x) => x["accountId"] === accountId)).toHaveLength(0);
  });

  it("a second contract for the same RUC → cuenta.actualizada {reason contrato_nuevo}: every contract, new contact and site, no credentials", async () => {
    const m = meta();
    const p = signed({
      company,
      ruc,
      contacts: [
        { name: "Ana Pérez", phone: "+50761124242", portalAccess: true },
        { name: "Luis Gómez", role: "TI", phone: "+50762223333", email: `luis+${uuidv7().slice(-6)}@usage.test`, portalAccess: true },
      ],
      sites: [
        { name: "Sede principal", address: "Calle 50, San Francisco", onsiteCoverage: true },
        { name: "Sucursal Este", address: "Vía España, Bella Vista", onsiteCoverage: true },
      ],
    });
    const r = await db.transaction((tx) => accounts.onboard(tx, p, m));
    expect(r).toEqual({ accountId, created: false });
    const updated = await updatesOf("contrato_nuevo");
    expect(updated).toHaveLength(1);
    const snap = snapshotOf(updated[0]!);
    expect(snap.status).toBe("activo");
    expect(snap.contracts).toHaveLength(4);
    expect(snap.contracts.every((c) => c.status === "activo")).toBe(true);
    expect(snap.contracts.filter((c) => c.kind === "internet").every((c) => c.sites.includes("Sede principal"))).toBe(true);
    expect(snap.contacts.map((c) => c.name).sort()).toEqual(["Ana Pérez", "Luis Gómez"]);
    expect(snap.sites.map((s) => s.name).sort()).toEqual(["Sede principal", "Sucursal Este"]);
    expect(JSON.stringify(updated[0]!.envelope)).not.toMatch(/temporaryPassword|keycloakUserId/);
    expect(updated[0]!.correlationId).toBe(m.correlationId);
    expect(updated[0]!.causationId).toBe(m.causationId);
    expect(await events("clientes.cuenta.creada.v1", (x) => x["accountId"] === accountId)).toHaveLength(1);
  });

  it("only the cancellation that closes the last open contract emits cuenta.actualizada {reason estado, status cancelado}", async () => {
    const a = await request(app.getHttpServer()).get(`/api/v1/accounts/${accountId}`).expect(200);
    const ids = (a.body.contracts as { id: string }[]).map((c) => c.id);
    expect(ids).toHaveLength(4);
    for (const [i, id] of ids.entries()) {
      await request(app.getHttpServer()).post(`/api/v1/contracts/${id}/cancel`).send({ reason: "TEST fin" }).expect(201);
      expect(await updatesOf("estado")).toHaveLength(i === ids.length - 1 ? 1 : 0);
    }
    const snap = snapshotOf((await updatesOf("estado"))[0]!);
    expect(snap.status).toBe("cancelado");
    expect(snap.contracts.every((c) => c.status === "cancelado" && typeof c.effectiveEndAt === "string")).toBe(true);
  });

  it("a new contract brings the cancelled account back to activo", async () => {
    const r = await db.transaction((tx) => accounts.onboard(tx, signed({ company, ruc, internet: false })));
    expect(r).toEqual({ accountId, created: false });
    const a = await request(app.getHttpServer()).get(`/api/v1/accounts/${accountId}`).expect(200);
    expect(a.body.status).toBe("activo");
    const snaps = (await updatesOf("contrato_nuevo")).map(snapshotOf);
    expect(snaps).toHaveLength(2);
    expect(snaps.some((s) => s.status === "activo" && s.contracts.length === 5)).toBe(true);
  });

  it("POST /admin/republish → one cuenta.actualizada {reason republish} per account, without credentials", async () => {
    const t0 = Date.now();
    const total = (await db.select({ n: count() }).from(schema.accounts))[0]!.n;
    const res = await request(app.getHttpServer()).post("/api/v1/admin/republish").expect(200);
    expect(res.body).toEqual({ accounts: total });
    const rows = (await events("clientes.cuenta.actualizada.v1", (p) => p["reason"] === "republish")).filter((r) => r.occurredAt.getTime() >= t0);
    expect(rows).toHaveLength(total);
    expect(new Set(rows.map((r) => payloadOf(r)["accountId"])).size).toBe(total);
    const mine = rows.filter((r) => payloadOf(r)["accountId"] === accountId).map(snapshotOf);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ status: "activo", reason: "republish" });
    expect(mine[0]!.contracts).toHaveLength(5);
    expect(rows.every((r) => !/temporaryPassword|keycloakUserId/.test(JSON.stringify(r.envelope)))).toBe(true);
  });

  it("registers exactly the clientes subjects (C14, §3.1)", () => {
    expect([...app.get(EventBus).subjects].sort()).toEqual([
      "facturacion.cuenta.reactivada.v1",
      "facturacion.cuenta.suspendida.v1",
      "integraciones.uso.mensual.v1",
      "ventas.contrato.firmado.v1",
    ]);
  });
});

describe("K3 a cancellation outside the guarantee keeps the account's service until the effective end (trap #45, #46)", () => {
  const estadoOf = (accountId: string) => events("clientes.cuenta.actualizada.v1", (p) => p["accountId"] === accountId && p["reason"] === "estado");
  const statusOf = async (accountId: string) =>
    (await db.select({ status: schema.accounts.status }).from(schema.accounts).where(eq(schema.accounts.id, accountId)))[0]?.status;

  it("cancelling every contract after the first 30 days: effective at the end of the term, account still activo, no estado event", async () => {
    const r = await db.transaction((tx) => accounts.onboard(tx, signed({ company: "TEST Baja Fin de Plazo, S.A.", startAt: new Date(Date.now() - 60 * DAY) })));
    const a = await request(app.getHttpServer()).get(`/api/v1/accounts/${r.accountId}`).expect(200);
    const contracts = a.body.contracts as { id: string; endAt: string }[];
    expect(contracts).toHaveLength(2);
    for (const c of contracts) {
      const res = await request(app.getHttpServer()).post(`/api/v1/contracts/${c.id}/cancel`).send({ reason: "TEST fin de plazo" }).expect(201);
      expect(res.body).toMatchObject({ withinGuarantee: false, effectiveAt: new Date(c.endAt).toISOString() });
    }
    expect(await statusOf(r.accountId)).toBe("activo");
    expect(await events("clientes.contrato.cancelado.v1", (p) => p["accountId"] === r.accountId)).toHaveLength(2);
    expect(await estadoOf(r.accountId)).toHaveLength(0);

    // the daily pass closes the account only once the term is over, exactly once
    const effectiveEnd = Math.max(...contracts.map((c) => new Date(c.endAt).getTime()));
    expect(await accounts.closeEndedAccounts({ accountId: r.accountId }, new Date(effectiveEnd - 60_000))).toBe(0);
    expect(await statusOf(r.accountId)).toBe("activo");
    expect(await accounts.closeEndedAccounts({ accountId: r.accountId }, new Date(effectiveEnd + DAY))).toBe(1);
    expect(await statusOf(r.accountId)).toBe("cancelado");
    const estado = await estadoOf(r.accountId);
    expect(estado).toHaveLength(1);
    const snap = snapshotOf(estado[0]!);
    expect(snap.status).toBe("cancelado");
    expect(snap.contracts.map((c) => [c.status, c.effectiveEndAt]).sort()).toEqual(contracts.map((c) => ["cancelado", new Date(c.endAt).toISOString()]).sort());
    expect(JSON.stringify(estado[0]!.envelope)).not.toMatch(/temporaryPassword|keycloakUserId/);
    expect(await accounts.closeEndedAccounts({ accountId: r.accountId }, new Date(effectiveEnd + DAY))).toBe(0);
    expect(await estadoOf(r.accountId)).toHaveLength(1);
  });

  it("the daily lifecycle job closes an account whose served term is over", async () => {
    const start = new Date(Date.now() - 400 * DAY); // the 12-month term ended about 35 days ago
    const r = await db.transaction((tx) => accounts.onboard(tx, signed({ company: "TEST Baja Plazo Cumplido, S.A.", startAt: start, internet: false })));
    const [c] = await db.select().from(schema.contracts).where(eq(schema.contracts.accountId, r.accountId));
    // cancelled in the second month (outside the guarantee): the service ran until the end of the term
    const res = await accounts.cancel(c!.id, "TEST fin de plazo", undefined, new Date(start.getTime() + 60 * DAY));
    expect(res).toMatchObject({ withinGuarantee: false, effectiveAt: c!.endAt.toISOString() });
    expect(await statusOf(r.accountId)).toBe("activo");
    expect(await estadoOf(r.accountId)).toHaveLength(0);
    const run = await accounts.dailyLifecycle();
    expect(run.closedAccounts).toBeGreaterThanOrEqual(1);
    expect(await statusOf(r.accountId)).toBe("cancelado");
    expect(await estadoOf(r.accountId)).toHaveLength(1);
    await accounts.dailyLifecycle();
    expect(await estadoOf(r.accountId)).toHaveLength(1);
  });

  it("two concurrent cancellations inside the guarantee: the account ends cancelado with exactly one estado event", async () => {
    const r = await db.transaction((tx) => accounts.onboard(tx, signed({ company: "TEST Baja Concurrente, S.A." })));
    const ids = (await db.select({ id: schema.contracts.id }).from(schema.contracts).where(eq(schema.contracts.accountId, r.accountId))).map((x) => x.id);
    expect(ids).toHaveLength(2);
    const results = await Promise.all(ids.map((id) => accounts.cancel(id, "TEST concurrente", undefined)));
    expect(results.every((x) => x.withinGuarantee)).toBe(true);
    expect(await statusOf(r.accountId)).toBe("cancelado");
    const estado = await estadoOf(r.accountId);
    expect(estado).toHaveLength(1);
    expect(snapshotOf(estado[0]!).status).toBe("cancelado");
  });
});
