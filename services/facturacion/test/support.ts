import "reflect-metadata";

import type { INestApplication } from "@nestjs/common";
import type { PriceTerms } from "@vijor/events";
import { DB, type Database, ENV, PdfService, StorageService, bootstrapService, loadEnv, outbox } from "@vijor/service-kit";
import { and, desc, eq, gte, inArray, isNull, like } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import { vi } from "vitest";

import { samplePriceTerms } from "../src/application/fixtures.service.js";
import { MethodsService } from "../src/application/methods.service.js";
import { PaymentsService } from "../src/application/payments.service.js";
import { ReadModelService } from "../src/application/read-model.service.js";
import { SettingsService } from "../src/application/settings.service.js";
import { SubscriptionsService } from "../src/application/subscriptions.service.js";
import type { EventMeta, FacturacionEnv } from "../src/application/support.js";
import { SweepService } from "../src/application/sweep.service.js";
import { fullMonth } from "../src/domain/recurring.js";
import { termsOf } from "../src/domain/terms.js";
import { addMonths } from "../src/domain/time.js";
import * as schema from "../src/infrastructure/db/index.js";

/**
 * Shared by the facturacion integration files (§14.2): dev stack, `listen: false`, `ENV_NAME=test`, `AUTH_DISABLED=true`,
 * simulated gateways and PAC; data prefixed `TEST `; outbox asserted by subject + payload; the running facturacion is
 * stopped while they run and their outbox rows are marked published in `afterAll`.
 */
export type FactTestDb = Database<typeof schema>;
export const TEST_COMPANY = "TEST Fact";

export function setTestEnv(): void {
  process.env["SERVICE_NAME"] ??= "facturacion";
  process.env["ENV_NAME"] = "test";
  process.env["AUTH_DISABLED"] = "true";
  process.env["DATABASE_URL"] ??= "postgresql://facturacion:facturacion_dev_password@localhost:5432/vijor_facturacion";
  process.env["NATS_URL"] ??= "nats://localhost:4222";
  process.env["BILLING_ENABLED"] = "true";
  process.env["BILLING_COUNTED_USERS"] = "true";
  process.env["PAYMENTS_MODE"] = "simulated";
  process.env["PAC_MODE"] = "simulated";
}

export interface Booted {
  app: INestApplication;
  db: FactTestDb;
  env: FacturacionEnv;
  sweep: SweepService;
}

export async function bootFact(): Promise<Booted> {
  setTestEnv();
  const env = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  const app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false });
  return { app, db: app.get<FactTestDb>(DB), env: app.get<FacturacionEnv>(ENV), sweep: app.get(SweepService) };
}

/** §17.6: files that only assert lines/flows stub Gotenberg and Garage (≤ 3 real PDFs per file). */
export function stubPdf(app: INestApplication): void {
  vi.spyOn(app.get(PdfService), "fromHtml").mockResolvedValue(Buffer.from("%PDF-1.4 TEST"));
  vi.spyOn(app.get(StorageService), "put").mockImplementation((bucket, key) => Promise.resolve({ bucket, key }));
}

export function meta(occurredAt = new Date()): EventMeta {
  return { correlationId: uuidv7(), causationId: uuidv7(), occurredAt: occurredAt.toISOString() };
}

const stamp = () => `${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;

export interface Seeded {
  accountId: string;
  salesContractId: string;
  supportContractId: string | null;
  internetContractId: string | null;
  /** A3: the productos row (present when `pt.items` is given and `productos` is not false). */
  productosContractId: string | null;
  subscriptionId: string;
  company: string;
}

/**
 * A TEST account in `account_rm` and a signed contract through the real `clientes.contrato.activado` handler.
 * Default = S1 (Negocio 17 users + Conecta 1 site, combo 10 %, installation 200 waived, SLA 10/100).
 */
export async function seedSubscription(
  app: INestApplication,
  db: FactTestDb,
  opts: {
    start: Date;
    users?: number;
    support?: boolean;
    internet?: boolean;
    pt?: Partial<PriceTerms>;
    signedTotal?: string | null;
    ruc?: string;
    template?: string | null;
    withAccount?: boolean;
    /** A3: false = do not activate the productos row even when `pt.items` has lines (the "waits for the row" case). */
    productos?: boolean;
  },
): Promise<Seeded> {
  const accountId = uuidv7();
  const salesContractId = uuidv7();
  const company = `${TEST_COMPANY} ${stamp()}, S.A.`;
  const withSupport = opts.support ?? true;
  const withInternet = opts.internet ?? true;
  const base = samplePriceTerms(opts.start);
  const pt: PriceTerms = { ...base, ...opts.pt };
  if (!withSupport) delete (pt as { supportPlan?: unknown }).supportPlan;
  if (!withInternet) {
    delete (pt as { internetPlan?: unknown }).internetPlan;
    delete (pt as { comboPercent?: unknown }).comboPercent;
  }
  const users = opts.users ?? 17;
  const signed = opts.signedTotal === undefined ? fullMonth(termsOf(pt), withSupport ? users : 0, withInternet ? 1 : 0).total : opts.signedTotal;
  const subs = app.get(SubscriptionsService);
  const readModel = app.get(ReadModelService);
  const supportContractId = withSupport ? uuidv7() : null;
  const internetContractId = withInternet ? uuidv7() : null;
  const productosContractId = (pt.items?.length ?? 0) > 0 && opts.productos !== false ? uuidv7() : null;
  let subscriptionId = "";
  await db.transaction(async (tx) => {
    if (opts.withAccount !== false) {
      await readModel.applyAccountCreated(
        tx,
        {
          accountId,
          company,
          ruc: opts.ruc ?? `TEST-155-${stamp()}`,
          dv: "00",
          billingEmail: "facturas@vijor.test",
          whatsapp: `5076${String(Date.now()).slice(-7)}`,
          contacts: [],
          sites: [],
          keycloakUserIds: [],
        },
        meta(),
      );
    }
    const common = {
      accountId,
      salesContractId,
      visitsIncluded: 1,
      slaPolicy: { responseMin: 120, onsiteNextBusinessDay: true },
      startAt: opts.start.toISOString(),
      endAt: addMonths(opts.start, 12).toISOString(),
      autoRenew: true,
      priceTerms: pt,
      termMonths: 12,
      ...(opts.template !== null ? { templateVersion: opts.template ?? "2026-11-A1" } : {}),
      ...(signed ? { signedMonthlyTotal: { amount: signed, currency: "USD" as const } } : {}),
    };
    if (supportContractId) {
      const r = await subs.onContractActivated(tx, { ...common, contractId: supportContractId, kind: "soporte", planCode: "negocio", planName: "Negocio", users }, meta());
      subscriptionId = r?.subscriptionId ?? subscriptionId;
    }
    if (internetContractId) {
      const r = await subs.onContractActivated(tx, { ...common, contractId: internetContractId, kind: "internet", planCode: "conecta", planName: "Conecta", users: 0, sites: ["TEST Sede principal"] }, meta());
      subscriptionId = r?.subscriptionId ?? subscriptionId;
    }
    if (productosContractId) {
      const monthly = pt.items?.some((i) => i.billing === "mensual") ?? false;
      const r = await subs.onContractActivated(tx, { ...common, autoRenew: monthly, contractId: productosContractId, kind: "productos", planCode: "productos", planName: "Otros productos y servicios", users: 0, visitsIncluded: 0, sites: [] }, meta());
      subscriptionId = r?.subscriptionId ?? subscriptionId;
    }
  });
  return { accountId, salesContractId, supportContractId, internetContractId, productosContractId, subscriptionId, company };
}

/** Registers a simulated card (or ACH) method with a behaviour through the real setup → start → complete path. */
export async function registerMethod(app: INestApplication, db: FactTestDb, accountId: string, behaviour: "aprobar" | "rechazar_1" | "rechazar" | "colgar", at = new Date(), gateway: "tarjeta" | "ach" = "tarjeta") {
  const methods = app.get(MethodsService);
  const setup = await db.transaction((tx) => methods.ensureSetup(tx, accountId, "manual", new Date()));
  if (!setup) throw new Error("no setup");
  const s = await methods.start(setup.id, setup.publicToken, { gateway, consent: true }, { ip: "127.0.0.1", userAgent: "TEST agent" });
  await app.get(PaymentsService).completeSimulatedSession(s.sessionId, { outcome: "aprobado", behaviour, at });
  const [mth] = await db.select().from(schema.paymentMethods).where(and(eq(schema.paymentMethods.accountId, accountId), eq(schema.paymentMethods.isDefault, true)));
  if (!mth) throw new Error("method not registered");
  return mth;
}

export async function invoicesOf(db: FactTestDb, accountId: string) {
  return db.select().from(schema.invoices).where(eq(schema.invoices.accountId, accountId)).orderBy(schema.invoices.issuedAt, schema.invoices.number);
}

export async function linesOf(db: FactTestDb, invoiceId: string) {
  return db.select().from(schema.invoiceLines).where(eq(schema.invoiceLines.invoiceId, invoiceId)).orderBy(schema.invoiceLines.ref);
}

/** Payloads of `subject` written since `since` that match (never "the last row"). */
export async function outboxPayloads(db: FactTestDb, subject: string, since: Date, match: (p: Record<string, unknown>) => boolean = () => true): Promise<Record<string, unknown>[]> {
  const rows = await db
    .select()
    .from(outbox)
    .where(and(eq(outbox.subject, subject), gte(outbox.occurredAt, since)))
    .orderBy(desc(outbox.occurredAt))
    .limit(500);
  return rows.map((r) => (r.envelope as { payload: Record<string, unknown> }).payload).filter(match);
}

export const forAccount = (accountId: string) => (p: Record<string, unknown>) => p["accountId"] === accountId;

/** Deletes every row of the given accounts (FK order) and their holds. */
export async function removeTestData(db: FactTestDb, accountIds: readonly string[]): Promise<void> {
  const ids = [...accountIds];
  if (ids.length === 0) return;
  const invs = await db.select({ id: schema.invoices.id }).from(schema.invoices).where(inArray(schema.invoices.accountId, ids));
  const invIds = invs.map((i) => i.id);
  const cns = invIds.length ? await db.select({ id: schema.creditNotes.id }).from(schema.creditNotes).where(inArray(schema.creditNotes.invoiceId, invIds)) : [];
  const cnIds = cns.map((c) => c.id);
  if (cnIds.length) {
    await db.delete(schema.refunds).where(inArray(schema.refunds.creditNoteId, cnIds));
    await db.delete(schema.creditNoteLines).where(inArray(schema.creditNoteLines.creditNoteId, cnIds));
    await db.delete(schema.pacAttempts).where(inArray(schema.pacAttempts.docId, cnIds));
    await db.delete(schema.creditNotes).where(inArray(schema.creditNotes.id, cnIds));
  }
  if (invIds.length) {
    await db.delete(schema.payments).where(inArray(schema.payments.invoiceId, invIds));
    await db.delete(schema.dunningSteps).where(inArray(schema.dunningSteps.invoiceId, invIds));
    await db.delete(schema.pacAttempts).where(inArray(schema.pacAttempts.docId, invIds));
    await db.update(schema.extraVisits).set({ invoiceLineId: null }).where(inArray(schema.extraVisits.accountId, ids));
    await db.delete(schema.invoiceLines).where(inArray(schema.invoiceLines.invoiceId, invIds));
    await db.delete(schema.invoices).where(inArray(schema.invoices.id, invIds));
  }
  await db.delete(schema.paymentMethods).where(inArray(schema.paymentMethods.accountId, ids));
  await db.delete(schema.paymentSetups).where(inArray(schema.paymentSetups.accountId, ids));
  await db.delete(schema.suspensions).where(inArray(schema.suspensions.accountId, ids));
  await db.delete(schema.extraVisits).where(inArray(schema.extraVisits.accountId, ids));
  await db.delete(schema.slaBreaches).where(inArray(schema.slaBreaches.accountId, ids));
  await db.delete(schema.slaBreachKinds).where(inArray(schema.slaBreachKinds.accountId, ids));
  // A2 early termination and carrier credits
  await db.delete(schema.terminationInputs).where(inArray(schema.terminationInputs.accountId, ids));
  await db.delete(schema.carrierCredits).where(inArray(schema.carrierCredits.accountId, ids));
  await db.delete(schema.absorbedCosts).where(inArray(schema.absorbedCosts.accountId, ids));
  await db.delete(schema.subscriptions).where(inArray(schema.subscriptions.accountId, ids)); // components + counts cascade
  await db.delete(schema.accountRm).where(inArray(schema.accountRm.accountId, ids));
}

/** `beforeAll`: what an interrupted earlier run left (accounts named `TEST Fact …`). */
export async function cleanupLeftovers(db: FactTestDb): Promise<void> {
  const rows = await db.select({ id: schema.accountRm.accountId }).from(schema.accountRm).where(like(schema.accountRm.company, `${TEST_COMPANY} %`));
  await removeTestData(
    db,
    rows.map((r) => r.id),
  );
}

/** `afterAll`: delete what the run created, release its holds and mark its outbox rows published. */
export async function cleanup(app: INestApplication, db: FactTestDb, accountIds: readonly string[], since: Date): Promise<void> {
  await removeTestData(db, accountIds);
  const settings = app.get(SettingsService);
  await db.transaction(async (tx) => {
    for (const id of accountIds) await settings.setHold(tx, { on: false, accountId: id });
  });
  await db
    .update(outbox)
    .set({ publishedAt: new Date() })
    .where(and(isNull(outbox.publishedAt), gte(outbox.occurredAt, since)));
}

/** Money helpers for assertions (integer cents, no float arithmetic on amounts). */
export const cents = (x: string): number => {
  const neg = x.startsWith("-");
  const [i = "0", f = "00"] = (neg ? x.slice(1) : x).split(".");
  const v = Number(i) * 100 + Number(f.padEnd(2, "0").slice(0, 2));
  return neg ? -v : v;
};

/** A `mesa.sla.incumplido` payload (simulated false unless said). */
export function breachPayload(x: { accountId: string; contractId: string; breachedAt: Date; period: string; kind?: "respuesta" | "sitio"; ticketId?: string; simulated?: boolean }) {
  return {
    ticketId: x.ticketId ?? uuidv7(),
    number: `TK-2026-${String(Math.floor(Math.random() * 9000) + 1000)}`,
    accountId: x.accountId,
    contractId: x.contractId,
    kind: x.kind ?? ("respuesta" as const),
    dueAt: new Date(x.breachedAt.getTime() - 60_000).toISOString(),
    breachedAt: x.breachedAt.toISOString(),
    period: x.period,
    channel: "whatsapp" as const,
    ticketKind: "incidente" as const,
    priority: "media" as const,
    subject: "TEST sin respuesta",
    simulated: x.simulated ?? false,
  };
}

/** `ventas.cotizacion.aceptada` of a visita_extra quote. */
export function acceptedPayload(x: { accountId: string; visitId: string; at: Date; unitPrice?: string; ticketNumber?: string }) {
  return {
    quoteId: uuidv7(),
    leadId: uuidv7(),
    acceptedAt: x.at.toISOString(),
    kind: "visita_extra" as const,
    accountId: x.accountId,
    extraVisit: {
      accountId: x.accountId,
      ticketId: uuidv7(),
      ticketNumber: x.ticketNumber ?? "TK-2026-0042",
      visitId: x.visitId,
      scheduledAt: x.at.toISOString(),
      visitsIncluded: 1,
      ...(x.unitPrice ? { unitPrice: { amount: x.unitPrice, currency: "USD" as const } } : {}),
    },
  };
}

/** `mesa.visita.checkout` of a billable extra visit. */
export function checkoutPayload(x: { accountId: string; visitId: string; contractId: string | null; at: Date; billableExtra?: boolean }) {
  return {
    visitId: x.visitId,
    accountId: x.accountId,
    ...(x.contractId ? { contractId: x.contractId } : {}),
    kind: "soporte" as const,
    technicianId: uuidv7(),
    at: x.at.toISOString(),
    deviceAt: x.at.toISOString(),
    receivedAt: x.at.toISOString(),
    checkinAt: new Date(x.at.getTime() - 3_600_000).toISOString(),
    durationMin: 60,
    photos: 0,
    billableExtra: x.billableExtra ?? true,
  };
}
