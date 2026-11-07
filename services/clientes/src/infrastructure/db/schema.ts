import { boolean, index, integer, jsonb, numeric, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

// Kit tables (outbox, inbox, webhook_inbox, audit_log) migrate with this module's tables (ADR-0004).
export * from "@vijor/service-kit/schema";

const common = {
  tenantId: text("tenant_id").notNull().default("vijor"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy: text("created_by"),
  updatedBy: text("updated_by"),
};

export const accounts = pgTable(
  "accounts",
  {
    id: uuid("id").primaryKey(),
    company: text("company").notNull(),
    ruc: text("ruc").notNull(),
    dv: text("dv").notNull(),
    legalRepresentative: text("legal_representative"),
    status: text("status", { enum: ["activo", "suspendido", "cancelado"] }).notNull().default("activo"),
    billingEmail: text("billing_email").notNull(),
    whatsapp: text("whatsapp").notNull(),
    leadId: uuid("lead_id"),
    keycloakUserIds: jsonb("keycloak_user_ids").notNull().default([]),
    ...common,
  },
  (t) => [uniqueIndex("accounts_ruc_uq").on(t.tenantId, t.ruc), index("accounts_status_idx").on(t.status)],
);

export const contacts = pgTable(
  "contacts",
  {
    id: uuid("id").primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    role: text("role"),
    phone: text("phone"),
    email: text("email"),
    portalAccess: boolean("portal_access").notNull().default(false),
    keycloakUserId: text("keycloak_user_id"),
    ...common,
  },
  (t) => [index("contacts_account_idx").on(t.accountId)],
);

export const sites = pgTable(
  "sites",
  {
    id: uuid("id").primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    address: text("address").notNull(),
    lat: numeric("lat", { precision: 9, scale: 6 }),
    lng: numeric("lng", { precision: 9, scale: 6 }),
    onsiteCoverage: boolean("onsite_coverage").notNull().default(true),
    ...common,
  },
  (t) => [index("sites_account_idx").on(t.accountId)],
);

export const contracts = pgTable(
  "contracts",
  {
    id: uuid("id").primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    /** The ventas contract this one mirrors (idempotency key of the onboarding). */
    salesContractId: uuid("sales_contract_id").notNull(),
    number: text("number").notNull(),
    kind: text("kind", { enum: ["soporte", "internet"] }).notNull(),
    planCode: text("plan_code").notNull(),
    planName: text("plan_name").notNull(),
    users: integer("users").notNull().default(0),
    visitsIncluded: integer("visits_included").notNull().default(0),
    sites: jsonb("sites").notNull().default([]),
    monthlyTotal: numeric("monthly_total", { precision: 12, scale: 2 }).notNull(),
    promoCode: text("promo_code"),
    slaPolicy: jsonb("sla_policy").notNull(),
    termMonths: integer("term_months").notNull().default(12),
    startAt: timestamp("start_at", { withTimezone: true }).notNull(),
    endAt: timestamp("end_at", { withTimezone: true }).notNull(),
    autoRenew: boolean("auto_renew").notNull().default(true),
    status: text("status", { enum: ["activo", "por_vencer", "renovado", "cancelado"] }).notNull().default("activo"),
    noticeSentAt: timestamp("notice_sent_at", { withTimezone: true }),
    renewedCount: integer("renewed_count").notNull().default(0),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    effectiveEndAt: timestamp("effective_end_at", { withTimezone: true }),
    withinGuarantee: boolean("within_guarantee"),
    cancelReason: text("cancel_reason"),
    pdfKey: text("pdf_key"),
    ...common,
  },
  (t) => [uniqueIndex("contracts_sales_kind_uq").on(t.salesContractId, t.kind), index("contracts_account_idx").on(t.accountId), index("contracts_end_idx").on(t.status, t.endAt)],
);

export const contractUserCounts = pgTable(
  "contract_user_counts",
  {
    id: uuid("id").primaryKey(),
    contractId: uuid("contract_id")
      .notNull()
      .references(() => contracts.id, { onDelete: "cascade" }),
    period: text("period").notNull(),
    counted: integer("counted").notNull(),
    billed: integer("billed").notNull(),
    source: text("source", { enum: ["rmm", "manual"] }).notNull(),
    approved: boolean("approved").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("contract_user_counts_period_uq").on(t.contractId, t.period)],
);

export const clientesSchema = { accounts, contacts, sites, contracts, contractUserCounts };
