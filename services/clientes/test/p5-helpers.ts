import { randomUUID } from "node:crypto";

import type { INestApplication } from "@nestjs/common";
import { DEV_USER_HEADER, type Database, encodeDevUser, outbox } from "@vijor/service-kit";
import { and, gte, inArray, isNull, like } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";

import type { AccountsService } from "../src/application/accounts.service.js";
import * as schema from "../src/infrastructure/db/index.js";
import { type SimSeedUser, type SimulatedGraphDirectory, m365SimDirectory, simulatedSkuId } from "../src/infrastructure/graph/index.js";

/** Phase 5 integration helpers (clientes). Every company starts with the held prefix "TEST WP " (CONTRACT D29). */
export const PREFIX = "TEST WP C5 ";

export function setTestEnv(): void {
  process.env["SERVICE_NAME"] = "clientes";
  process.env["ENV_NAME"] = "test";
  process.env["AUTH_DISABLED"] = "true";
  process.env["KEYCLOAK_ADMIN_MODE"] = "simulated";
  process.env["GRAPH_MODE"] = "simulated";
  process.env["M365_SWEEP_MS"] = "3600000"; // the tests drive the sweep themselves
  process.env["PORTAL_MFA_ENFORCED"] = "false";
  delete process.env["REDIS_URL"]; // jobs disabled in tests
  process.env["DATABASE_URL"] ??= "postgresql://clientes:clientes_dev_password@localhost:5432/vijor_clientes";
  process.env["NATS_URL"] ??= "nats://localhost:4222";
}

export type OutboxRow = typeof outbox.$inferSelect;
export const payloadOf = (r: OutboxRow) => (r.envelope as { payload: Record<string, unknown> }).payload;

export const signed = (company: string, email: string, salesContractId = uuidv7()) => ({
  contractId: salesContractId,
  number: "CON-2026-0505",
  leadId: uuidv7(),
  quoteId: uuidv7(),
  account: {
    company,
    ruc: `155799999-5-${Math.floor(Math.random() * 900000 + 100000)}`,
    dv: "12",
    legalRepresentative: "Ana Pérez",
    billingEmail: email,
    whatsapp: "+50761120505",
    contacts: [{ name: "Ana Pérez", role: "Gerente", phone: "+50761120505", email, portalAccess: true }],
    sites: [{ name: "Sede principal", address: "Calle 50, San Francisco", onsiteCoverage: true }],
  },
  planCode: "basico",
  planName: "Básico",
  users: 5,
  visitsIncluded: 1,
  monthlyTotal: { amount: "0.00", currency: "USD" as const },
  termMonths: 12 as const,
  startAt: new Date().toISOString(),
  pdfKey: "contracts/x/CON-2026-0505-firmado.pdf",
  ndaKey: "contracts/x/CON-2026-0505-anexo.pdf",
  signature: { method: "otp_whatsapp" as const, signerName: "Ana Pérez", at: new Date().toISOString(), pdfSha256: "b".repeat(64) },
});

export async function makeAccount(db: Database<typeof schema>, accounts: AccountsService, company: string, email: string): Promise<string> {
  const r = await db.transaction((tx) => accounts.onboard(tx, signed(company, email)));
  return r.accountId;
}

/** A customer of the portal (dev identity header, CONTRACT D5). */
export function asCustomer(accountId: string, email: string, extra: Partial<{ roles: ("cliente" | "admin" | "coordinador")[]; clientId: "portal" | "erp"; accountId: string | null }> = {}) {
  const user: Parameters<typeof encodeDevUser>[0] = {
    sub: `test-${accountId.slice(-8)}`,
    name: "Ana Pérez",
    email,
    roles: extra.roles ?? ["cliente"],
    clientId: extra.clientId ?? "portal",
  };
  if (extra.accountId !== null) user.accountId = extra.accountId ?? accountId;
  return { [DEV_USER_HEADER]: encodeDevUser(user) };
}

/** Seeds a simulated Microsoft directory (`@D` in a UPN = its domain) and links it to the account as staff. */
export async function linkSim(
  app: INestApplication,
  sim: SimulatedGraphDirectory,
  accountId: string,
  seeds: SimSeedUser[],
  tenants: string[],
): Promise<{ msTenantId: string; domain: string }> {
  const msTenantId = randomUUID();
  tenants.push(msTenantId);
  const domain = `t${msTenantId.slice(0, 8)}.onmicrosoft.com`;
  for (const s of seeds) await sim.seedUser(msTenantId, { ...s, userPrincipalName: s.userPrincipalName.replace("@D", `@${domain}`) });
  await request(app.getHttpServer())
    .put(`/api/v1/accounts/${accountId}/m365`)
    .send({ msTenantId, domain, defaultSkuId: simulatedSkuId(msTenantId), portalChangesEnabled: true })
    .expect(200);
  return { msTenantId, domain };
}

/** This run's outbox rows of one subject about one account. */
export async function eventsOf(db: Database<typeof schema>, since: Date, subject: string, accountId: string): Promise<OutboxRow[]> {
  const rows = await db.select().from(outbox).where(and(gte(outbox.occurredAt, since), inArray(outbox.subject, [subject])));
  return rows.filter((r) => payloadOf(r)["accountId"] === accountId);
}

export async function waitFor<T>(fn: () => Promise<T | undefined | null | false>, ms = 10_000): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > until) throw new Error("waitFor timed out");
    await new Promise((r) => setTimeout(r, 200));
  }
}

/** afterAll: nothing of this run leaves through the relay; the run's accounts (cascade) and simulated directories go. */
export async function cleanup(db: Database<typeof schema>, since: Date, tenants: string[]): Promise<void> {
  await db.update(outbox).set({ publishedAt: new Date() }).where(and(isNull(outbox.publishedAt), gte(outbox.occurredAt, since)));
  const rows = await db.select({ id: schema.accounts.id }).from(schema.accounts).where(like(schema.accounts.company, `${PREFIX}%`));
  if (rows.length > 0) await db.delete(schema.accounts).where(inArray(schema.accounts.id, rows.map((r) => r.id)));
  if (tenants.length > 0) await db.delete(m365SimDirectory).where(inArray(m365SimDirectory.msTenantId, tenants));
}
