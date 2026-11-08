import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { DB, type Database, KeycloakAdminClient, LOGGER, auditLog, bootstrapService, loadEnv, outbox } from "@vijor/service-kit";
import { and, eq, gte, inArray } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { AccountsService } from "../src/application/accounts.service.js";
import { GRAPH_DIRECTORY, M365Service, type M365View } from "../src/application/m365.service.js";
import { M365Sweep } from "../src/application/m365.sweep.js";
import { passwordAcceptable } from "../src/domain/m365.js";
import * as schema from "../src/infrastructure/db/index.js";
import { type SimulatedGraphDirectory, m365SimDirectory } from "../src/infrastructure/graph/index.js";

import { PREFIX, asCustomer, cleanup, eventsOf, linkSim, makeAccount, payloadOf, setTestEnv, waitFor } from "./p5-helpers.js";

/** Phase 5 Microsoft 365 flows (CONTRACT F4, §5.1, §16.2 clientes) against the simulated directory. */
setTestEnv();

const SUBJECT = "clientes.microsoft.usuario_cambiado.v1";
const testStart = new Date();
const tenants: string[] = [];
const passwords: string[] = [];
let app: INestApplication;
let db: Database<typeof schema>;
let accounts: AccountsService;
let sim: SimulatedGraphDirectory;
let m365: M365Service;
const logged: string[] = [];

const http = () => request(app.getHttpServer());
const portalAlta = (accountId: string, email: string, alias: string, clientRequestId = uuidv7()) =>
  http().post("/api/v1/portal/m365/users").set(asCustomer(accountId, email)).send({ clientRequestId, firstName: "Ana", lastName: "Prueba", alias });
const portalBaja = (accountId: string, email: string, userId: string, clientRequestId = uuidv7()) =>
  http().post(`/api/v1/portal/m365/users/${userId}/disable`).set(asCustomer(accountId, email)).send({ clientRequestId });
const portalView = async (accountId: string, email: string): Promise<M365View> => (await http().get("/api/v1/portal/m365").set(asCustomer(accountId, email)).expect(200)).body as M365View;
const userByUpn = async (accountId: string, email: string, upn: string) =>
  (await portalView(accountId, email)).users.find((u) => u.userPrincipalName === upn);

beforeAll(async () => {
  const env = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false });
  // listen once: supertest then reuses this server instead of opening/closing one per request (aborted requests race)
  await app.listen(0, "127.0.0.1");
  db = app.get<Database<typeof schema>>(DB);
  accounts = app.get(AccountsService);
  sim = app.get<SimulatedGraphDirectory>(GRAPH_DIRECTORY);
  m365 = app.get(M365Service);
  // every log call of the run is captured: no temporary password may ever reach a log line
  const log = app.get<Record<string, (...a: unknown[]) => unknown>>(LOGGER);
  for (const level of ["trace", "debug", "info", "warn", "error", "fatal"]) {
    const original = log[level]?.bind(log);
    if (!original) continue;
    vi.spyOn(log, level).mockImplementation((...args: unknown[]) => {
      logged.push(JSON.stringify(args, (_k, v: unknown) => (v instanceof Error ? v.message : v)));
      return original(...args);
    });
  }
});

afterAll(async () => {
  vi.restoreAllMocks();
  await cleanup(db, testStart, tenants);
  await app.close();
});

describe("link, skus, sync and status", () => {
  it("links a simulated directory (unknown SKU 409, directory of another account 409), lists SKUs with Spanish names, counts users", async () => {
    const email = "dueno@link.test";
    const a = await makeAccount(db, accounts, `${PREFIX}Enlace A`, email);
    const b = await makeAccount(db, accounts, `${PREFIX}Enlace B`, "dueno@link-b.test");
    const { msTenantId, domain } = await linkSim(app, sim, a, [
      { userPrincipalName: "admin@D", displayName: "Admin", directoryRoles: ["Global Administrator"] },
      { userPrincipalName: "maria@D", displayName: "María" },
      { userPrincipalName: "sinlicencia@D", displayName: "Sin licencia", licensed: false },
    ], tenants);
    const skus = await http().get(`/api/v1/accounts/${a}/m365/skus`).query({ msTenantId }).expect(200);
    expect(skus.body).toEqual([expect.objectContaining({ skuPartNumber: "O365_BUSINESS_ESSENTIALS", name: "Microsoft 365 Empresa Básico", total: 25, consumed: 2 })]);
    const unknown = await http().put(`/api/v1/accounts/${b}/m365`).send({ msTenantId: uuidv7(), domain: "otro.onmicrosoft.com", defaultSkuId: uuidv7(), portalChangesEnabled: true }).expect(409);
    expect(unknown.body.errors[0].code).toBe("m365_sku_desconocido");
    const taken = await http().put(`/api/v1/accounts/${b}/m365`).send({ msTenantId, domain, defaultSkuId: skus.body[0].skuId, portalChangesEnabled: true }).expect(409);
    expect(taken.body.errors[0].code).toBe("m365_tenant_en_uso");

    const staff = await http().get(`/api/v1/accounts/${a}/m365`).expect(200);
    expect(staff.body).toMatchObject({ linked: true, available: true, domain, tenantId: msTenantId, licensedUsers: 2, enabledUsers: 3, licences: { total: 25, consumed: 2 }, graphMode: "simulated", lastSyncError: null });
    const admin = staff.body.users.find((u: { userPrincipalName: string }) => u.userPrincipalName === `admin@${domain}`);
    expect(admin).toMatchObject({ protected: true, source: "sync" });

    // reconciliation: a user added out of band in the directory appears with source sync and the counts follow
    await sim.seedUser(msTenantId, { userPrincipalName: `nuevo@${domain}`, displayName: "Nuevo" });
    const synced = await http().post(`/api/v1/accounts/${a}/m365/sync`).expect(200);
    expect(synced.body.users.find((u: { userPrincipalName: string }) => u.userPrincipalName === `nuevo@${domain}`)).toMatchObject({ source: "sync", licensed: true });
    expect(synced.body).toMatchObject({ licensedUsers: 3, enabledUsers: 4 });
    expect((await http().post("/api/v1/dev/m365/sync").send({ accountId: a }).expect(200)).body).toEqual({ ok: true });

    const status = await http().get("/api/v1/status").expect(200);
    expect(status.body).toMatchObject({ envName: "test", graphMode: "simulated", portalMfa: false, keycloakAdminMode: "simulated" });
    expect(status.body.m365Tenants).toBeGreaterThanOrEqual(1);
  });
});

describe("alta and baja from the portal", () => {
  const email = "ana@alta.test";
  const altaReq = uuidv7();
  let a: string;
  let domain: string;

  beforeAll(async () => {
    a = await makeAccount(db, accounts, `${PREFIX}Altas`, email);
    ({ domain } = await linkSim(app, sim, a, [
      { userPrincipalName: "admin@D", displayName: "Admin", directoryRoles: ["Global Administrator"] },
      { userPrincipalName: "maria@D", displayName: "María" },
    ], tenants));
  });

  it("alta → 201 aplicado with the password once, counts +1, event with the ticket, replay without password", async () => {
    const req = altaReq;
    const before = await portalView(a, email);
    const res = await portalAlta(a, email, "ana.perez", req).expect(201);
    expect(res.body).toMatchObject({ replayed: false, change: { action: "alta", status: "aplicado", userPrincipalName: `ana.perez@${domain}`, displayName: "Ana Prueba", app: "portal", errorCode: null } });
    expect(res.body.user).toMatchObject({ userPrincipalName: `ana.perez@${domain}`, enabled: true, licensed: true, source: "portal", protected: false });
    expect(passwordAcceptable(res.body.temporaryPassword)).toBe(true);
    passwords.push(res.body.temporaryPassword);
    const after = await portalView(a, email);
    expect(after.licensedUsers).toBe(before.licensedUsers + 1);
    expect(after.licences?.consumed).toBe((before.licences?.consumed ?? 0) + 1);

    const events = (await eventsOf(db, testStart, SUBJECT, a)).map(payloadOf).filter((p) => p["changeId"] === res.body.change.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ action: "alta", status: "aplicado", requestedBy: { kind: "cliente", app: "portal", name: "Ana Pérez" }, licensedUsers: after.licensedUsers, simulated: true, company: `${PREFIX}Altas` });
    expect(events[0]!["ticketId"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(events[0]).not.toHaveProperty("errorCode");

    const replay = await portalAlta(a, email, "ana.perez", req).expect(201);
    expect(replay.body).toMatchObject({ replayed: true, change: { id: res.body.change.id, status: "aplicado" } });
    expect(replay.body).not.toHaveProperty("temporaryPassword");
    expect((await eventsOf(db, testStart, SUBJECT, a)).filter((r) => payloadOf(r)["changeId"] === res.body.change.id)).toHaveLength(1);
    // the same alias again with a new request → refused before any change row
    expect((await portalAlta(a, email, "ana.perez").expect(409)).body.errors[0].code).toBe("m365_usuario_existe");
  });

  it("baja → 200 aplicado (blocked, licence freed, count −1); replay; already blocked 409", async () => {
    const user = (await userByUpn(a, email, `ana.perez@${domain}`))!;
    const before = await portalView(a, email);
    const req = uuidv7();
    const res = await portalBaja(a, email, user.id, req).expect(200);
    expect(res.body).toMatchObject({ replayed: false, change: { action: "baja", status: "aplicado" }, user: { id: user.id, enabled: false, licensed: false } });
    expect(res.body).not.toHaveProperty("temporaryPassword");
    const after = await portalView(a, email);
    expect(after.licensedUsers).toBe(before.licensedUsers - 1);
    expect(after.enabledUsers).toBe(before.enabledUsers - 1);
    const dir = await sim.findUser((await m365.view(a, "staff")).tenantId!, `ana.perez@${domain}`);
    expect(dir).toMatchObject({ accountEnabled: false, skuIds: [] });
    expect((await portalBaja(a, email, user.id, req).expect(200)).body).toMatchObject({ replayed: true, change: { id: res.body.change.id } });
    expect((await portalBaja(a, email, user.id).expect(409)).body.errors[0].code).toBe("m365_ya_bloqueado");
    // the clientRequestId of the alta cannot be replayed as a baja
    expect((await portalBaja(a, email, user.id, altaReq).expect(409)).body.errors[0].code).toBe("conflicto_idempotencia");
  });

  it("self-disable 409; directory role and staff-protected UPN 409 m365_usuario_protegido (also for staff); unknown/other ids 404", async () => {
    const msTenantId = (await m365.view(a, "staff")).tenantId!;
    await sim.seedUser(msTenantId, { userPrincipalName: `ana@${domain}`, displayName: "Ana Dueña" });
    await http().post(`/api/v1/accounts/${a}/m365/sync`).expect(200);
    const self = (await userByUpn(a, `ana@${domain}`, `ana@${domain}`))!;
    expect((await portalBaja(a, `ANA@${domain.toUpperCase()}`, self.id).expect(409)).body.errors[0].code).toBe("m365_no_puedes_darte_de_baja");

    const admin = (await userByUpn(a, email, `admin@${domain}`))!;
    expect(admin.protected).toBe(true);
    const refused = await portalBaja(a, email, admin.id).expect(409);
    expect(refused.body).toMatchObject({ detail: "Ese usuario lo administra nuestro equipo. Escríbenos por WhatsApp.", errors: [{ code: "m365_usuario_protegido", message: "Ese usuario lo administra nuestro equipo. Escríbenos por WhatsApp." }] });
    expect((await http().post(`/api/v1/accounts/${a}/m365/users/${admin.id}/disable`).send({ clientRequestId: uuidv7() }).expect(409)).body.errors[0].code).toBe("m365_usuario_protegido");

    const maria = (await userByUpn(a, email, `maria@${domain}`))!;
    const prot = await http().put(`/api/v1/accounts/${a}/m365/protected`).send({ upns: [`MARIA@${domain}`] }).expect(200);
    expect(prot.body.protectedUpns).toEqual([`maria@${domain}`]);
    expect((await userByUpn(a, email, `maria@${domain}`))!.protected).toBe(true);
    expect((await portalBaja(a, email, maria.id).expect(409)).body.errors[0].code).toBe("m365_usuario_protegido");
    await http().put(`/api/v1/accounts/${a}/m365/protected`).send({ upns: [] }).expect(200);

    expect((await portalBaja(a, email, uuidv7()).expect(404)).body.errors[0].code).toBe("no_encontrado");
  });

  it("Graph refusals → 201 fallido with error code and an event (existe-, falla-), licencia- partial: unlicensed mirror row, no password", async () => {
    const existe = await portalAlta(a, email, "existe-uno").expect(201);
    expect(existe.body).toMatchObject({ change: { status: "fallido", errorCode: "m365_usuario_existe" }, user: null });
    const falla = await portalAlta(a, email, "falla-dos").expect(201);
    expect(falla.body).toMatchObject({ change: { status: "fallido", errorCode: "m365_no_disponible" } });
    const licencia = await portalAlta(a, email, "licencia-tres").expect(201);
    expect(licencia.body).toMatchObject({ change: { status: "fallido", errorCode: "m365_sin_licencias" }, user: { licensed: false, enabled: true } });
    for (const r of [existe, falla, licencia]) expect(r.body).not.toHaveProperty("temporaryPassword");
    const events = (await eventsOf(db, testStart, SUBJECT, a)).map(payloadOf);
    for (const r of [existe, falla, licencia]) {
      const e = events.filter((p) => p["changeId"] === r.body.change.id);
      expect(e).toHaveLength(1);
      expect(e[0]).toMatchObject({ status: "fallido", errorCode: r.body.change.errorCode });
    }
  });

  it("falla- applies to every call on that user (findUser, directory roles, disable): sync still succeeds, baja → 200 fallido m365_no_disponible", async () => {
    const msTenantId = (await m365.view(a, "staff")).tenantId!;
    const upn = `falla-cinco@${domain}`;
    await sim.seedUser(msTenantId, { userPrincipalName: upn, displayName: "Falla Cinco", licensed: false });
    await expect(sim.findUser(msTenantId, upn)).rejects.toMatchObject({ name: "GraphError", status: 503 });
    // the reconciliation reads every user's roles: one failing user never fails the whole sync
    await http().post(`/api/v1/accounts/${a}/m365/sync`).expect(200);
    expect((await m365.view(a, "staff")).lastSyncError).toBeNull();
    const user = (await userByUpn(a, email, upn))!;
    expect(user).toMatchObject({ enabled: true, licensed: false });
    const res = await portalBaja(a, email, user.id).expect(200);
    expect(res.body).toMatchObject({ replayed: false, change: { action: "baja", status: "fallido", errorCode: "m365_no_disponible" }, user: { id: user.id, enabled: true } });
    expect(await sim.listUsers(msTenantId)).toEqual(expect.arrayContaining([expect.objectContaining({ userPrincipalName: upn, accountEnabled: true })]));
    const e = (await eventsOf(db, testStart, SUBJECT, a)).map(payloadOf).filter((p) => p["changeId"] === res.body.change.id);
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ action: "baja", status: "fallido", errorCode: "m365_no_disponible" });
  });

  it("no free licence → 409 m365_sin_licencias before any change row; alias with .. or 65 chars → 400", async () => {
    const [t] = await db.select().from(schema.m365Tenants).where(eq(schema.m365Tenants.accountId, a));
    await db.update(schema.m365Tenants).set({ licencesConsumed: t!.licencesTotal }).where(eq(schema.m365Tenants.accountId, a));
    const req = uuidv7();
    try {
      const res = await portalAlta(a, email, "sin.cupo", req).expect(409);
      expect(res.body).toMatchObject({ errors: [{ code: "m365_sin_licencias", message: "No quedan licencias disponibles. Escríbenos por WhatsApp para agregar más." }] });
      expect(await db.select().from(schema.m365Changes).where(eq(schema.m365Changes.clientRequestId, req))).toHaveLength(0);
    } finally {
      await http().post(`/api/v1/accounts/${a}/m365/sync`).expect(200);
    }
    await portalAlta(a, email, "ana..perez").expect(400);
    await portalAlta(a, email, "a".repeat(65)).expect(400);
    await portalAlta(a, email, "Ana").expect(400);
    passwords.push((await portalAlta(a, email, "a".repeat(64)).expect(201)).body.temporaryPassword);
  });

  it("lento- with a 1-s client timeout: replay while pending → 409 m365_en_proceso, then aplicado and a replay without password (§19 B5)", async () => {
    const req = uuidv7();
    await expect(portalAlta(a, email, "lento-cuatro", req).timeout(1000)).rejects.toThrow();
    const pending = await portalAlta(a, email, "lento-cuatro", req).expect(409);
    expect(pending.body).toMatchObject({ errors: [{ code: "m365_en_proceso", message: "Estamos aplicando el cambio. Revisa la lista en unos segundos." }] });
    await waitFor(async () => {
      const [c] = await db.select().from(schema.m365Changes).where(and(eq(schema.m365Changes.accountId, a), eq(schema.m365Changes.clientRequestId, req)));
      return c?.status === "aplicado";
    }, 20_000);
    const replay = await portalAlta(a, email, "lento-cuatro", req).expect(201);
    expect(replay.body).toMatchObject({ replayed: true, change: { status: "aplicado" } });
    expect(replay.body).not.toHaveProperty("temporaryPassword");
  });

  it("two concurrent altas of the same alias → one aplicado, one fallido m365_usuario_existe", async () => {
    const [x, y] = await Promise.all([portalAlta(a, email, "lento-doble"), portalAlta(a, email, "lento-doble")]);
    const outcomes = [x, y].map((r) => (r.status === 201 ? `${r.body.change.status}:${r.body.change.errorCode ?? ""}` : `${r.status}:${r.body.errors?.[0]?.code}`)).sort();
    expect(outcomes).toEqual(["aplicado:", "fallido:m365_usuario_existe"]);
    for (const r of [x, y]) if (r.body.temporaryPassword) passwords.push(r.body.temporaryPassword);
  });

  it("staff alta and baja from the ERP: requestedBy staff/erp, mirror source erp", async () => {
    const res = await http().post(`/api/v1/accounts/${a}/m365/users`).send({ clientRequestId: uuidv7(), firstName: "Luis", lastName: "Staff", alias: "luis.staff" }).expect(201);
    expect(res.body).toMatchObject({ change: { status: "aplicado", app: "erp" }, user: { source: "erp" } });
    passwords.push(res.body.temporaryPassword);
    const baja = await http().post(`/api/v1/accounts/${a}/m365/users/${res.body.user.id}/disable`).send({ clientRequestId: uuidv7() }).expect(200);
    expect(baja.body).toMatchObject({ change: { status: "aplicado", app: "erp" }, user: { enabled: false } });
    const events = (await eventsOf(db, testStart, SUBJECT, a)).map(payloadOf).filter((p) => p["changeId"] === res.body.change.id || p["changeId"] === baja.body.change.id);
    expect(events.map((e) => e["requestedBy"])).toEqual([
      expect.objectContaining({ kind: "staff", app: "erp" }),
      expect.objectContaining({ kind: "staff", app: "erp" }),
    ]);
  });

  it("portal changes disabled for the account → 409 m365_no_habilitado; available false in the view", async () => {
    await db.update(schema.m365Tenants).set({ portalChangesEnabled: false }).where(eq(schema.m365Tenants.accountId, a));
    const res = await portalAlta(a, email, "bloqueado").expect(409);
    expect(res.body.errors[0].code).toBe("m365_no_habilitado");
    expect((await portalView(a, email)).available).toBe(false);
    await db.update(schema.m365Tenants).set({ portalChangesEnabled: true }).where(eq(schema.m365Tenants.accountId, a));
  });
});

describe("M365 sweep: pending changes with an expired lease", () => {
  it("present in the directory → aplicado + event; absent → looked up once more, then fallido", async () => {
    const email = "dueno@sweep.test";
    const a = await makeAccount(db, accounts, `${PREFIX}Barrido`, email);
    const { msTenantId, domain } = await linkSim(app, sim, a, [{ userPrincipalName: "admin@D", displayName: "Admin" }], tenants);
    await sim.seedUser(msTenantId, { userPrincipalName: `recuperado@${domain}`, displayName: "Recuperado" });
    const base = { accountId: a, action: "alta" as const, status: "pendiente" as const, requestedByKind: "cliente" as const, requestedBySub: "test", app: "portal" as const, attempts: 1, simulated: true, leaseUntil: new Date(Date.now() - 1000) };
    const found = uuidv7();
    const lost = uuidv7();
    await db.insert(schema.m365Changes).values([
      { ...base, id: found, clientRequestId: uuidv7(), userPrincipalName: `recuperado@${domain}`, displayName: "Recuperado", ticketId: uuidv7() },
      { ...base, id: lost, clientRequestId: uuidv7(), userPrincipalName: `perdido@${domain}`, displayName: "Perdido", ticketId: uuidv7() },
    ]);
    await app.get(M365Sweep).tick();
    const rows = await db.select().from(schema.m365Changes).where(inArray(schema.m365Changes.id, [found, lost]));
    expect(rows.find((r) => r.id === found)).toMatchObject({ status: "aplicado", leaseUntil: null });
    expect(rows.find((r) => r.id === lost)).toMatchObject({ status: "pendiente", attempts: 2 });
    expect((await eventsOf(db, testStart, SUBJECT, a)).map(payloadOf).filter((p) => p["changeId"] === found)).toEqual([expect.objectContaining({ status: "aplicado" })]);
    expect((await userByUpn(a, email, `recuperado@${domain}`))?.licensed).toBe(true);

    await db.update(schema.m365Changes).set({ leaseUntil: new Date(Date.now() - 1000) }).where(eq(schema.m365Changes.id, lost));
    await m365.recoverPending(new Date());
    const [after] = await db.select().from(schema.m365Changes).where(eq(schema.m365Changes.id, lost));
    expect(after).toMatchObject({ status: "fallido", errorCode: "m365_error" });
    // a recovered alta has no password anywhere: the portal tells the customer to ask for it
  });
});

describe("secrets and dev surfaces", () => {
  it("no temporary password in m365_changes, audit_log, the outbox or any log line; /dev/outbox answers the M365 subject", async () => {
    expect(passwords.length).toBeGreaterThanOrEqual(2);
    await new Promise((r) => setTimeout(r, 500)); // audit rows are written after the answer
    const changes = JSON.stringify(await db.select().from(schema.m365Changes).where(gte(schema.m365Changes.createdAt, testStart)));
    const audit = JSON.stringify(await db.select().from(auditLog).where(gte(auditLog.at, testStart)));
    const box = JSON.stringify(await db.select().from(outbox).where(gte(outbox.occurredAt, testStart)));
    const logs = logged.join("\n");
    expect(audit).toContain("m365"); // the audit rows of the alta exist…
    for (const p of passwords) {
      expect(changes).not.toContain(p);
      expect(audit).not.toContain(p);
      expect(box).not.toContain(p);
      expect(logs).not.toContain(p);
    }
    expect(audit).not.toContain("temporaryPassword");
    const dev = await http().get("/api/v1/dev/outbox").query({ subject: SUBJECT }).expect(200);
    expect(dev.body.length).toBeGreaterThan(0);
    expect(JSON.stringify(dev.body)).not.toMatch(/temporaryPassword/);
    await http().get("/api/v1/dev/outbox").query({ subject: "clientes.consulta.registrada.v1" }).expect(200);
  });

  it("the dev portal fixture: refused while Keycloak is simulated or without a held prefix; idempotent by company with a simulated directory", async () => {
    const body = { company: `${PREFIX}Fixture`, email: "Fixture@Portal.test", password: "Fixture-Portal-2026", m365: true };
    expect((await http().post("/api/v1/dev/fixtures/portal").send(body).expect(409)).body.errors[0].code).toBe("keycloak_simulado");
    expect((await http().post("/api/v1/dev/fixtures/portal").send({ ...body, company: "TEST Sin Retener" }).expect(400)).body.errors[0].code).toBe("prefijo_no_retenido");

    const kc = app.get(KeycloakAdminClient);
    vi.spyOn(kc, "simulated", "get").mockReturnValue(false);
    const ensure = vi.spyOn(kc, "ensureCustomerUser").mockImplementation((i) => Promise.resolve({ id: `kc-${i.accountId.slice(-6)}`, created: true }));
    const setPassword = vi.spyOn(kc, "setPassword").mockResolvedValue();
    const first = await http().post("/api/v1/dev/fixtures/portal").send(body).expect(201);
    const second = await http().post("/api/v1/dev/fixtures/portal").send(body).expect(201);
    expect(second.body).toEqual(first.body);
    expect(first.body).toMatchObject({ email: "fixture@portal.test", keycloakUserId: expect.stringMatching(/^kc-/), m365: { domain: expect.stringMatching(/\.onmicrosoft\.com$/) } });
    tenants.push(first.body.m365.tenantId);
    expect(ensure).toHaveBeenCalledTimes(1);
    expect(setPassword).toHaveBeenCalledWith(first.body.keycloakUserId, body.password, { temporary: false });
    const view = await m365.view(first.body.accountId, "portal");
    expect(view.users).toHaveLength(3);
    expect(view.users.find((u) => u.userPrincipalName.startsWith("admin@"))).toMatchObject({ protected: true });
    const [contract] = await db.select().from(schema.contracts).where(eq(schema.contracts.id, first.body.contractId));
    expect(contract).toMatchObject({ planName: "Básico", users: 5, kind: "soporte" });
    const pa = new Date(contract!.startAt.getTime() - 5 * 3_600_000);
    expect(pa.getUTCDate()).toBe(1);
    expect(await db.select().from(m365SimDirectory).where(eq(m365SimDirectory.msTenantId, first.body.m365.tenantId))).toHaveLength(3);

    // the same e-mail is the same Keycloak user, still bound to the first (live) fixture account: never moved
    const ensureUser = vi.spyOn(kc, "ensureUser").mockRejectedValue(new Error("must not re-bind"));
    ensure.mockImplementation(() => Promise.resolve({ id: first.body.keycloakUserId as string, created: false, refused: "other_account" as const }));
    const refused = await http().post("/api/v1/dev/fixtures/portal").send({ ...body, company: `${PREFIX}Fixture Otra`, m365: false }).expect(409);
    expect(refused.body.errors[0].code).toBe("usuario_en_otra_cuenta");
    expect(ensureUser).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it("the dev portal fixture re-binds an orphan portal user (its account was deleted) and never a staff user", async () => {
    const kc = app.get(KeycloakAdminClient);
    vi.spyOn(kc, "simulated", "get").mockReturnValue(false);
    vi.spyOn(kc, "setPassword").mockResolvedValue();
    const body = { company: `${PREFIX}Fixture Huérfana`, email: "huerfana@portal.test", password: "Fixture-Portal-2026", m365: false };
    const ensure = vi.spyOn(kc, "ensureCustomerUser").mockResolvedValue({ id: "kc-huerfana", created: true });
    const ensureUser = vi.spyOn(kc, "ensureUser").mockResolvedValue({ id: "kc-huerfana", created: false });
    const first = await http().post("/api/v1/dev/fixtures/portal").send(body).expect(201);
    expect(first.body.keycloakUserId).toBe("kc-huerfana");
    expect(ensureUser).not.toHaveBeenCalled();

    // a TEST cleanup deletes the account; Keycloak keeps the user with the dead accountId
    await db.delete(schema.accounts).where(eq(schema.accounts.id, first.body.accountId));
    ensure.mockResolvedValue({ id: "kc-huerfana", created: false, refused: "other_account" });
    const second = await http().post("/api/v1/dev/fixtures/portal").send(body).expect(201);
    expect(second.body.accountId).not.toBe(first.body.accountId);
    expect(second.body.keycloakUserId).toBe("kc-huerfana");
    expect(ensureUser).toHaveBeenCalledTimes(1);
    expect(ensureUser).toHaveBeenCalledWith(expect.objectContaining({ email: "huerfana@portal.test", roles: ["cliente"], attributes: { accountId: second.body.accountId } }));
    const [contact] = await db.select().from(schema.contacts).where(eq(schema.contacts.id, second.body.contactId));
    expect(contact).toMatchObject({ accountId: second.body.accountId, keycloakUserId: "kc-huerfana", portalAccess: true });
    const [acc] = await db.select().from(schema.accounts).where(eq(schema.accounts.id, second.body.accountId));
    expect(acc!.keycloakUserIds).toEqual(["kc-huerfana"]);
    const snaps = await eventsOf(db, testStart, "clientes.cuenta.actualizada.v1", second.body.accountId);
    expect(snaps.some((r) => (payloadOf(r)["contacts"] as { email?: string; portalAccess: boolean }[]).some((c) => c.email === "huerfana@portal.test" && c.portalAccess))).toBe(true);
    expect(JSON.stringify(snaps.map(payloadOf))).not.toContain("kc-huerfana");

    // idempotent afterwards: nothing re-bound again
    const third = await http().post("/api/v1/dev/fixtures/portal").send(body).expect(201);
    expect(third.body).toEqual(second.body);
    expect(ensureUser).toHaveBeenCalledTimes(1);

    // a staff user is never re-bound, even with no live account holding it
    ensure.mockResolvedValue({ id: "kc-equipo", created: false, refused: "staff_role" });
    const staff = await http().post("/api/v1/dev/fixtures/portal").send({ ...body, company: `${PREFIX}Fixture Equipo`, email: "equipo@portal.test" }).expect(409);
    expect(staff.body.errors[0].code).toBe("usuario_en_otra_cuenta");
    expect(ensureUser).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  });
});
