import type { PriceTerms } from "@vijor/events";
import { sql } from "drizzle-orm";
import { boolean, index, integer, jsonb, numeric, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import type { Declaration } from "../../domain/contract.js";

// Kit tables (outbox, inbox, webhook_inbox, audit_log) migrate with this module's tables (ADR-0004).
export * from "@vijor/service-kit/schema";

const tstz = (name: string) => timestamp(name, { withTimezone: true });

const common = {
  tenantId: text("tenant_id").notNull().default("vijor"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy: text("created_by"),
  updatedBy: text("updated_by"),
};

export const LEAD_STAGES = ["nuevo", "visita", "cotizado", "contrato", "ganado", "perdido"] as const;

export const leads = pgTable(
  "leads",
  {
    id: uuid("id").primaryKey(),
    source: text("source", { enum: ["web", "whatsapp", "email", "manual"] }).notNull(),
    channel: text("channel").notNull(),
    stage: text("stage", { enum: LEAD_STAGES }).notNull().default("nuevo"),
    company: text("company"),
    contactName: text("contact_name").notNull(),
    phone: text("phone"),
    email: text("email"),
    need: text("need", { enum: ["internet", "soporte", "combo", "otros"] }).notNull(),
    message: text("message"),
    attribution: jsonb("attribution"),
    /** Form-specific details: users, zone, planCode, productSlug, ip, userAgent. */
    details: jsonb("details").notNull().default({}),
    consent: boolean("consent").notNull(),
    ownerId: text("owner_id"),
    lostReason: text("lost_reason"),
    accountId: uuid("account_id"),
    ...common,
  },
  (t) => [index("leads_stage_created_idx").on(t.stage, t.createdAt), index("leads_phone_idx").on(t.phone), index("leads_email_idx").on(t.email)],
);

export const leadEvents = pgTable(
  "lead_events",
  {
    id: uuid("id").primaryKey(),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    data: jsonb("data"),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("lead_events_lead_idx").on(t.leadId, t.at)],
);

export const visitRequests = pgTable(
  "visit_requests",
  {
    id: uuid("id").primaryKey(),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    wantedAt: timestamp("wanted_at", { withTimezone: true }),
    address: text("address").notNull(),
    status: text("status", { enum: ["solicitada", "confirmada", "rechazada", "cancelada"] }).notNull().default("solicitada"),
    visitId: uuid("visit_id"),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    technicianName: text("technician_name"),
    rejectReason: text("reject_reason"),
    nextAvailableAt: timestamp("next_available_at", { withTimezone: true }),
    /** Capability token for the public status/cancel endpoints (the id alone is not enough). */
    token: text("token").notNull(),
    ...common,
  },
  (t) => [index("visit_requests_lead_idx").on(t.leadId), index("visit_requests_status_idx").on(t.status)],
);

/** SLOT_RM — free pre-sale slots as last published by mesa (`mesa.agenda.cupos`). Replaced whole on every snapshot. */
export const slotRm = pgTable(
  "slot_rm",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    startAt: timestamp("start_at", { withTimezone: true }).notNull(),
    durationMin: integer("duration_min").notNull(),
    technicianId: uuid("technician_id").notNull(),
    snapshotAt: timestamp("snapshot_at", { withTimezone: true }).notNull(),
  },
  (t) => [uniqueIndex("slot_rm_start_uq").on(t.startAt)],
);

// ── Phase 2: catalogue read models (fed by catalogo.* events) ─────────────────
export const planRm = pgTable("plan_rm", {
  code: text("code").primaryKey(),
  type: text("type", { enum: ["soporte", "internet"] }).notNull(),
  name: text("name").notNull(),
  price: numeric("price", { precision: 12, scale: 2 }).notNull(),
  maxUsers: integer("max_users").notNull(),
  visitsIncluded: integer("visits_included").notNull(),
  recommended: boolean("recommended").notNull(),
  active: boolean("active").notNull(),
  itbmsRate: numeric("itbms_rate", { precision: 5, scale: 4 }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const addonRm = pgTable("addon_rm", {
  code: text("code").primaryKey(),
  name: text("name").notNull(),
  price: numeric("price", { precision: 12, scale: 2 }).notNull(),
  active: boolean("active").notNull(),
  /** A1: mensual = recurring line; unico = one-time line (visita_adicional). */
  billing: text("billing", { enum: ["mensual", "unico"] }).notNull().default("mensual"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const promoRm = pgTable("promo_rm", {
  code: text("code").primaryKey(),
  kind: text("kind").notNull(),
  cap: integer("cap").notNull(),
  used: integer("used").notNull(),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
  endsAt: timestamp("ends_at", { withTimezone: true }),
  active: boolean("active").notNull(),
  fallbackPrice: numeric("fallback_price", { precision: 12, scale: 2 }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const discountRm = pgTable("discount_rm", {
  code: text("code").primaryKey(),
  kind: text("kind").notNull(),
  percent: numeric("percent", { precision: 5, scale: 2 }).notNull(),
  capPercent: numeric("cap_percent", { precision: 5, scale: 2 }),
  conditions: jsonb("conditions").notNull().default({}),
  active: boolean("active").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Sequential numbering per kind and year (COT / CON). */
export const counters = pgTable("counters", { kind: text("kind").notNull(), year: integer("year").notNull(), value: integer("value").notNull().default(0) }, (t) => [
  primaryKey({ columns: [t.kind, t.year] }),
]);

export const quotes = pgTable(
  "quotes",
  {
    id: uuid("id").primaryKey(),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    number: text("number").notNull(),
    status: text("status", { enum: ["borrador", "enviada", "aceptada", "vencida", "rechazada", "anulada"] }).notNull().default("borrador"),
    /** A1: plan quote, or the automatic one-time quote of a billable extra visit. */
    kind: text("kind", { enum: ["plan", "visita_extra"] }).notNull().default("plan"),
    /** The mesa visit of an extra-visit quote (business idempotency key). */
    visitId: uuid("visit_id"),
    /** D2 snapshot; null = created before A1 (a plan quote is not acceptable any more). */
    priceTerms: jsonb("price_terms").$type<PriceTerms>(),
    /** What was asked: supportPlanCode, users, internetSites, addons — re-quotable. */
    request: jsonb("request").notNull(),
    lines: jsonb("lines").notNull(),
    subtotal: numeric("subtotal", { precision: 12, scale: 2 }).notNull(),
    discount: numeric("discount", { precision: 12, scale: 2 }).notNull(),
    itbms: numeric("itbms", { precision: 12, scale: 2 }).notNull(),
    total: numeric("total", { precision: 12, scale: 2 }).notNull(),
    monthlyTotal: numeric("monthly_total", { precision: 12, scale: 2 }).notNull(),
    promoApplied: text("promo_applied"),
    validUntil: timestamp("valid_until", { withTimezone: true }).notNull(),
    pdfKey: text("pdf_key"),
    token: text("token").notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    acceptedFrom: jsonb("accepted_from"),
    rejectedAt: tstz("rejected_at"),
    rejectedFrom: jsonb("rejected_from"),
    voidedAt: tstz("voided_at"),
    voidReason: text("void_reason"),
    ...common,
  },
  (t) => [
    uniqueIndex("quotes_number_uq").on(t.number),
    index("quotes_lead_idx").on(t.leadId),
    uniqueIndex("quotes_visit_uq").on(t.visitId).where(sql`visit_id is not null`),
  ],
);

export const contracts = pgTable(
  "contracts",
  {
    id: uuid("id").primaryKey(),
    quoteId: uuid("quote_id")
      .notNull()
      .references(() => quotes.id),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id),
    number: text("number").notNull(),
    status: text("status", { enum: ["borrador", "enviado", "firmado", "anulado"] }).notNull().default("borrador"),
    termMonths: integer("term_months").notNull().default(12),
    startAt: timestamp("start_at", { withTimezone: true }),
    planCode: text("plan_code").notNull(),
    planName: text("plan_name").notNull(),
    users: integer("users").notNull(),
    visitsIncluded: integer("visits_included").notNull(),
    monthlyTotal: numeric("monthly_total", { precision: 12, scale: 2 }).notNull(),
    promoCode: text("promo_code"),
    internet: jsonb("internet"),
    accountDraft: jsonb("account_draft").notNull(),
    /** Snapshot of the accepted quote's lines (the contract PDF shows them even if the quote changes later). */
    quoteLines: jsonb("quote_lines").notNull().default([]),
    pdfKey: text("pdf_key"),
    ndaKey: text("nda_key"),
    signedPdfKey: text("signed_pdf_key"),
    token: text("token").notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    signedAt: timestamp("signed_at", { withTimezone: true }),
    /** Template the stored PDF was rendered with (null = before A1). */
    templateVersion: text("template_version"),
    priceTerms: jsonb("price_terms").$type<PriceTerms>(),
    /** SHA-256 of the presented (unsigned) PDF, computed at issue; re-checked before signing (D20). */
    pdfSha256: text("pdf_sha256"),
    /** D19: e-mail code allowed for this contract by an admin (audited). */
    allowEmailOtp: boolean("allow_email_otp").notNull().default(false),
    emailOtpAllowedBy: text("email_otp_allowed_by"),
    emailOtpAllowedAt: tstz("email_otp_allowed_at"),
    emailOtpReason: text("email_otp_reason"),
    ...common,
  },
  (t) => [uniqueIndex("contracts_number_uq").on(t.number), index("contracts_lead_idx").on(t.leadId), uniqueIndex("contracts_quote_uq").on(t.quoteId)],
);

export const signatureEvents = pgTable("signature_events", {
  id: uuid("id").primaryKey(),
  contractId: uuid("contract_id")
    .notNull()
    .references(() => contracts.id),
  method: text("method", { enum: ["otp_whatsapp", "otp_email"] }).notNull(),
  signerName: text("signer_name").notNull(),
  signerContact: text("signer_contact").notNull(),
  ip: text("ip"),
  userAgent: text("user_agent"),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  pdfSha256: text("pdf_sha256").notNull(),
  evidence: jsonb("evidence").notNull().default({}),
  // A1 (D19): the signer's identity, declarations and the validated code
  signerIdType: text("signer_id_type", { enum: ["cedula", "pasaporte", "ruc"] }),
  signerIdNumber: text("signer_id_number"),
  signerRole: text("signer_role"),
  authorityDeclared: boolean("authority_declared").notNull().default(false),
  remoteAccessAuthorized: boolean("remote_access_authorized").notNull().default(false),
  verifiedPhone: text("verified_phone"),
  /** The consumed one-time code (single use), kept as evidence [LEGAL]. */
  otpCode: text("otp_code"),
  signedPdfSha256: text("signed_pdf_sha256"),
  declarations: jsonb("declarations").$type<Declaration[]>().notNull().default([]),
});

export const otpCodes = pgTable(
  "otp_codes",
  {
    id: uuid("id").primaryKey(),
    contractId: uuid("contract_id")
      .notNull()
      .references(() => contracts.id),
    channel: text("channel", { enum: ["whatsapp", "email"] }).notNull(),
    to: text("to").notNull(),
    codeHash: text("code_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    attempts: integer("attempts").notNull().default(0),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("otp_codes_contract_idx").on(t.contractId, t.createdAt)],
);

/**
 * "Mis productos": the lines the salesperson quotes often (description, kind, unit price, billing), offered as one tap
 * in the quote form. Only a starting point: every line is still priced and validated by the quote (A3 rules).
 */
export const itemPresets = pgTable(
  "item_presets",
  {
    id: uuid("id").primaryKey(),
    kind: text("kind", { enum: ["computadoras", "impresoras", "redes", "camaras", "licencias", "proyecto"] }).notNull(),
    description: text("description").notNull(),
    unitPrice: numeric("unit_price", { precision: 12, scale: 2 }).notNull(),
    billing: text("billing", { enum: ["unico", "mensual"] }).notNull(),
    usedCount: integer("used_count").notNull().default(0),
    ...common,
  },
  (t) => [uniqueIndex("item_presets_description_uq").on(t.tenantId, t.description)],
);

export const ventasSchema = { leads, leadEvents, visitRequests, slotRm, planRm, addonRm, promoRm, discountRm, counters, quotes, contracts, signatureEvents, otpCodes, itemPresets };
