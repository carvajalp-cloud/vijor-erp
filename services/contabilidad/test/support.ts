import "reflect-metadata";

import type { INestApplication } from "@nestjs/common";
import type { FacturaEmitida, InvoiceLineSource, NotaCreditoEmitida, PagoRegistrado, PayloadOf, ReembolsoProcesado } from "@vijor/events";
import { DB, type Database, ENV, bootstrapService, loadEnv, outbox } from "@vijor/service-kit";
import { and, desc, eq, gte, inArray, isNull, like, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { ChartService } from "../src/application/chart.service.js";
import { CustomersService } from "../src/application/customers.service.js";
import { EntriesService } from "../src/application/entries.service.js";
import { ExportsService } from "../src/application/exports.service.js";
import { LagService } from "../src/application/lag.service.js";
import { PeriodsService } from "../src/application/periods.service.js";
import { PostingService } from "../src/application/posting.service.js";
import { ReportsService } from "../src/application/reports.service.js";
import { RetryService } from "../src/application/retry.service.js";
import { SourceService } from "../src/application/source.service.js";
import type { ContaEnv, EventMeta } from "../src/application/support.js";
import * as schema from "../src/infrastructure/db/index.js";

/**
 * Shared by the contabilidad integration files (CONTRACT §17.2, M13): dev stack, `listen: false`, `ENV_NAME=test`,
 * `AUTH_DISABLED=true`; fixture documents dated ONLY in 2001 (Panamá) so no live period is touched; companies
 * prefixed `TEST WP6 `; the running contabilidad is stopped while they run; every 2001 row is deleted and the run's
 * `contabilidad.*` outbox rows are marked published in `afterAll`; role mappings changed by a test are restored in
 * `finally`.
 */
export type ContaTestDb = Database<typeof schema>;

export function setTestEnv(): void {
  process.env["SERVICE_NAME"] ??= "contabilidad";
  process.env["ENV_NAME"] = "test";
  process.env["AUTH_DISABLED"] = "true";
  process.env["DATABASE_URL"] ??= "postgresql://contabilidad:contabilidad_dev_password@localhost:5432/vijor_contabilidad";
  process.env["NATS_URL"] ??= "nats://localhost:4222";
  process.env["ITBMS_RATE"] = "0.07";
  process.env["ITBMS_RATE_SINCE"] = "2000-01-01";
  process.env["ACCOUNTING_ALERT_DELAY_MS"] = "600000";
}

export interface Booted {
  app: INestApplication;
  db: ContaTestDb;
  env: ContaEnv;
  posting: PostingService;
  customers: CustomersService;
  entries: EntriesService;
  periods: PeriodsService;
  reports: ReportsService;
  exports: ExportsService;
  sources: SourceService;
  retry: RetryService;
  chart: ChartService;
  lag: LagService;
  since: Date;
}

export async function bootConta(): Promise<Booted> {
  setTestEnv();
  const env = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  const app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false });
  const lag = app.get(LagService);
  // the running service is stopped during the tests, so its durable may have pending messages: closes see lag 0
  // (an own-property stub, not vi.spyOn: the shared vitest preset restores mocks before every test)
  setLag(lag, 0);
  return {
    app,
    db: app.get<ContaTestDb>(DB),
    env: app.get<ContaEnv>(ENV),
    posting: app.get(PostingService),
    customers: app.get(CustomersService),
    entries: app.get(EntriesService),
    periods: app.get(PeriodsService),
    reports: app.get(ReportsService),
    exports: app.get(ExportsService),
    sources: app.get(SourceService),
    retry: app.get(RetryService),
    chart: app.get(ChartService),
    lag,
    since: new Date(Date.now() - 1000),
  };
}

/** Stubs the facturacion lag reader of the close rule (D10 c). */
export function setLag(lag: LagService, value: number | null): void {
  Object.assign(lag, { facturacionLag: () => Promise.resolve(value) });
}

export function meta(occurredAt = new Date()): EventMeta {
  const id = uuidv7();
  return { eventId: id, correlationId: uuidv7(), causationId: id, occurredAt: occurredAt.toISOString() };
}

export const stamp = () => `${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;
let seq = Math.floor(Math.random() * 400_000) + 100_000;
/** Unique 7-digit suffix for document numbers of this run. */
export const nextNo = () => String(++seq).padStart(7, "0");

/** UTC instant of a Panamá wall-clock time (UTC−5). */
export const pa = (y: number, m: number, d: number, h = 10, min = 0) => new Date(Date.UTC(y, m - 1, d, h + 5, min));
export const usd = (amount: string) => ({ amount, currency: "USD" as const });
const link = { url: "https://vijornetworks.com/factura/test" };

export interface Customer {
  accountId: string;
  company: string;
}

/** A TEST customer in `customer_rm` through the real handler (`cuenta.creada` shape). */
export async function customer(b: Pick<Booted, "db" | "customers">, opts: { company?: string; ruc?: string; dv?: string } = {}): Promise<Customer> {
  const accountId = uuidv7();
  const company = opts.company ?? `TEST WP6 Conta ${stamp()}`;
  await b.db.transaction((tx) =>
    b.customers.upsert(tx, { accountId, company, ruc: opts.ruc ?? "155586305-2-2014", dv: opts.dv ?? "47", billingEmail: "f@vijor.test", whatsapp: "50760000000", contacts: [], sites: [], keycloakUserIds: [] }, meta()),
  );
  return { accountId, company };
}

export function invoicePayload(
  c: Customer,
  at: Date,
  o: {
    lines: { source: InvoiceLineSource; amount: string }[];
    subtotal: string;
    discount: string;
    itbms: string;
    total: string;
    simulated?: boolean;
    invoiceId?: string;
  },
): PayloadOf<typeof FacturaEmitida> {
  const no = nextNo();
  return {
    invoiceId: o.invoiceId ?? uuidv7(),
    number: `FAC-2001-${no}`,
    fiscalNumber: `FE-2001-${no}`,
    accountId: c.accountId,
    company: c.company,
    kind: "mensual",
    period: "2001-01",
    lines: o.lines.map((l, i) => ({ code: `L${i}`, description: `Línea ${l.source}`, qty: "1", unitPrice: usd(l.amount), amount: usd(l.amount), source: l.source })),
    subtotal: usd(o.subtotal),
    discount: usd(o.discount),
    itbms: usd(o.itbms),
    total: usd(o.total),
    balance: usd(o.total),
    issuedAt: at.toISOString(),
    dueAt: new Date(at.getTime() + 10 * 86_400_000).toISOString(),
    dueDate: "2001-12-31",
    cufe: `FE-SIM-TEST-${no}`,
    pacSimulated: o.simulated ?? true,
    pdfKey: "test/fac.pdf",
    link,
    firstInvoice: false,
    charge: { mode: "manual" },
  };
}

/** R1 of the contract: plan 375.00, usuarios_conteo 40.00, conecta 79.00, combo −37.50 → total 488.46. */
export const R1 = {
  lines: [
    { source: "plan" as const, amount: "375.00" },
    { source: "usuarios_conteo" as const, amount: "40.00" },
    { source: "conecta" as const, amount: "79.00" },
    { source: "combo" as const, amount: "-37.50" },
  ],
  subtotal: "494.00",
  discount: "37.50",
  itbms: "31.96",
  total: "488.46",
};
/** A plain plan invoice of 401.25 (375.00 + 26.25). */
export const PLAN_40125 = { lines: [{ source: "plan" as const, amount: "375.00" }], subtotal: "375.00", discount: "0.00", itbms: "26.25", total: "401.25" };

export function paymentPayload(
  inv: PayloadOf<typeof FacturaEmitida>,
  at: Date,
  o: { amount: string; channel?: "tarjeta" | "ach" | "yappy" | "manual"; kind?: "automatico" | "pagina" | "manual" | "retencion"; fee?: string; withheld?: string },
): PayloadOf<typeof PagoRegistrado> {
  return {
    paymentId: uuidv7(),
    invoiceId: inv.invoiceId,
    invoiceNumber: inv.number,
    accountId: inv.accountId,
    channel: o.channel ?? "tarjeta",
    kind: o.kind ?? "automatico",
    amount: usd(o.amount),
    feeEstimated: usd(o.fee ?? "0.00"),
    itbmsWithheld: usd(o.withheld ?? "0.00"),
    balanceAfter: usd("0.00"),
    partial: false,
    paidAt: at.toISOString(),
  };
}

export function creditNotePayload(
  inv: PayloadOf<typeof FacturaEmitida>,
  at: Date,
  o: { reason?: "garantia" | "terminacion" | "ajuste" | "credito_sla"; subtotal: string; itbms: string; total: string },
): PayloadOf<typeof NotaCreditoEmitida> {
  const no = nextNo();
  return {
    creditNoteId: uuidv7(),
    number: `NC-2001-${no}`,
    fiscalNumber: `NCE-2001-${no}`,
    accountId: inv.accountId,
    invoiceId: inv.invoiceId,
    invoiceNumber: inv.number,
    reason: o.reason ?? "garantia",
    subtotal: usd(o.subtotal),
    itbms: usd(o.itbms),
    total: usd(o.total),
    cufe: `FE-SIM-NC-${no}`,
    pacSimulated: inv.pacSimulated,
    pdfKey: "test/nc.pdf",
    link,
    issuedAt: at.toISOString(),
  };
}

export function refundPayload(
  nc: PayloadOf<typeof NotaCreditoEmitida>,
  paymentId: string,
  at: Date,
  o: { amount: string; status: "aprobado" | "rechazado" | "manual"; channel?: "tarjeta" | "ach" | "yappy" | "manual"; company?: string },
): PayloadOf<typeof ReembolsoProcesado> {
  return {
    refundId: uuidv7(),
    creditNoteId: nc.creditNoteId,
    creditNoteNumber: nc.number,
    paymentId,
    accountId: nc.accountId,
    ...(o.company ? { company: o.company } : {}),
    channel: o.channel ?? "tarjeta",
    amount: usd(o.amount),
    status: o.status,
    at: at.toISOString(),
  };
}

export const docByKey = async (db: ContaTestDb, key: string) =>
  (await db.select().from(schema.sourceDocuments).where(eq(schema.sourceDocuments.businessKey, key)))[0];

export async function entryOf(db: ContaTestDb, docKey: string, revision = 1) {
  const [e] = await db.select().from(schema.journalEntries).where(eq(schema.journalEntries.businessKey, `asiento:${docKey}#${revision}`));
  if (!e) return { entry: undefined, lines: [] };
  const lines = await db.select().from(schema.journalLines).where(eq(schema.journalLines.entryId, e.id)).orderBy(schema.journalLines.lineNo);
  return { entry: e, lines };
}

/** `role: debit / credit` per line, for compact assertions. */
export const shape = (lines: { role: string; debit: string; credit: string }[]) => lines.map((l) => `${l.role} ${l.debit}/${l.credit}`);

/** Payloads of `subject` written since `since` that match (never "the last row"). */
export async function outboxPayloads(db: ContaTestDb, subject: string, since: Date, match: (p: Record<string, unknown>) => boolean = () => true) {
  const rows = await db
    .select()
    .from(outbox)
    .where(and(eq(outbox.subject, subject), gte(outbox.occurredAt, since)))
    .orderBy(desc(outbox.occurredAt))
    .limit(500);
  return rows.map((r) => (r.envelope as { payload: Record<string, unknown> }).payload).filter(match);
}

/** Restores role mappings captured before a test changed them (call in `finally`). */
export async function snapshotRoles(db: ContaTestDb) {
  const rows = await db.select().from(schema.accountRoles);
  return async () => {
    for (const r of rows) {
      await db
        .update(schema.accountRoles)
        .set({ accountId: r.accountId })
        .where(and(eq(schema.accountRoles.tenantId, r.tenantId), eq(schema.accountRoles.role, r.role)));
    }
  };
}

/**
 * Deletes every 2001 row (documents, entries, lines, periods, counters, export log) and the run's customer fixtures,
 * and marks the run's `contabilidad.*` outbox rows published (the restarted service must not relay test alerts).
 */
export async function cleanup(db: ContaTestDb, customerIds: readonly string[], since: Date): Promise<void> {
  const s = schema;
  await db.execute(sql`delete from journal_lines where entry_id in (select id from journal_entries where period like '2001-%' or document_date < '2002-01-01')`);
  await db.execute(sql`update journal_entries set reversed_by_entry_id = null where period like '2001-%' or document_date < '2002-01-01'`);
  await db.execute(sql`delete from journal_entries where period like '2001-%' or document_date < '2002-01-01'`);
  await db.delete(s.sourceDocuments).where(like(s.sourceDocuments.period, "2001-%"));
  await db.delete(s.periods).where(like(s.periods.period, "2001-%"));
  await db.delete(s.entryCounters).where(eq(s.entryCounters.year, 2001));
  await db.delete(s.exportLog).where(like(s.exportLog.fromPeriod, "2001-%"));
  if (customerIds.length > 0) await db.delete(s.customerRm).where(inArray(s.customerRm.accountId, [...customerIds]));
  await db
    .update(outbox)
    .set({ publishedAt: new Date() })
    .where(and(like(outbox.subject, "contabilidad.%"), gte(outbox.occurredAt, since), isNull(outbox.publishedAt)));
}
