import "reflect-metadata";
import { ForbiddenException, type INestApplication } from "@nestjs/common";
import { type BaseEnv, DB, type Database, ENV, bootstrapService, loadEnv, outbox } from "@vijor/service-kit";
import { and, gte, inArray, isNull, like } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AccountsService } from "../src/application/accounts.service.js";
import { AccountsController } from "../src/http/accounts.controller.js";
import * as schema from "../src/infrastructure/db/index.js";

/** Onboarding from ventas.contrato.firmado (Keycloak simulated), lifecycle job, guarantee cancellation. */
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
const COMPANY = "TEST Empresa Onboarding, S.A.";

type OutboxRow = typeof outbox.$inferSelect;
const payloadOf = (r: OutboxRow) => (r.envelope as { payload: Record<string, unknown> }).payload;
/** This run's outbox rows about one account (C10: by subject and payload, never "the last row"). */
const eventsOf = async (accountId: string) =>
  (await db.select().from(outbox).where(gte(outbox.occurredAt, testStart))).filter((r) => payloadOf(r)["accountId"] === accountId);

beforeAll(async () => {
  const env = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false });
  db = app.get<Database<typeof schema>>(DB);
  accounts = app.get(AccountsService);
});

afterAll(async () => {
  // N31: nothing this run wrote leaves through the relay when the service restarts
  await db.update(outbox).set({ publishedAt: new Date() }).where(and(isNull(outbox.publishedAt), gte(outbox.occurredAt, testStart)));
  const rows = await db.select({ id: schema.accounts.id }).from(schema.accounts).where(like(schema.accounts.company, "TEST %, S.A."));
  if (rows.length > 0) await db.delete(schema.accounts).where(inArray(schema.accounts.id, rows.map((r) => r.id))); // cascades
  await app.close();
});

const signed = (contractId: string, startAt: Date) => ({
  contractId,
  number: "CON-2026-0099",
  leadId: uuidv7(),
  quoteId: uuidv7(),
  account: {
    company: COMPANY,
    ruc: `155700000-1-${Math.floor(Math.random() * 9000 + 1000)}`,
    dv: "45",
    legalRepresentative: "Ana Pérez",
    billingEmail: `ana+${contractId.slice(-6)}@onboarding.test`,
    whatsapp: "+50761124242",
    contacts: [{ name: "Ana Pérez", role: "Gerente", phone: "+50761124242", email: `ana+${contractId.slice(-6)}@onboarding.test`, portalAccess: true }],
    sites: [{ name: "Sede principal", address: "Calle 50, San Francisco", onsiteCoverage: true }],
  },
  planCode: "negocio",
  planName: "Negocio",
  users: 18,
  visitsIncluded: 2,
  monthlyTotal: { amount: "416.77", currency: "USD" as const },
  termMonths: 12 as const,
  startAt: startAt.toISOString(),
  promoCode: "instalacion_gratis",
  internet: { planCode: "conecta", sites: ["Sede principal"] },
  pdfKey: "contracts/x/CON-2026-0099-firmado.pdf",
  ndaKey: "contracts/x/CON-2026-0099-anexo.pdf",
  signature: { method: "otp_whatsapp" as const, signerName: "Ana Pérez", at: new Date().toISOString(), pdfSha256: "a".repeat(64) },
});

describe("onboarding", () => {
  const salesContractId = uuidv7();
  let accountId: string;

  it("creates the account, contacts (portal user), sites and two contracts, and publishes cuenta.creada + contrato.activado", async () => {
    const r = await db.transaction((tx) => accounts.onboard(tx, signed(salesContractId, new Date())));
    expect(r.created).toBe(true);
    accountId = r.accountId;
    const a = await request(app.getHttpServer()).get(`/api/v1/accounts/${accountId}`).expect(200);
    expect(a.body.company).toBe(COMPANY);
    expect(a.body.contacts[0]).toMatchObject({ portalAccess: true });
    expect(a.body.contacts[0].keycloakUserId).toMatch(/^sim-/);
    expect(a.body.sites).toHaveLength(1);
    expect(a.body.contracts.map((c: { kind: string }) => c.kind).sort()).toEqual(["internet", "soporte"]);
    const mine = await eventsOf(accountId);
    expect(mine.filter((r) => r.subject === "clientes.cuenta.creada.v1")).toHaveLength(1);
    expect(mine.filter((r) => r.subject === "clientes.contrato.activado.v1")).toHaveLength(2);
    expect(mine.filter((r) => r.subject === "clientes.cuenta.actualizada.v1")).toHaveLength(0); // a new account: cuenta.creada only
    const created = mine.find((r) => r.subject === "clientes.cuenta.creada.v1")!;
    expect((created.envelope as { payload: { contacts: { temporaryPassword?: string }[] } }).payload.contacts[0]!.temporaryPassword).toMatch(/^[A-Za-z0-9]{12}$/);
  });

  it("is idempotent on redelivery", async () => {
    const r = await db.transaction((tx) => accounts.onboard(tx, signed(salesContractId, new Date())));
    expect(r).toEqual({ accountId, created: false });
  });

  it("runs the lifecycle: 60-day notice and renewal for an old contract", async () => {
    const old = uuidv7();
    const start = new Date(Date.now() - 400 * 86_400_000); // ended ~35 days ago
    await db.transaction((tx) => accounts.onboard(tx, { ...signed(old, start), internet: undefined, account: { ...signed(old, start).account, company: "TEST Empresa Antigua, S.A." } }));
    const r = await accounts.dailyLifecycle();
    expect(r.renewals).toBeGreaterThanOrEqual(1);
    const contracts = await request(app.getHttpServer()).get("/api/v1/contracts?status=renovado").expect(200);
    const mine = contracts.body.find((c: { salesContractId: string }) => c.salesContractId === old);
    expect(mine).toBeDefined();
    expect(new Date(mine.endAt).getTime()).toBeGreaterThan(Date.now());
  });

  it("cancels inside the guarantee: effective now, withinGuarantee = true, account cancelled when nothing is left", async () => {
    const a = await request(app.getHttpServer()).get(`/api/v1/accounts/${accountId}`).expect(200);
    for (const c of a.body.contracts as { id: string }[]) {
      const res = await request(app.getHttpServer()).post(`/api/v1/contracts/${c.id}/cancel`).send({ reason: "prueba" }).expect(201);
      expect(res.body.withinGuarantee).toBe(true);
    }
    const after = await request(app.getHttpServer()).get(`/api/v1/accounts/${accountId}`).expect(200);
    expect(after.body.status).toBe("cancelado");
    const mine = await eventsOf(accountId);
    expect(mine.filter((r) => r.subject === "clientes.contrato.cancelado.v1")).toHaveLength(2);
    // the account-level change reaches mesa, integraciones and notificaciones once, without credentials (F13.5, trap #45)
    const updated = mine.filter((r) => r.subject === "clientes.cuenta.actualizada.v1");
    expect(updated).toHaveLength(1);
    expect(payloadOf(updated[0]!)).toMatchObject({ accountId, reason: "estado", status: "cancelado" });
    expect(JSON.stringify(updated[0]!.envelope)).not.toMatch(/temporaryPassword|keycloakUserId/);
  });
});

describe("A1 renewal notice data and the dev lifecycle run (CONTRACT A1 §5.7)", () => {
  it("POST /dev/jobs/lifecycle {at, contractId} → ContratoPorVencer with number, kind, termMonths 12 and autoRenew true, for that contract only; validation 400; ENV_NAME=prod → 403 dev_only", async () => {
    const salesContractId = uuidv7();
    const company = "TEST Empresa Renovación A1, S.A.";
    const base = signed(salesContractId, new Date());
    const { accountId } = await db.transaction((tx) => accounts.onboard(tx, { ...base, account: { ...base.account, company } }));
    const a = await request(app.getHttpServer()).get(`/api/v1/accounts/${accountId}`).expect(200);
    const contracts = a.body.contracts as { id: string; kind: string; endAt: string; number: string }[];
    expect(contracts.map((c) => c.kind).sort()).toEqual(["internet", "soporte"]);
    const soporte = contracts.find((c) => c.kind === "soporte")!;
    const internet = contracts.find((c) => c.kind === "internet")!;
    const at = new Date(Date.parse(soporte.endAt) - 59 * 86_400_000).toISOString();

    const http = request(app.getHttpServer());
    await http.post("/api/v1/dev/jobs/lifecycle").send({}).expect(400);
    await http.post("/api/v1/dev/jobs/lifecycle").send({ at, contractId: "no-uuid" }).expect(400);
    const res = await http.post("/api/v1/dev/jobs/lifecycle").send({ at, contractId: soporte.id }).expect(201);
    expect(res.body).toEqual({ notices: 1, renewals: 0, closedAccounts: 0 });

    const notices = (await eventsOf(accountId)).filter((r) => r.subject === "clientes.contrato.por_vencer.v1");
    expect(notices).toHaveLength(1);
    expect(payloadOf(notices[0]!)).toMatchObject({ accountId, contractId: soporte.id, number: "CON-2026-0099", kind: "soporte", termMonths: 12, autoRenew: true });
    // only that contract: the internet row of the same signed contract was not touched
    const after = await request(app.getHttpServer()).get(`/api/v1/accounts/${accountId}`).expect(200);
    const rows = after.body.contracts as { id: string; status: string; noticeSentAt: string | null }[];
    expect(rows.find((c) => c.id === soporte.id)?.status).toBe("por_vencer");
    expect(rows.find((c) => c.id === internet.id)?.status).toBe("activo");

    // the same instant again → nothing new (the notice is sent once)
    expect((await http.post("/api/v1/dev/jobs/lifecycle").send({ at, contractId: soporte.id }).expect(201)).body).toEqual({ notices: 0, renewals: 0, closedAccounts: 0 });
    // the internet row of the same number gets its own event; notificaciones deduplicates by number (D39)
    await http.post("/api/v1/dev/jobs/lifecycle").send({ at, contractId: internet.id }).expect(201);
    const both = (await eventsOf(accountId)).filter((r) => r.subject === "clientes.contrato.por_vencer.v1").map(payloadOf);
    expect(both.map((p) => p["kind"]).sort()).toEqual(["internet", "soporte"]);
    expect(new Set(both.map((p) => p["number"]))).toEqual(new Set(["CON-2026-0099"]));

    // the dev gate (C8): refused outside dev|test
    const prod = new AccountsController(accounts, { ...app.get<BaseEnv>(ENV), ENV_NAME: "prod" });
    let refused: unknown;
    try {
      void prod.devLifecycle({ at: new Date(at), contractId: soporte.id });
    } catch (e) {
      refused = e;
    }
    expect(refused).toBeInstanceOf(ForbiddenException);
    expect((refused as ForbiddenException).getResponse()).toMatchObject({ errors: [{ code: "dev_only" }] });
  });
});
