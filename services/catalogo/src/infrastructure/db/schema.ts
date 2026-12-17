import { boolean, index, integer, jsonb, numeric, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

// The kit tables (outbox, inbox, webhook_inbox, audit_log) migrate with the rest (ADR-0004).
export * from "@vijor/service-kit/schema";

const common = {
  tenantId: text("tenant_id").notNull().default("vijor"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy: text("created_by"),
  updatedBy: text("updated_by"),
};

export const plans = pgTable(
  "plans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull(),
    type: text("type", { enum: ["soporte", "internet"] }).notNull(),
    name: text("name").notNull(),
    /** A1: commercial definition shown in the ERP and the API (site copy stays in es-PA.json). */
    description: text("description"),
    maxUsers: integer("max_users").notNull().default(0),
    visitsIncluded: integer("visits_included").notNull().default(0),
    recommended: boolean("recommended").notNull().default(false),
    active: boolean("active").notNull().default(true),
    itbmsRate: numeric("itbms_rate", { precision: 5, scale: 4 }).notNull().default("0.0700"),
    ...common,
  },
  (t) => [uniqueIndex("plans_tenant_code_uq").on(t.tenantId, t.code)],
);

export const planPrices = pgTable(
  "plan_prices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    planId: uuid("plan_id")
      .notNull()
      .references(() => plans.id, { onDelete: "cascade" }),
    price: numeric("price", { precision: 12, scale: 2 }).notNull(),
    currency: text("currency").notNull().default("USD"),
    effectiveFrom: timestamp("effective_from", { withTimezone: true }).notNull(),
    effectiveTo: timestamp("effective_to", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    createdBy: text("created_by"),
  },
  (t) => [index("plan_prices_plan_from_idx").on(t.planId, t.effectiveFrom)],
);

export const addons = pgTable(
  "addons",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    price: numeric("price", { precision: 12, scale: 2 }).notNull(),
    /** A1: mensual = recurring line; unico = one-time line (e.g. visita_adicional). */
    billing: text("billing", { enum: ["mensual", "unico"] }).notNull().default("mensual"),
    /** A2: lista = the versioned price is the price; cotizado = no list price, sales enters it per quote (enlace_reventa). */
    pricing: text("pricing", { enum: ["lista", "cotizado"] }).notNull().default("lista"),
    currency: text("currency").notNull().default("USD"),
    active: boolean("active").notNull().default(true),
    ...common,
  },
  (t) => [uniqueIndex("addons_tenant_code_uq").on(t.tenantId, t.code)],
);

/** A1 (D4): add-on price history, same shape as plan_prices; never rewritten. `addons.price` mirrors the open version. */
export const addonPrices = pgTable(
  "addon_prices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    addonId: uuid("addon_id")
      .notNull()
      .references(() => addons.id, { onDelete: "cascade" }),
    price: numeric("price", { precision: 12, scale: 2 }).notNull(),
    currency: text("currency").notNull().default("USD"),
    effectiveFrom: timestamp("effective_from", { withTimezone: true }).notNull(),
    effectiveTo: timestamp("effective_to", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    createdBy: text("created_by"),
  },
  (t) => [index("addon_prices_addon_from_idx").on(t.addonId, t.effectiveFrom)],
);

export const promotions = pgTable(
  "promotions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull(),
    kind: text("kind", { enum: ["instalacion_gratis"] }).notNull(),
    cap: integer("cap").notNull(),
    used: integer("used").notNull().default(0),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    active: boolean("active").notNull().default(true),
    fallbackPrice: numeric("fallback_price", { precision: 12, scale: 2 }).notNull(),
    ...common,
  },
  (t) => [uniqueIndex("promotions_tenant_code_uq").on(t.tenantId, t.code)],
);

export const discountRules = pgTable(
  "discount_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull(),
    kind: text("kind", { enum: ["combo_internet", "sla_credit"] }).notNull(),
    percent: numeric("percent", { precision: 5, scale: 2 }).notNull(),
    capPercent: numeric("cap_percent", { precision: 5, scale: 2 }),
    conditions: jsonb("conditions").notNull().default({}),
    active: boolean("active").notNull().default(true),
    ...common,
  },
  (t) => [uniqueIndex("discount_rules_tenant_code_uq").on(t.tenantId, t.code)],
);

/** The golden rule: a promise shows on the site only when implemented = true. */
export const contentFlags = pgTable(
  "content_flags",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    key: text("key").notNull(),
    module: text("module").notNull(),
    implemented: boolean("implemented").notNull().default(false),
    note: text("note"),
    ...common,
  },
  (t) => [uniqueIndex("content_flags_tenant_key_uq").on(t.tenantId, t.key)],
);

export const PRODUCT_CATEGORIES = ["computadoras", "redes", "camaras", "impresion", "accesorios", "otros"] as const;

/** Equipment catalogue (brief §2): visible for SEO, never with a public price — everything is "Solicitar cotización". */
export const products = pgTable(
  "products",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull(),
    category: text("category", { enum: PRODUCT_CATEGORIES }).notNull(),
    name: text("name").notNull(),
    summary: text("summary").notNull(),
    description: text("description"),
    specs: jsonb("specs").notNull().default({}),
    imageKey: text("image_key"),
    sortOrder: integer("sort_order").notNull().default(0),
    active: boolean("active").notNull().default(true),
    ...common,
  },
  (t) => [uniqueIndex("products_tenant_slug_uq").on(t.tenantId, t.slug), index("products_category_idx").on(t.category, t.sortOrder)],
);

/**
 * A4 (Phase 9, ADR-0018): the 2027 monthly services. Prices and internal costs are versions (`service_prices`), never
 * rewritten; `params` carries the versioned parameters (INTERNET_MIN_MARKUP, INSTALLATION_FLOOR, GATEWAY_COST,
 * INSTALLER_COST, EARLY_CANCELLATION_FEE). The legacy plans and add-ons stay as they are for signed contracts.
 */
export const services = pgTable(
  "services",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    summary: text("summary").notNull(),
    unit: text("unit", { enum: ["sede", "usuario", "local", "enlace", "unidad", "servidor"] }).notNull(),
    chargeType: text("charge_type", { enum: ["nrc", "mrc"] }).notNull(),
    pricing: text("pricing", { enum: ["lista", "costo_mas_margen"] }).notNull().default("lista"),
    minQty: integer("min_qty").notNull().default(1),
    sortOrder: integer("sort_order").notNull().default(0),
    itbmsRate: numeric("itbms_rate", { precision: 5, scale: 4 }).notNull().default("0.07"),
    active: boolean("active").notNull().default(true),
    ...common,
  },
  (t) => [uniqueIndex("services_tenant_code_uq").on(t.tenantId, t.code)],
);

export const servicePrices = pgTable(
  "service_prices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    serviceId: uuid("service_id")
      .notNull()
      .references(() => services.id, { onDelete: "cascade" }),
    price: numeric("price", { precision: 12, scale: 2 }).notNull(),
    /** internal, admins only */
    internalCost: numeric("internal_cost", { precision: 12, scale: 2 }).notNull(),
    params: jsonb("params").$type<Record<string, string>>().notNull().default({}),
    currency: text("currency").notNull().default("USD"),
    effectiveFrom: timestamp("effective_from", { withTimezone: true }).notNull(),
    effectiveTo: timestamp("effective_to", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    createdBy: text("created_by"),
  },
  (t) => [index("service_prices_service_from_idx").on(t.serviceId, t.effectiveFrom)],
);

/** A4: carriers Vijor resells, with the «convenio de reventa vigente» checkbox. Internal data: printed only in contracts. */
export const carriers = pgTable(
  "carriers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    resaleAgreementInForce: boolean("resale_agreement_in_force").notNull().default(false),
    agreementRef: text("agreement_ref"),
    /** YYYY-MM-DD, last day in force */
    expiresOn: text("expires_on"),
    active: boolean("active").notNull().default(true),
    ...common,
  },
  (t) => [uniqueIndex("carriers_tenant_code_uq").on(t.tenantId, t.code)],
);

export const catalogoSchema = { plans, planPrices, addons, addonPrices, promotions, discountRules, contentFlags, products, services, servicePrices, carriers };

/**
 * Phase 13: each call to the public site's deploy hook (Workers Builds). The newest `ok` row is the last rebuild the
 * site received; a `fallo` row delays the retry. `reason` catalogo_cambio | promocion_limite. Append-only log.
 */
export const siteRebuilds = pgTable(
  "site_rebuilds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reason: text("reason", { enum: ["catalogo_cambio", "promocion_limite"] }).notNull(),
    status: text("status", { enum: ["ok", "fallo"] }).notNull(),
    httpStatus: integer("http_status"),
    error: text("error"),
    attemptedAt: timestamp("attempted_at", { withTimezone: true }).notNull(),
    ...common,
  },
  (t) => [index("site_rebuilds_tenant_attempted_idx").on(t.tenantId, t.attemptedAt)],
);
