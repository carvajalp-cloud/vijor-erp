import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { DB, type Database, bootstrapService, loadEnv, outbox } from "@vijor/service-kit";
import { desc, inArray, like } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AccountsService } from "../src/application/accounts.service.js";
import * as schema from "../src/infrastructure/db/index.js";

/** Onboarding from ventas.contrato.firmado (Keycloak simulated), lifecycle job, guarantee cancellation. */
process.env["SERVICE_NAME"] ??= "clientes";
process.env["ENV_NAME"] = "test";
process.env["AUTH_DISABLED"] = "true";
process.env["KEYCLOAK_ADMIN_MODE"] = "simulated";
delete process.env["REDIS_URL"]; // jobs disabled in tests
process.env["DATABASE_URL"] ??= "postgresql://clientes:clientes_dev_password@localhost:5432/vijor_clientes";
process.env["NATS_URL"] ??= "nats://localhost:4222";

let app: INestApplication;
let db: Database<typeof schema>;
let accounts: AccountsService;
const COMPANY = "TEST Empresa Onboarding, S.A.";

beforeAll(async () => {
  const env = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false });
  db = app.get<Database<typeof schema>>(DB);
  accounts = app.get(AccountsService);
});

afterAll(async () => {
  const rows = await db.select({ id: schema.accounts.id }).from(schema.accounts).where(like(schema.accounts.company, "TEST %"));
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
    const subjects = (await db.select({ subject: outbox.subject }).from(outbox).orderBy(desc(outbox.occurredAt)).limit(3)).map((r) => r.subject);
    expect(subjects).toContain("clientes.cuenta.creada.v1");
    expect(subjects.filter((s) => s === "clientes.contrato.activado.v1")).toHaveLength(2);
    const created = (await db.select().from(outbox).orderBy(desc(outbox.occurredAt)).limit(3)).find((r) => r.subject === "clientes.cuenta.creada.v1")!;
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
    const subjects = (await db.select({ subject: outbox.subject }).from(outbox).orderBy(desc(outbox.occurredAt)).limit(2)).map((r) => r.subject);
    expect(subjects).toEqual(["clientes.contrato.cancelado.v1", "clientes.contrato.cancelado.v1"]);
  });
});
