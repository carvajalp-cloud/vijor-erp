import { sql } from "drizzle-orm";
import { boolean, check, customType, date, index, integer, jsonb, numeric, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

// Kit tables (outbox, inbox, webhook_inbox, audit_log) migrate with this module's tables.
export * from "@vijor/service-kit/schema";

/**
 * contabilidad (CONTRACT §7.1): 9 tables + 4 kit = 13. Every query filters `tenant_id`. Entries and lines are
 * immutable: the only update of `journal_entries` sets `reversed_by_entry_id`; `journal_lines` are never updated or
 * deleted from `src/` (grep test in test/posting.int.test.ts).
 */
const stamps = {
  tenantId: text("tenant_id").notNull().default("vijor"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
};
const by = { createdBy: text("created_by"), updatedBy: text("updated_by") };
const money = (name: string) => numeric(name, { precision: 12, scale: 2 });

export const ACCOUNT_KINDS = ["activo", "pasivo", "patrimonio", "ingreso", "gasto"] as const;
export const SOURCE_KINDS = ["factura", "pago", "nota_credito", "reembolso", "costo_operador", "gasto"] as const;
export const SOURCE_STATUSES = ["pendiente", "contabilizado", "ignorado"] as const;
export const EXPORT_KINDS = ["diario", "balance", "mayor", "itbms", "itbms_detalle", "cxc"] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];
export type SourceStatus = (typeof SOURCE_STATUSES)[number];
export type ExportKind = (typeof EXPORT_KINDS)[number];

export const chartAccounts = pgTable(
  "chart_accounts",
  {
    id: uuid("id").primaryKey(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    kind: text("kind", { enum: ACCOUNT_KINDS }).notNull(),
    normalSide: text("normal_side", { enum: ["debito", "credito"] }).notNull(),
    active: boolean("active").notNull().default(true),
    seeded: boolean("seeded").notNull().default(false),
    ...stamps,
    ...by,
  },
  (t) => [uniqueIndex("chart_accounts_code_uq").on(t.tenantId, t.code)],
);

export const accountRoles = pgTable(
  "account_roles",
  {
    role: text("role").notNull(),
    accountId: uuid("account_id").references(() => chartAccounts.id),
    ...stamps,
    ...by,
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.role] })],
);

export const customerRm = pgTable("customer_rm", {
  accountId: uuid("account_id").primaryKey(),
  company: text("company").notNull(),
  ruc: text("ruc"),
  dv: text("dv"),
  lastEventAt: timestamp("last_event_at", { withTimezone: true }).notNull(),
  ...stamps,
});

export const sourceDocuments = pgTable(
  "source_documents",
  {
    id: uuid("id").primaryKey(),
    businessKey: text("business_key").notNull(),
    kind: text("kind", { enum: SOURCE_KINDS }).notNull(),
    sourceId: uuid("source_id").notNull(),
    customerAccountId: uuid("customer_account_id"),
    /** third-party snapshot at normalization (name from the event, RUC/DV from customer_rm when known) */
    customerName: text("customer_name"),
    customerRuc: text("customer_ruc"),
    customerDv: text("customer_dv"),
    /** RUC/DV unknown at posting: exports resolve them through customer_rm (the only mutable export cells, D13) */
    thirdPartyPending: boolean("third_party_pending").notNull().default(false),
    documentNumber: text("document_number"),
    /** DGI e-invoice references (invoices and credit notes) */
    fiscalNumber: text("fiscal_number"),
    cufe: text("cufe"),
    documentAt: timestamp("document_at", { withTimezone: true }).notNull(),
    documentDate: date("document_date", { mode: "string" }).notNull(),
    period: text("period").notNull(),
    simulated: boolean("simulated").notNull().default(false),
    /** The normalized document (domain `SourceDoc`); money as decimal strings. */
    data: jsonb("data").notNull(),
    status: text("status", { enum: SOURCE_STATUSES }).notNull(),
    errorCode: text("error_code"),
    errorDetail: text("error_detail"),
    missingRoles: jsonb("missing_roles").$type<string[]>(),
    eventId: uuid("event_id").notNull(),
    attempts: integer("attempts").notNull().default(0),
    alertedAt: timestamp("alerted_at", { withTimezone: true }),
    firstAttemptAt: timestamp("first_attempt_at", { withTimezone: true }),
    entryId: uuid("entry_id"),
    revision: integer("revision").notNull().default(0),
    dismissedBy: text("dismissed_by"),
    dismissedAt: timestamp("dismissed_at", { withTimezone: true }),
    dismissReason: text("dismiss_reason"),
    ...stamps,
  },
  (t) => [
    uniqueIndex("source_documents_key_uq").on(t.tenantId, t.businessKey),
    index("source_documents_status_idx").on(t.tenantId, t.status, t.period),
    index("source_documents_customer_idx").on(t.tenantId, t.customerAccountId),
  ],
);

export const journalEntries = pgTable(
  "journal_entries",
  {
    id: uuid("id").primaryKey(),
    number: text("number").notNull(),
    businessKey: text("business_key").notNull(),
    sourceDocumentId: uuid("source_document_id").references(() => sourceDocuments.id),
    kind: text("kind", { enum: ["automatico", "reverso"] }).notNull(),
    entryDate: date("entry_date", { mode: "string" }).notNull(),
    period: text("period").notNull(),
    documentDate: date("document_date", { mode: "string" }).notNull(),
    late: boolean("late").notNull().default(false),
    simulated: boolean("simulated").notNull().default(false),
    memo: text("memo").notNull(),
    reason: text("reason"),
    reversesEntryId: uuid("reverses_entry_id"),
    reversedByEntryId: uuid("reversed_by_entry_id"),
    totalDebit: money("total_debit").notNull(),
    totalCredit: money("total_credit").notNull(),
    currency: text("currency").notNull().default("USD"),
    ...stamps,
    ...by,
  },
  (t) => [
    uniqueIndex("journal_entries_number_uq").on(t.tenantId, t.number),
    uniqueIndex("journal_entries_key_uq").on(t.tenantId, t.businessKey),
    uniqueIndex("journal_entries_reverses_uq").on(t.reversesEntryId),
    index("journal_entries_period_idx").on(t.tenantId, t.period, t.number),
    check("journal_entries_balanced", sql`${t.totalDebit} = ${t.totalCredit}`),
  ],
);

export const journalLines = pgTable(
  "journal_lines",
  {
    id: uuid("id").primaryKey(),
    entryId: uuid("entry_id")
      .notNull()
      .references(() => journalEntries.id),
    lineNo: integer("line_no").notNull(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => chartAccounts.id),
    /** snapshots at posting (B3): exports never read the current chart */
    accountCode: text("account_code").notNull(),
    accountName: text("account_name").notNull(),
    role: text("role").notNull(),
    debit: money("debit").notNull(),
    credit: money("credit").notNull(),
    currency: text("currency").notNull().default("USD"),
    thirdPartyAccountId: uuid("third_party_account_id"),
    thirdPartyName: text("third_party_name"),
    thirdPartyRuc: text("third_party_ruc"),
    thirdPartyDv: text("third_party_dv"),
    description: text("description").notNull(),
    ...stamps,
  },
  (t) => [
    uniqueIndex("journal_lines_entry_line_uq").on(t.entryId, t.lineNo),
    index("journal_lines_account_idx").on(t.tenantId, t.accountId),
    index("journal_lines_third_party_idx").on(t.tenantId, t.thirdPartyAccountId),
    check("journal_lines_one_side", sql`${t.debit} >= 0 and ${t.credit} >= 0 and (${t.debit} = 0 or ${t.credit} = 0)`),
  ],
);

export const periods = pgTable(
  "periods",
  {
    period: text("period").notNull(),
    status: text("status", { enum: ["abierto", "cerrado"] })
      .notNull()
      .default("abierto"),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    closedBy: text("closed_by"),
    closedByName: text("closed_by_name"),
    closeCount: integer("close_count").notNull().default(0),
    reopenedAt: timestamp("reopened_at", { withTimezone: true }),
    reopenedBy: text("reopened_by"),
    reopenReason: text("reopen_reason"),
    ...stamps,
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.period] })],
);

export const entryCounters = pgTable(
  "entry_counters",
  { year: integer("year").notNull(), next: integer("next").notNull().default(1), ...stamps },
  (t) => [primaryKey({ columns: [t.tenantId, t.year] })],
);

/** Named exportLog / export_log: an `exports` binding collides with CommonJS when drizzle-kit bundles the schema. */
export const exportLog = pgTable(
  "export_log",
  {
    id: uuid("id").primaryKey(),
    kind: text("kind", { enum: EXPORT_KINDS }).notNull(),
    params: jsonb("params").notNull(),
    fromPeriod: text("from_period").notNull(),
    toPeriod: text("to_period").notNull(),
    provisional: boolean("provisional").notNull(),
    rows: integer("rows").notNull(),
    sha256: text("sha256").notNull(),
    fileName: text("file_name").notNull(),
    ...stamps,
    ...by,
  },
  (t) => [index("export_log_created_idx").on(t.tenantId, t.createdAt), index("export_log_kind_idx").on(t.tenantId, t.kind, t.sha256)],
);

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

/**
 * Gastos: the photo of the supplier's invoice (one per gasto, JPEG/PNG/WebP, resized by the ERP). Kept in the
 * database on purpose: it travels with every database backup and needs no storage credentials.
 */
export const expenseReceipts = pgTable("expense_receipts", {
  sourceDocumentId: uuid("source_document_id")
    .primaryKey()
    .references(() => sourceDocuments.id),
  contentType: text("content_type").notNull(),
  size: integer("size").notNull(),
  bytes: bytea("bytes").notNull(),
  ...stamps,
  ...by,
});