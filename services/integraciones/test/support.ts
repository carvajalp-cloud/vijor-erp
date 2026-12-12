import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import type { ContratoActivado, CuentaCreada, PayloadOf } from "@vijor/events";
import { DB, type Database, bootstrapService, loadEnv, outbox } from "@vijor/service-kit";
import { and, eq, gte, inArray, isNull, like, or } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";

import { signatureHeader } from "../src/domain/signature.js";
import * as schema from "../src/infrastructure/db/index.js";

/** Shared setup of the integraciones integration tests (dev DB, service stopped, ENV_NAME=test, simulated). */
process.env["SERVICE_NAME"] ??= "integraciones";
process.env["ENV_NAME"] = "test";
process.env["AUTH_DISABLED"] = "true";
process.env["NETOPS_MODE"] = "simulated";
process.env["NETOPS_WEBHOOK_SECRET"] = "test-netops-webhook-secret-0123456789";
delete process.env["NETOPS_API_URL"];
delete process.env["NETOPS_API_TOKEN"];
process.env["DATABASE_URL"] ??= "postgresql://integraciones:integraciones_dev_password@localhost:5432/vijor_integraciones";
process.env["NATS_URL"] ??= "nats://localhost:4222";

export const SECRET = "test-netops-webhook-secret-0123456789";
export const RUN = Date.now().toString(36);
export const COMPANY_PREFIX = "TEST Integraciones";
export const testStart = new Date();

export type Db = Database<typeof schema>;

export async function startApp(): Promise<{ app: INestApplication; db: Db }> {
  const env = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  const app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false });
  return { app, db: app.get<Db>(DB) };
}

export const meta = (at = new Date()) => ({ correlationId: uuidv7(), causationId: uuidv7(), occurredAt: at.toISOString() });

export function accountCreated(accountId: string, company: string, sites: { siteId: string; name: string }[]): PayloadOf<typeof CuentaCreada> {
  return {
    accountId,
    company,
    ruc: `155-TEST-${RUN}`,
    dv: "00",
    billingEmail: `integraciones+${RUN}@vijor.test`,
    whatsapp: "+50761120000",
    contacts: [
      {
        contactId: uuidv7(),
        name: "Ana Pérez",
        role: "Gerente",
        phone: "+50760000001",
        email: "ana@cliente.test",
        portalAccess: true,
        keycloakUserId: "kc-test-user",
        temporaryPassword: "Temp-Secret-123!",
      },
      { contactId: uuidv7(), name: "Sin Rol", phone: "+50760000002", portalAccess: false },
    ],
    sites: sites.map((s) => ({ siteId: s.siteId, name: s.name, address: "Calle 50, San Francisco", onsiteCoverage: true })),
    keycloakUserIds: ["kc-test-user"],
  };
}

export function contractActivated(accountId: string, kind: "soporte" | "internet", sites?: string[], contractId = uuidv7()): PayloadOf<typeof ContratoActivado> {
  return {
    accountId,
    contractId,
    salesContractId: uuidv7(),
    kind,
    planCode: kind === "soporte" ? "negocio" : "conecta",
    users: 10,
    visitsIncluded: kind === "soporte" ? 1 : 0,
    slaPolicy: { responseMin: 120, onsiteNextBusinessDay: true },
    startAt: new Date(Date.now() - 86_400_000).toISOString(),
    endAt: new Date(Date.now() + 360 * 86_400_000).toISOString(),
    autoRenew: true,
    ...(sites ? { sites } : {}),
  };
}

/** A signed NetOps delivery posted to the real controller route. */
export function postWebhook(
  app: INestApplication,
  type: string,
  data: unknown,
  opts: { deliveryId: string; secret?: string; t?: number; headerType?: string; version?: number; raw?: string },
) {
  const raw = opts.raw ?? JSON.stringify({ type, version: opts.version ?? 1, occurredAt: new Date().toISOString(), data });
  const t = opts.t ?? Math.floor(Date.now() / 1000);
  return request(app.getHttpServer())
    .post("/api/v1/webhooks/netops")
    .set("content-type", "application/json")
    .set("x-netops-event", opts.headerType ?? type)
    .set("x-netops-delivery", opts.deliveryId)
    .set("x-netops-signature", signatureHeader(opts.secret ?? SECRET, t, raw))
    .send(raw);
}

type OutboxRow = typeof outbox.$inferSelect;
const payloadOf = (r: OutboxRow) => (r.envelope as { payload: Record<string, unknown> }).payload;

/** This run's outbox payloads of one subject that match (by subject and payload, never "the last row"). */
export async function events(db: Db, subject: string, match: (p: Record<string, unknown>) => boolean = () => true): Promise<Record<string, unknown>[]> {
  const rows = await db.select().from(outbox).where(and(eq(outbox.subject, subject), gte(outbox.occurredAt, testStart))).orderBy(outbox.occurredAt);
  return rows.map(payloadOf).filter(match);
}

/** Every subject this run wrote for an account (negative assertions: nothing but ticket.actualizado). */
export async function subjectsFor(db: Db, accountOrTicket: (p: Record<string, unknown>) => boolean): Promise<string[]> {
  const rows = await db.select().from(outbox).where(gte(outbox.occurredAt, testStart));
  return rows.filter((r) => accountOrTicket(payloadOf(r))).map((r) => r.subject);
}

/** Deletes this suite's rows (before and after the run); the controls row is restored by the caller. */
export async function cleanup(db: Db, accountIds: string[]): Promise<void> {
  const own = (await db.select({ id: schema.accountRm.accountId }).from(schema.accountRm).where(like(schema.accountRm.company, `${COMPANY_PREFIX} %`))).map((r) => r.id);
  const ids = [...new Set([...accountIds, ...own])];
  await db.delete(schema.webhookDeliveries).where(or(like(schema.webhookDeliveries.deliveryId, "test-%"), like(schema.webhookDeliveries.deliveryId, "sim-test-%")));
  if (ids.length === 0) return;
  await db.delete(schema.netopsTickets).where(inArray(schema.netopsTickets.accountId, ids));
  await db.delete(schema.usageReports).where(inArray(schema.usageReports.accountId, ids));
  await db.delete(schema.accessRecords).where(inArray(schema.accessRecords.accountId, ids));
  await db.delete(schema.carrierClaims).where(inArray(schema.carrierClaims.accountId, ids));
  await db.delete(schema.technicalReports).where(inArray(schema.technicalReports.accountId, ids));
  await db.delete(schema.simNetopsCustomers).where(inArray(schema.simNetopsCustomers.accountId, ids));
  await db.delete(schema.customerSync).where(inArray(schema.customerSync.accountId, ids));
  await db.delete(schema.accountRm).where(inArray(schema.accountRm.accountId, ids));
}

/** Nothing this run wrote leaves through the relay when the service restarts. */
export async function silenceOutbox(db: Db): Promise<void> {
  await db
    .update(outbox)
    .set({ publishedAt: new Date() })
    .where(and(isNull(outbox.publishedAt), gte(outbox.occurredAt, testStart)));
}
