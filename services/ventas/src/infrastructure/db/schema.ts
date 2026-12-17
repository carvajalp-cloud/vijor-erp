import type { PriceTerms } from "@vijor/events";
import { sql } from "drizzle-orm";
import { boolean, index, integer, jsonb, numeric, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import { COMMISSION_STATUSES } from "../../domain/commission.js";
import type { Declaration } from "../../domain/contract.js";
import { type ConnectionResult, DIAG_STEPS, type DiagnosticAnswers } from "../../domain/diagnostic.js";
import { PROPOSAL_STATUSES, type ProposalLine } from "../../domain/proposal.js";
import { ACTIVITY_KINDS, ACTIVITY_OUTCOMES, FUNNEL_STEPS, PROSPECT_SOURCES } from "../../domain/prospecting.js";
import type { ServiceProposalInput, ServiceProposalResult } from "../../domain/serviceProposal.js";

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

export const LEAD_STAGES = ["nuevo", "visita", "cotizado", "contrato", "ganado", "perdido", "spam"] as const;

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
    // ── Phase 8: outbound prospecting (manual de los 90 días). Internal to ventas: no event carries them. ──
    ownerName: text("owner_name"),
    funnelStep: text("funnel_step", { enum: FUNNEL_STEPS }),
    priority: integer("priority"),
    prospectSource: text("prospect_source", { enum: PROSPECT_SOURCES }),
    signal: text("signal"),
    signalAt: tstz("signal_at"),
    sector: text("sector"),
    ruc: text("ruc"),
    employees: integer("employees"),
    sites: integer("sites"),
    province: text("province"),
    contactRole: text("contact_role"),
    linkedinUrl: text("linkedin_url"),
    website: text("website"),
    estimatedValue: numeric("estimated_value", { precision: 12, scale: 2 }),
    currency: text("currency").notNull().default("USD"),
    /** Denormalised from the open activities: the earliest pending due date (the manual's "próximo paso"). */
    nextActionAt: tstz("next_action_at"),
    lastTouchAt: tstz("last_touch_at"),
    wonAt: tstz("won_at"),
    importBatchId: uuid("import_batch_id"),
    ...common,
  },
  (t) => [
    index("leads_stage_created_idx").on(t.stage, t.createdAt),
    index("leads_phone_idx").on(t.phone),
    index("leads_email_idx").on(t.email),
    index("leads_owner_next_idx").on(t.ownerId, t.nextActionAt),
    index("leads_ruc_idx").on(t.ruc),
  ],
);

/**
 * Phase 8: every touch (done) and every next step (pending, with `due_at`). A pending row is a task; logging the
 * touch fills `done_at`. `owner_id` is the Keycloak `sub` of who does it, `owner_name` its display name.
 */
export const leadActivities = pgTable(
  "lead_activities",
  {
    id: uuid("id").primaryKey(),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ACTIVITY_KINDS }).notNull(),
    outcome: text("outcome", { enum: ACTIVITY_OUTCOMES }),
    subject: text("subject"),
    notes: text("notes"),
    dueAt: tstz("due_at"),
    doneAt: tstz("done_at"),
    ownerId: text("owner_id").notNull(),
    ownerName: text("owner_name"),
    /** Automatic tasks: `seguimiento_30d:<leadId>`, `reintento_90d:<leadId>` — unique so a replay never doubles them. */
    autoKey: text("auto_key"),
    ...common,
  },
  (t) => [
    index("lead_activities_lead_idx").on(t.leadId, t.createdAt),
    index("lead_activities_pending_idx").on(t.ownerId, t.dueAt).where(sql`${t.doneAt} is null`),
    index("lead_activities_done_idx").on(t.doneAt),
    uniqueIndex("lead_activities_auto_key_uq").on(t.autoKey),
  ],
);

/**
 * Phase 8: the sales team as ventas sees it — filled on each person's first action (Keycloak `sub` + name);
 * an admin sets the scorecard profile (targets of the manual) from the ERP.
 */
export const salesTeam = pgTable("sales_team", {
  ownerId: text("owner_id").primaryKey(),
  name: text("name").notNull(),
  profile: text("profile", { enum: ["vendedora", "supervisora", "direccion"] }),
  active: boolean("active").notNull().default(true),
  /** A4 (Phase 9): false = sells without commission (the partner) */
  commissionEligible: boolean("commission_eligible").notNull().default(true),
  /** A4: contact printed on the service proposals (e-mail comes from the session) */
  phone: text("phone"),
  email: text("email"),
  ...common,
});

/** Phase 8: one row per CSV import, so a batch can be found (and its prospects listed) later. */
export const importBatches = pgTable("import_batches", {
  id: uuid("id").primaryKey(),
  filename: text("filename"),
  created: integer("created").notNull(),
  duplicates: integer("duplicates").notNull(),
  rejected: integer("rejected").notNull(),
  issues: jsonb("issues").notNull().default([]),
  ...common,
});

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

/**
 * Phase 8: project proposals (equipment, licences, installation work) — a document apart from plan quotes, which
 * drive the contract and its billing snapshot. Not billed by facturacion. Manual rule: no project price goes out
 * without Pablo's approval, so every proposal passes `por_aprobar` → `aprobada` (role admin) before it is sent.
 */
export const projectProposals = pgTable(
  "project_proposals",
  {
    id: uuid("id").primaryKey(),
    number: text("number").notNull(),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id),
    title: text("title").notNull(),
    status: text("status", { enum: PROPOSAL_STATUSES }).notNull().default("borrador"),
    lines: jsonb("lines").$type<ProposalLine[]>().notNull(),
    taxRate: numeric("tax_rate", { precision: 5, scale: 4 }).notNull(),
    subtotal: numeric("subtotal", { precision: 12, scale: 2 }).notNull(),
    tax: numeric("tax", { precision: 12, scale: 2 }).notNull(),
    total: numeric("total", { precision: 12, scale: 2 }).notNull(),
    costTotal: numeric("cost_total", { precision: 12, scale: 2 }).notNull(),
    marginPercent: numeric("margin_percent", { precision: 7, scale: 2 }),
    currency: text("currency").notNull().default("USD"),
    validDays: integer("valid_days").notNull(),
    validUntil: tstz("valid_until"),
    paymentTerms: text("payment_terms"),
    deliveryTerms: text("delivery_terms"),
    notes: text("notes"),
    submittedAt: tstz("submitted_at"),
    approvedBy: text("approved_by"),
    approvedByName: text("approved_by_name"),
    approvedAt: tstz("approved_at"),
    reviewNote: text("review_note"),
    sentAt: tstz("sent_at"),
    decidedAt: tstz("decided_at"),
    decisionNote: text("decision_note"),
    pdfKey: text("pdf_key"),
    ...common,
  },
  (t) => [uniqueIndex("project_proposals_number_uq").on(t.number), index("project_proposals_lead_idx").on(t.leadId), index("project_proposals_status_idx").on(t.status, t.createdAt)],
);

// ── A4 (Phase 9, ADR-0018): 2027 services ──────────────────────────────────────

/** SERVICE_RM — fed by catalogo.servicio.actualizado; internal cost and params are shown to admins only. */
export const serviceRm = pgTable("service_rm", {
  code: text("code").primaryKey(),
  name: text("name").notNull(),
  summary: text("summary").notNull(),
  unit: text("unit", { enum: ["sede", "usuario", "local", "enlace", "unidad", "servidor"] }).notNull(),
  chargeType: text("charge_type", { enum: ["nrc", "mrc"] }).notNull(),
  pricing: text("pricing", { enum: ["lista", "costo_mas_margen"] }).notNull(),
  price: numeric("price", { precision: 12, scale: 2 }).notNull(),
  internalCost: numeric("internal_cost", { precision: 12, scale: 2 }).notNull(),
  minQty: integer("min_qty").notNull(),
  params: jsonb("params").$type<Record<string, string>>().notNull().default({}),
  sortOrder: integer("sort_order").notNull(),
  active: boolean("active").notNull(),
  itbmsRate: numeric("itbms_rate", { precision: 5, scale: 4 }).notNull(),
  effectiveFrom: tstz("effective_from").notNull(),
  updatedAt: tstz("updated_at").notNull().defaultNow(),
});

/** CARRIER_RM — fed by catalogo.operador.actualizado (internal data: never printed outside the contract). */
export const carrierRm = pgTable("carrier_rm", {
  code: text("code").primaryKey(),
  name: text("name").notNull(),
  resaleAgreementInForce: boolean("resale_agreement_in_force").notNull(),
  agreementRef: text("agreement_ref"),
  expiresOn: text("expires_on"),
  active: boolean("active").notNull(),
  updatedAt: tstz("updated_at").notNull().defaultNow(),
});

/**
 * Service proposals (PS-YYYY-NNNN). Approved by themselves without discount or equipment, else `por_aprobar`; on send
 * they become a quote (`quote_id`) so the public acceptance, the contract and the signature are the usual ones.
 */
export const serviceProposals = pgTable(
  "service_proposals",
  {
    id: uuid("id").primaryKey(),
    number: text("number").notNull(),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id),
    status: text("status", { enum: PROPOSAL_STATUSES }).notNull().default("borrador"),
    /** what the salesperson asked (re-priceable) */
    input: jsonb("input").$type<ServiceProposalInput>().notNull(),
    /** the priced result, internal costs included (admins only) */
    result: jsonb("result").$type<ServiceProposalResult>().notNull(),
    priceTerms: jsonb("price_terms").$type<PriceTerms>().notNull(),
    needsApproval: boolean("needs_approval").notNull(),
    mrcTotal: numeric("mrc_total", { precision: 12, scale: 2 }).notNull(),
    nrcTotal: numeric("nrc_total", { precision: 12, scale: 2 }).notNull(),
    validUntil: tstz("valid_until"),
    quoteId: uuid("quote_id").references(() => quotes.id),
    ownerId: text("owner_id").notNull(),
    ownerName: text("owner_name"),
    ownerEmail: text("owner_email"),
    submittedAt: tstz("submitted_at"),
    approvedBy: text("approved_by"),
    approvedByName: text("approved_by_name"),
    approvedAt: tstz("approved_at"),
    reviewNote: text("review_note"),
    sentAt: tstz("sent_at"),
    sentChannel: text("sent_channel", { enum: ["whatsapp", "email", "pdf"] }),
    pdfKey: text("pdf_key"),
    ...common,
  },
  (t) => [uniqueIndex("service_proposals_number_uq").on(t.number), index("service_proposals_lead_idx").on(t.leadId), index("service_proposals_status_idx").on(t.status, t.createdAt), uniqueIndex("service_proposals_quote_uq").on(t.quoteId)],
);

/** One commission per signed services contract; held until the account has 3 paid invoices (facturacion events). */
export const commissions = pgTable(
  "commissions",
  {
    id: uuid("id").primaryKey(),
    contractId: uuid("contract_id")
      .notNull()
      .references(() => contracts.id),
    serviceProposalId: uuid("service_proposal_id"),
    leadId: uuid("lead_id").notNull(),
    ownerId: text("owner_id").notNull(),
    ownerName: text("owner_name"),
    eligible: boolean("eligible").notNull(),
    mrcPart: numeric("mrc_part", { precision: 12, scale: 2 }).notNull(),
    nrcPart: numeric("nrc_part", { precision: 12, scale: 2 }).notNull(),
    total: numeric("total", { precision: 12, scale: 2 }).notNull(),
    status: text("status", { enum: COMMISSION_STATUSES }).notNull().default("por_pagar"),
    signedAt: tstz("signed_at").notNull(),
    paidInvoices: integer("paid_invoices").notNull().default(0),
    releasedAt: tstz("released_at"),
    paidAt: tstz("paid_at"),
    paidBy: text("paid_by"),
    note: text("note"),
    ...common,
  },
  (t) => [uniqueIndex("commissions_contract_uq").on(t.contractId), index("commissions_status_idx").on(t.status), index("commissions_lead_idx").on(t.leadId)],
);

/** INVOICE_RM — facturacion.factura.emitida / factura.pagada, only to count paid invoices for commissions. */
export const invoiceRm = pgTable(
  "invoice_rm",
  {
    invoiceId: uuid("invoice_id").primaryKey(),
    accountId: uuid("account_id").notNull(),
    number: text("number"),
    issuedAt: tstz("issued_at"),
    paidAt: tstz("paid_at"),
    updatedAt: tstz("updated_at").notNull().defaultNow(),
  },
  (t) => [index("invoice_rm_account_idx").on(t.accountId)],
);

export const ventasSchema = { leads, leadEvents, visitRequests, slotRm, planRm, addonRm, promoRm, discountRm, counters, quotes, contracts, signatureEvents, otpCodes, itemPresets, leadActivities, importBatches, projectProposals, salesTeam, serviceRm, carrierRm, serviceProposals, commissions, invoiceRm };

/** Phase O3: self-diagnoses from the Worker (answers, connection test, the bill photo's key in the `fotos` bucket). */
export const diagnostics = pgTable(
  "diagnostics",
  {
    id: uuid("id").primaryKey(),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    outcome: text("outcome", { enum: ["completo", "fallido"] }).notNull(),
    step: text("step", { enum: DIAG_STEPS }).notNull(),
    answers: jsonb("answers").$type<DiagnosticAnswers>(),
    connection: jsonb("connection").$type<ConnectionResult>(),
    billKey: text("bill_key"),
    billType: text("bill_type"),
    client: jsonb("client").notNull().default({}),
    ...common,
  },
  (t) => [index("diagnostics_lead_idx").on(t.leadId, t.createdAt)],
);
