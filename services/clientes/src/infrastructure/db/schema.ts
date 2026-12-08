import { boolean, index, integer, jsonb, numeric, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import { RENEWAL_KINDS, RENEWAL_STATUSES } from "../../domain/renewals.js";
import { m365SimDirectory } from "../graph/sim-directory.schema.js";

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
    /** A3: "productos" = the row of the contract's "Otros productos y servicios" lines (plain text column: no migration). */
    kind: text("kind", { enum: ["soporte", "internet", "productos", "servicios"] }).notNull(),
    planCode: text("plan_code").notNull(),
    planName: text("plan_name").notNull(),
    users: integer("users").notNull().default(0),
    visitsIncluded: integer("visits_included").notNull().default(0),
    sites: jsonb("sites").notNull().default([]),
    /** A2: the internet sites whose link Vijor resells (from the signed priceTerms); cancelling needs the termination calc. */
    resoldLinkSites: jsonb("resold_link_sites").notNull().default([]),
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
    /** `rmm` is historical (Phase ≤ 7, monitoreo device count); `netops` since Phase 8 (integraciones.uso.mensual, ADR-0016). */
    source: text("source", { enum: ["rmm", "manual", "netops"] }).notNull(),
    approved: boolean("approved").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("contract_user_counts_period_uq").on(t.contractId, t.period)],
);

// ── Phase 5: Microsoft 365 through the Graph adapter (CONTRACT §7.2, D9–D13) ──

/** One linked Microsoft 365 directory per account; the user counts are refreshed after every change and by the reconciliation. */
export const m365Tenants = pgTable(
  "m365_tenants",
  {
    accountId: uuid("account_id")
      .primaryKey()
      .references(() => accounts.id, { onDelete: "cascade" }),
    /** Microsoft directory (tenant) id; `tenantId` stays the Vijor tenant column of `common`. */
    msTenantId: uuid("ms_tenant_id").notNull(),
    domain: text("domain").notNull(),
    defaultSkuId: uuid("default_sku_id").notNull(),
    defaultSkuName: text("default_sku_name").notNull(),
    portalChangesEnabled: boolean("portal_changes_enabled").notNull().default(true),
    /** Staff-set UPNs (lower case) the portal can never disable (§19 M8). */
    protectedUpns: jsonb("protected_upns").$type<string[]>().notNull().default([]),
    licensedUsers: integer("licensed_users").notNull().default(0),
    enabledUsers: integer("enabled_users").notNull().default(0),
    licencesTotal: integer("licences_total"),
    licencesConsumed: integer("licences_consumed"),
    lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
    lastSyncError: text("last_sync_error"),
    ...common,
  },
  (t) => [uniqueIndex("m365_tenants_ms_uq").on(t.msTenantId)],
);

/** Mirror of the directory's users (Graph is the truth; the mirror answers the portal and the counts). */
export const m365Users = pgTable(
  "m365_users",
  {
    id: uuid("id").primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    graphUserId: text("graph_user_id").notNull(),
    userPrincipalName: text("user_principal_name").notNull(),
    upnNorm: text("upn_norm").notNull(),
    displayName: text("display_name").notNull(),
    enabled: boolean("enabled").notNull(),
    licensed: boolean("licensed").notNull(),
    skuIds: jsonb("sku_ids").$type<string[]>().notNull().default([]),
    /** Holds a directory role (refreshed by every sync and checked again before a baja). */
    privileged: boolean("privileged").notNull().default(false),
    source: text("source", { enum: ["portal", "erp", "sync"] }).notNull(),
    ...common,
  },
  (t) => [uniqueIndex("m365_users_upn_uq").on(t.accountId, t.upnNorm), uniqueIndex("m365_users_graph_uq").on(t.accountId, t.graphUserId)],
);

/** Every alta/baja request (who, what, outcome); never a password. */
export const m365Changes = pgTable(
  "m365_changes",
  {
    id: uuid("id").primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    clientRequestId: uuid("client_request_id").notNull(),
    action: text("action", { enum: ["alta", "baja"] }).notNull(),
    status: text("status", { enum: ["pendiente", "aplicado", "fallido"] }).notNull().default("pendiente"),
    userPrincipalName: text("user_principal_name").notNull(),
    displayName: text("display_name").notNull(),
    m365UserId: uuid("m365_user_id"),
    graphUserId: text("graph_user_id"),
    requestedByKind: text("requested_by_kind", { enum: ["cliente", "staff"] }).notNull(),
    requestedBySub: text("requested_by_sub").notNull(),
    requestedByName: text("requested_by_name"),
    app: text("app", { enum: ["portal", "erp"] }).notNull(),
    ticketId: uuid("ticket_id").notNull(),
    errorCode: text("error_code"),
    /** Graph message clipped to 300 chars, never a secret. */
    errorDetail: text("error_detail"),
    attempts: integer("attempts").notNull().default(0),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    appliedAt: timestamp("applied_at", { withTimezone: true }),
    simulated: boolean("simulated").notNull(),
    ...common,
  },
  (t) => [
    uniqueIndex("m365_changes_request_uq").on(t.accountId, t.clientRequestId),
    index("m365_changes_status_idx").on(t.status, t.leaseUntil),
    index("m365_changes_account_idx").on(t.accountId, t.createdAt),
  ],
);

/** GRAPH_MODE=simulated only (dev/test): the fake directory, owned by the graph lane (§19 M6). */
export { m365SimDirectory };

export const clientesSchema = { accounts, contacts, sites, contracts, contractUserCounts, m365Tenants, m365Users, m365Changes, m365SimDirectory };

/**
 * Phase 8: renewals per account (licences, warranties, domains, certificates, manufacturer support). Internal to
 * clientes, no events. Renewing closes the row (`renovado`) and opens the next term pointing back at it.
 */
export const renewals = pgTable(
  "renewals",
  {
    id: uuid("id").primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: RENEWAL_KINDS }).notNull(),
    description: text("description").notNull(),
    vendor: text("vendor"),
    reference: text("reference"),
    quantity: integer("quantity"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    noticeDays: integer("notice_days").notNull().default(60),
    costAmount: numeric("cost_amount", { precision: 12, scale: 2 }),
    priceAmount: numeric("price_amount", { precision: 12, scale: 2 }),
    currency: text("currency").notNull().default("USD"),
    status: text("status", { enum: RENEWAL_STATUSES }).notNull().default("vigente"),
    previousId: uuid("previous_id"),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    closedNote: text("closed_note"),
    lastContactAt: timestamp("last_contact_at", { withTimezone: true }),
    notes: text("notes"),
    ...common,
  },
  (t) => [index("renewals_status_expires_idx").on(t.status, t.expiresAt), index("renewals_account_idx").on(t.accountId)],
);
