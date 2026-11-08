import "reflect-metadata";

import type { INestApplication } from "@nestjs/common";
import { DB, type Database, ENV, PdfService, StorageService, bootstrapService, encodeDevUser, loadEnv, outbox } from "@vijor/service-kit";
import { and, desc, eq, gte, inArray, isNull, like } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import { vi } from "vitest";

import { ReadModelsService } from "../src/application/read-models.service.js";
import type { EventMeta, RepEnv } from "../src/application/support.js";
import { SweepService } from "../src/application/sweep.service.js";
import * as schema from "../src/infrastructure/db/index.js";

/**
 * Shared by the reportes integration files (§16.2): dev stack, `listen: false`, `ENV_NAME=test`, `AUTH_DISABLED=true`;
 * data prefixed `TEST `; outbox asserted by subject + payload; the running reportes is stopped while they run and the
 * run's `reportes.*` outbox rows are marked published in `afterAll`. Periods are far in the future (2030–2031) so no
 * live report of the shared dev database is ever touched.
 */
export type RepTestDb = Database<typeof schema>;

/** The PDF footer must come from env (§19 M10): these test values, never a literal number or RUC. */
export const TEST_ISSUER = { name: "TEST EMISOR, S.A.", ruc: "TEST-RUC-424242", dv: "77", whatsapp: "+507 6000-0042" };

export function setTestEnv(): void {
  process.env["SERVICE_NAME"] ??= "reportes";
  process.env["ENV_NAME"] = "test";
  process.env["AUTH_DISABLED"] = "true";
  process.env["DATABASE_URL"] ??= "postgresql://reportes:reportes_dev_password@localhost:5432/vijor_reportes";
  process.env["NATS_URL"] ??= "nats://localhost:4222";
  process.env["REPORTS_ENABLED"] = "true";
  process.env["PORTAL_URL"] = "http://localhost:3102";
  process.env["ISSUER_NAME"] = TEST_ISSUER.name;
  process.env["ISSUER_RUC"] = TEST_ISSUER.ruc;
  process.env["ISSUER_DV"] = TEST_ISSUER.dv;
  process.env["VIJOR_WHATSAPP_DISPLAY"] = TEST_ISSUER.whatsapp;
}

export interface Booted {
  app: INestApplication;
  db: RepTestDb;
  env: RepEnv;
  sweep: SweepService;
  rm: ReadModelsService;
  since: Date;
}

export async function bootRep(): Promise<Booted> {
  setTestEnv();
  const env = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  const app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false });
  const sweep = app.get(SweepService);
  sweep.lagWaitMs = 0;
  return { app, db: app.get<RepTestDb>(DB), env: app.get<RepEnv>(ENV), sweep, rm: app.get(ReadModelsService), since: new Date(Date.now() - 1000) };
}

/** Files that only assert rows stub Gotenberg and Garage (≤ 2 real PDFs per file, §16.2). */
export function stubPdf(app: INestApplication): void {
  vi.spyOn(app.get(PdfService), "fromHtml").mockResolvedValue(Buffer.from("%PDF-1.4 TEST reportes"));
  vi.spyOn(app.get(StorageService), "put").mockImplementation((bucket, key) => Promise.resolve({ bucket, key }));
  vi.spyOn(app.get(StorageService), "get").mockResolvedValue(Buffer.from("%PDF-1.4 TEST reportes"));
}

export function meta(occurredAt = new Date()): EventMeta {
  return { correlationId: uuidv7(), causationId: uuidv7(), occurredAt: occurredAt.toISOString() };
}

export const stamp = () => `${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;

/** UTC instant of a Panamá wall-clock time (UTC−5). */
export const pa = (y: number, m: number, d: number, h = 0, min = 0) => new Date(Date.UTC(y, m - 1, d, h + 5, min));

export interface SeededAccount {
  accountId: string;
  contractId: string;
  company: string;
}

/**
 * A TEST account and one support contract through the real read-model handlers (`cuenta.creada`, `contrato.activado`).
 * `start` defaults to 2030-11-10 (eligible for 2030-11 and later).
 */
export async function seedAccount(
  b: Pick<Booted, "db" | "rm">,
  opts: { company?: string; start?: Date; end?: Date; whatsapp?: string | null; billingEmail?: string | null } = {},
): Promise<SeededAccount> {
  const accountId = uuidv7();
  const contractId = uuidv7();
  const company = opts.company ?? `TEST WP Rep ${stamp()}`;
  const start = opts.start ?? pa(2030, 11, 10, 9);
  const end = opts.end ?? new Date(start.getTime() + 365 * 86_400_000);
  await b.db.transaction(async (tx) => {
    await b.rm.onAccountCreated(
      tx,
      {
        accountId,
        company,
        ruc: "TEST-8-888-888",
        dv: "11",
        billingEmail: "facturas@vijor.test",
        whatsapp: "50760000000",
        contacts: [{ contactId: uuidv7(), name: "TEST Contacto", portalAccess: true, temporaryPassword: "NUNCA-SE-GUARDA-1" }],
        sites: [],
        keycloakUserIds: [],
      },
      meta(),
    );
    await b.rm.onContractActivated(
      tx,
      {
        accountId,
        contractId,
        salesContractId: uuidv7(),
        kind: "soporte",
        planCode: "negocio",
        planName: "Negocio",
        users: 12,
        visitsIncluded: 2,
        slaPolicy: { responseMin: 120, onsiteNextBusinessDay: true },
        startAt: start.toISOString(),
        endAt: end.toISOString(),
        autoRenew: true,
        number: `CT-TEST-${stamp()}`,
      },
      meta(),
    );
    if (opts.whatsapp !== undefined || opts.billingEmail !== undefined) {
      await tx
        .update(schema.accountRm)
        .set({ ...(opts.whatsapp !== undefined ? { whatsapp: opts.whatsapp } : {}), ...(opts.billingEmail !== undefined ? { billingEmail: opts.billingEmail } : {}) })
        .where(eq(schema.accountRm.accountId, accountId));
    }
  });
  return { accountId, contractId, company };
}

/** The dev identity header of a portal user of `accountId` (D5). */
export function asCustomer(accountId: string, extra: { roles?: ("cliente" | "admin" | "coordinador")[]; clientId?: "portal" | "erp"; noAccount?: boolean } = {}) {
  return {
    "x-vijor-dev-user": encodeDevUser({
      sub: `test-${accountId.slice(-8)}`,
      name: "TEST Cliente",
      email: "cliente@vijor.test",
      roles: extra.roles ?? ["cliente"],
      ...(extra.noAccount ? {} : { accountId }),
      clientId: extra.clientId ?? "portal",
    }),
  };
}

/** Payloads of `subject` written since `since` that match (never "the last row"). */
export async function outboxPayloads(db: RepTestDb, subject: string, since: Date, match: (p: Record<string, unknown>) => boolean = () => true): Promise<Record<string, unknown>[]> {
  const rows = await db
    .select()
    .from(outbox)
    .where(and(eq(outbox.subject, subject), gte(outbox.occurredAt, since)))
    .orderBy(desc(outbox.occurredAt))
    .limit(500);
  return rows.map((r) => (r.envelope as { payload: Record<string, unknown> }).payload).filter(match);
}

export const forAccount = (accountId: string) => (p: Record<string, unknown>) => p["accountId"] === accountId;

export async function reportRows(db: RepTestDb, accountId: string) {
  return db.select().from(schema.monthlyReports).where(eq(schema.monthlyReports.accountId, accountId));
}

/** Deletes every row of the given accounts in every table, and marks the run's `reportes.*` outbox rows published. */
export async function cleanup(db: RepTestDb, accountIds: readonly string[], since: Date): Promise<void> {
  const ids = [...accountIds];
  if (ids.length > 0) {
    const s = schema;
    await db.delete(s.monthlyReports).where(inArray(s.monthlyReports.accountId, ids));
    await db.delete(s.accessLog).where(inArray(s.accessLog.accountId, ids));
    await db.delete(s.m365ChangeRm).where(inArray(s.m365ChangeRm.accountId, ids));
    await db.delete(s.creditNoteRm).where(inArray(s.creditNoteRm.accountId, ids));
    await db.delete(s.invoiceRm).where(inArray(s.invoiceRm.accountId, ids));
    await db.delete(s.equipmentRm).where(inArray(s.equipmentRm.accountId, ids));
    await db.delete(s.deviceCountRm).where(inArray(s.deviceCountRm.accountId, ids));
    await db.delete(s.backupDayRm).where(inArray(s.backupDayRm.accountId, ids));
    await db.delete(s.linkIncidentRm).where(inArray(s.linkIncidentRm.accountId, ids));
    await db.delete(s.alertRm).where(inArray(s.alertRm.accountId, ids));
    await db.delete(s.visitRm).where(inArray(s.visitRm.accountId, ids));
    await db.delete(s.ticketRm).where(inArray(s.ticketRm.accountId, ids));
    await db.delete(s.contractRm).where(inArray(s.contractRm.accountId, ids));
    await db.delete(s.accountRm).where(inArray(s.accountRm.accountId, ids));
  }
  await db
    .update(outbox)
    .set({ publishedAt: new Date() })
    .where(and(like(outbox.subject, "reportes.%"), gte(outbox.occurredAt, since), isNull(outbox.publishedAt)));
}
