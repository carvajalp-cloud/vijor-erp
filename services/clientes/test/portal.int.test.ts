import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { DB, DEV_USER_HEADER, type Database, KeycloakAdminClient, bootstrapService, encodeDevUser, loadEnv } from "@vijor/service-kit";
import { eq, inArray } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { AccountsService } from "../src/application/accounts.service.js";
import { GRAPH_DIRECTORY } from "../src/application/m365.service.js";
import * as schema from "../src/infrastructure/db/index.js";
import type { SimulatedGraphDirectory } from "../src/infrastructure/graph/index.js";

import { PREFIX, asCustomer, cleanup, eventsOf, linkSim, makeAccount, payloadOf, setTestEnv, signed, waitFor } from "./p5-helpers.js";

/** Phase 5 portal isolation (CONTRACT D3/D4, §16.2 MUST), access-log recording and the onboarding guard (§19 B4). */
setTestEnv();

const testStart = new Date();
const tenants: string[] = [];
let app: INestApplication;
let db: Database<typeof schema>;
let accounts: AccountsService;
let sim: SimulatedGraphDirectory;
let A: string;
let B: string;
let other: string;
const emailA = "ana@aislamiento-a.test";
const emailB = "beto@aislamiento-b.test";
let domainA: string;
let domainB: string;
let userOfB: string;

const http = () => request(app.getHttpServer());
const devUser = (u: Parameters<typeof encodeDevUser>[0]) => ({ [DEV_USER_HEADER]: encodeDevUser(u) });

beforeAll(async () => {
  const env = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false });
  // listen once: supertest then reuses this server instead of opening/closing one per request (aborted requests race)
  await app.listen(0, "127.0.0.1");
  db = app.get<Database<typeof schema>>(DB);
  accounts = app.get(AccountsService);
  sim = app.get<SimulatedGraphDirectory>(GRAPH_DIRECTORY);
  A = await makeAccount(db, accounts, `${PREFIX}Aislamiento A`, emailA);
  B = await makeAccount(db, accounts, `${PREFIX}Aislamiento B`, emailB);
  ({ domain: domainA } = await linkSim(app, sim, A, [{ userPrincipalName: "uno@D", displayName: "Uno A" }], tenants));
  ({ domain: domainB } = await linkSim(app, sim, B, [{ userPrincipalName: "dos@D", displayName: "Dos B" }], tenants));
  const [u] = await db.select().from(schema.m365Users).where(eq(schema.m365Users.accountId, B));
  userOfB = u!.id;
  // an account of another tenant, with a mirror row: never visible through this service's tenant
  other = uuidv7();
  await db.insert(schema.accounts).values({ id: other, company: `${PREFIX}Otro tenant`, ruc: `OTRO-${other.slice(-8)}`, dv: "1", billingEmail: "x@otro.test", whatsapp: "+50760000000", tenantId: "otro" });
  await db.insert(schema.m365Users).values({ id: uuidv7(), accountId: A, graphUserId: "otro-1", userPrincipalName: `otro@${domainA}`, upnNorm: `otro@${domainA}`, displayName: "Otro tenant", enabled: true, licensed: true, source: "sync", tenantId: "otro" });
});

afterAll(async () => {
  vi.restoreAllMocks();
  await cleanup(db, testStart, tenants);
  await app.close();
});

describe("portal isolation (D3, D4)", () => {
  it("/portal/me answers only the token's account", async () => {
    const a = await http().get("/api/v1/portal/me").set(asCustomer(A, emailA)).expect(200);
    expect(a.body).toMatchObject({ accountId: A, company: `${PREFIX}Aislamiento A`, billingEmail: emailA, m365: { linked: true, portalChangesEnabled: true } });
    expect(a.body.sites).toEqual([expect.objectContaining({ name: "Sede principal" })]);
    expect(a.body.contracts).toEqual([expect.objectContaining({ kind: "soporte", planName: "Básico", users: 5 })]);
    expect(JSON.stringify(a.body)).not.toMatch(/keycloak|temporaryPassword|contacts/i);
    const b = await http().get("/api/v1/portal/me").set(asCustomer(B, emailB)).expect(200);
    expect(b.body.accountId).toBe(B);
  });

  it("/portal/m365 lists only the account's users (never another account's or another tenant's)", async () => {
    const view = await http().get("/api/v1/portal/m365").set(asCustomer(A, emailA)).expect(200);
    const upns = (view.body.users as { userPrincipalName: string }[]).map((u) => u.userPrincipalName);
    expect(upns).toEqual([`uno@${domainA}`]);
    expect(JSON.stringify(view.body)).not.toContain(domainB);
    expect(view.body).not.toHaveProperty("tenantId");
    expect(view.body).not.toHaveProperty("protectedUpns");
  });

  it("an id of another account → 404 (never 403); a token account of another tenant → 404", async () => {
    const res = await http().post(`/api/v1/portal/m365/users/${userOfB}/disable`).set(asCustomer(A, emailA)).send({ clientRequestId: uuidv7() }).expect(404);
    expect(res.body.errors[0].code).toBe("no_encontrado");
    const [still] = await db.select().from(schema.m365Users).where(eq(schema.m365Users.id, userOfB));
    expect(still?.enabled).toBe(true);
    await http().get("/api/v1/portal/me").set(asCustomer(other, "x@otro.test")).expect(404);
  });

  it("dev admin, cliente without accountId, admin+cliente, coordinador+cliente and clientId erp → 403 solo_clientes on every portal endpoint", async () => {
    const callers = [
      {},
      asCustomer(A, emailA, { accountId: null }),
      asCustomer(A, emailA, { roles: ["admin", "cliente"] }),
      asCustomer(A, emailA, { roles: ["coordinador", "cliente"] }),
      asCustomer(A, emailA, { clientId: "erp" }),
      devUser({ sub: "x", roles: ["cliente"], accountId: A, clientId: "tecnico" }),
    ];
    for (const headers of callers) {
      for (const r of [
        http().get("/api/v1/portal/me").set(headers),
        http().get("/api/v1/portal/m365").set(headers),
        http().post("/api/v1/portal/m365/users").set(headers).send({ clientRequestId: uuidv7(), firstName: "No", lastName: "Debe", alias: "no.debe" }),
        http().post(`/api/v1/portal/m365/users/${userOfB}/disable`).set(headers).send({ clientRequestId: uuidv7() }),
      ]) {
        const res = await r;
        expect(res.status).toBe(403);
        expect(res.body).toMatchObject({ errors: [{ code: "solo_clientes", message: "Esta sección es solo para clientes" }] });
      }
    }
    // nothing was created by the refused calls
    const [none] = await db.select().from(schema.m365Users).where(eq(schema.m365Users.upnNorm, `no.debe@${domainA}`));
    expect(none).toBeUndefined();
  });

  it("an invalid dev header → 401", async () => {
    await http().get("/api/v1/portal/me").set(DEV_USER_HEADER, "no-es-json").expect(401);
  });
});

describe("access log (D14, D15)", () => {
  it("two staff reads of GET /accounts/:id → one clientes.consulta.registrada; a portal read → one cliente/portal row", async () => {
    await http().get(`/api/v1/accounts/${A}`).expect(200);
    await http().get(`/api/v1/accounts/${A}`).expect(200);
    await http().get(`/api/v1/accounts/${A}/user-counts`).expect(200);
    await http().get("/api/v1/portal/me").set(asCustomer(A, emailA)).expect(200);
    await http().get("/api/v1/portal/me").set(asCustomer(A, emailA)).expect(200);
    const rows = await waitFor(async () => {
      const r = (await eventsOf(db, testStart, "clientes.consulta.registrada.v1", A)).map(payloadOf);
      return r.length >= 3 ? r : null;
    });
    await new Promise((r) => setTimeout(r, 300));
    const all = (await eventsOf(db, testStart, "clientes.consulta.registrada.v1", A)).map(payloadOf);
    expect(rows.length).toBeGreaterThanOrEqual(3);
    const staffCuenta = all.filter((p) => p["resource"] === "cuenta" && (p["actor"] as { kind: string }).kind === "staff");
    expect(staffCuenta).toHaveLength(1);
    expect(staffCuenta[0]).toMatchObject({ action: "consulta", actor: { sub: "dev", app: "api" } });
    expect(all.filter((p) => p["resource"] === "contratos")).toHaveLength(1);
    const portal = all.filter((p) => (p["actor"] as { kind: string }).kind === "cliente" && p["resource"] === "cuenta");
    expect(portal).toEqual([expect.objectContaining({ resource: "cuenta", actor: expect.objectContaining({ app: "portal", email: emailA }) })]);
    // B never appears in A's rows
    expect(all.every((p) => p["accountId"] === A)).toBe(true);
  });
});

describe("onboarding guard (§19 B4, O8)", () => {
  const refusedOnboard = async (company: string, email: string, refused: "staff_role" | "other_account") => {
    const kc = app.get(KeycloakAdminClient);
    const spy = vi.spyOn(kc, "ensureCustomerUser").mockResolvedValueOnce({ id: "kc-existing", created: false, refused });
    const r = await db.transaction((tx) => accounts.onboard(tx, signed(company, email)));
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ email, accountId: r.accountId, roles: ["cliente"] }));
    return r.accountId;
  };

  it("a contact that is another account's user or staff is stored without portal access, no password, no user id", async () => {
    for (const reason of ["other_account", "staff_role"] as const) {
      const email = `${reason}@guardia.test`;
      const accountId = await refusedOnboard(`${PREFIX}Guardia ${reason}`, email, reason);
      const [contact] = await db.select().from(schema.contacts).where(eq(schema.contacts.accountId, accountId));
      expect(contact).toMatchObject({ portalAccess: false, keycloakUserId: null, email });
      const [account] = await db.select().from(schema.accounts).where(eq(schema.accounts.id, accountId));
      expect(account?.keycloakUserIds).toEqual([]);
      const created = (await eventsOf(db, testStart, "clientes.cuenta.creada.v1", accountId)).map(payloadOf);
      expect(created).toHaveLength(1);
      const contacts = created[0]!["contacts"] as Record<string, unknown>[];
      expect(contacts[0]).toMatchObject({ portalAccess: false });
      expect(contacts[0]).not.toHaveProperty("temporaryPassword");
      expect(contacts[0]).not.toHaveProperty("keycloakUserId");
    }
  });

  it("a new contact still gets its portal user (unchanged behaviour)", async () => {
    const accountId = await makeAccount(db, accounts, `${PREFIX}Guardia nuevo`, "nuevo@guardia.test");
    const [contact] = await db.select().from(schema.contacts).where(eq(schema.contacts.accountId, accountId));
    expect(contact).toMatchObject({ portalAccess: true, keycloakUserId: expect.stringMatching(/^sim-/) });
    const created = (await eventsOf(db, testStart, "clientes.cuenta.creada.v1", accountId)).map(payloadOf);
    expect((created[0]!["contacts"] as Record<string, unknown>[])[0]!["temporaryPassword"]).toMatch(/^[A-Za-z0-9]{12}$/);
  });

  it("other-tenant fixtures are removed", async () => {
    await db.delete(schema.m365Users).where(inArray(schema.m365Users.graphUserId, ["otro-1"]));
    await db.delete(schema.accounts).where(eq(schema.accounts.id, other));
  });
});
