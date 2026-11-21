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

export const catalogoSchema = { plans, planPrices, addons, addonPrices, promotions, discountRules, contentFlags, products };
