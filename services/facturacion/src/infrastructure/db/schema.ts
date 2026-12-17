import { sql } from "drizzle-orm";
import { boolean, index, integer, jsonb, numeric, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

// Kit tables (outbox, inbox, webhook_inbox, audit_log) migrate with this module's tables (ADR-0004).
export * from "@vijor/service-kit/schema";

/**
 * facturacion (CONTRACT §4, revision 2): 21 tables of this module + the 4 kit tables = 25.
 * Money numeric(12,2) + currency; percents numeric(5,2); rates numeric(5,4); Panamá time is computed in the domain.
 */
const ts = (name: string) => timestamp(name, { withTimezone: true });
const money = (name: string) => numeric(name, { precision: 12, scale: 2 }).notNull().default("0.00");

const common = {
  tenantId: text("tenant_id").notNull().default("vijor"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  createdBy: text("created_by"),
  updatedBy: text("updated_by"),
};

export const LINE_SOURCES = [
  "plan",
  "usuarios_contratados",
  "usuarios_conteo",
  "conecta",
  "combo",
  "instalacion",
  "visita_extra",
  "credito_sla",
  "terminacion",
  // A3 (ADR-0017): "Otros productos y servicios" (plain text column: no migration)
  "productos",
  // A4 (Phase 9): 2027 services (plain text column: no migration)
  "servicios",
] as const;

export const CONTRACT_EXITS = ["garantia", "no_renovacion", "anticipada", "salida_sla", "incumplimiento_proveedor"] as const;

/** keys: "events_since" (ISO, written once at first boot); "dev_holds" ({ accountIds, companyPrefixes }, dev/test, §17 H1b); "last_sweep_at". */
export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const accountRm = pgTable("account_rm", {
  accountId: uuid("account_id").primaryKey(),
  company: text("company").notNull(),
  ruc: text("ruc").notNull(),
  dv: text("dv").notNull(),
  billingEmail: text("billing_email").notNull(),
  whatsapp: text("whatsapp").notNull(),
  status: text("status", { enum: ["activo", "suspendido", "cancelado"] }).notNull().default("activo"),
  lastEventAt: ts("last_event_at").notNull(),
  ...common,
});

/** Informational only (`/status.comboRule`); billing never prices from it (§17 M3). */
export const discountRuleRm = pgTable("discount_rule_rm", {
  code: text("code").primaryKey(),
  kind: text("kind", { enum: ["combo_internet", "sla_credit"] }).notNull(),
  percent: numeric("percent", { precision: 5, scale: 2 }).notNull(),
  capPercent: numeric("cap_percent", { precision: 5, scale: 2 }),
  active: boolean("active").notNull(),
  lastEventAt: ts("last_event_at").notNull(),
  ...common,
});

export const subscriptions = pgTable(
  "subscriptions",
  {
    id: uuid("id").primaryKey(),
    accountId: uuid("account_id").notNull(),
    salesContractId: uuid("sales_contract_id").notNull(),
    contractNumber: text("contract_number"),
    templateVersion: text("template_version"),
    /** The signed snapshot, verbatim (null → sin_terminos). */
    priceTerms: jsonb("price_terms"),
    itbmsRate: numeric("itbms_rate", { precision: 5, scale: 4 }),
    /** = snapshot comboPercent only (P5, §17 M3). */
    comboPercent: numeric("combo_percent", { precision: 5, scale: 2 }),
    /** §17 M1 parity check. */
    signedMonthlyTotal: numeric("signed_monthly_total", { precision: 12, scale: 2 }),
    /** terminos_incompletos | tasa_itbms_distinta (§17 M1/M16). */
    warning: text("warning"),
    slaCreditPercent: numeric("sla_credit_percent", { precision: 5, scale: 2 }),
    slaCreditCapPercent: numeric("sla_credit_cap_percent", { precision: 5, scale: 2 }),
    installationValue: numeric("installation_value", { precision: 12, scale: 2 }),
    installationWaived: boolean("installation_waived").notNull().default(false),
    termMonths: integer("term_months").notNull().default(12),
    startAt: ts("start_at").notNull(),
    initialEndAt: ts("initial_end_at").notNull(),
    endAt: ts("end_at").notNull(),
    renewedCount: integer("renewed_count").notNull().default(0),
    status: text("status", { enum: ["activa", "sin_terminos", "terminada", "por_instalar"] }).notNull(),
    endedAt: ts("ended_at"),
    /** { exit, effectiveAt, charge, monthsLeft, reason, warning?, slaCreditUnapplied? } */
    termination: jsonb("termination"),
    correlationId: uuid("correlation_id").notNull(),
    ...common,
  },
  (t) => [uniqueIndex("subscriptions_sales_uq").on(t.salesContractId), index("subscriptions_account_idx").on(t.accountId, t.status)],
);

export const subscriptionComponents = pgTable(
  "subscription_components",
  {
    id: uuid("id").primaryKey(),
    subscriptionId: uuid("subscription_id")
      .notNull()
      .references(() => subscriptions.id, { onDelete: "cascade" }),
    accountId: uuid("account_id").notNull(),
    /** clientes contract (unique). */
    contractId: uuid("contract_id").notNull(),
    /** A3: "productos" = the component of the "Otros productos y servicios" lines (plain text column: no migration). */
    kind: text("kind", { enum: ["soporte", "internet", "productos", "servicios"] }).notNull(),
    planCode: text("plan_code").notNull(),
    planName: text("plan_name").notNull(),
    contractUsers: integer("contract_users").notNull().default(0),
    sites: jsonb("sites").notNull().default([]),
    startAt: ts("start_at").notNull(),
    effectiveEndAt: ts("effective_end_at"),
    status: text("status", { enum: ["activo", "terminado"] }).notNull().default("activo"),
    exit: text("exit", { enum: CONTRACT_EXITS }),
    cancelledAt: ts("cancelled_at"),
    ...common,
  },
  (t) => [uniqueIndex("components_contract_uq").on(t.contractId), index("components_account_idx").on(t.accountId)],
);

export const usageUserCounts = pgTable(
  "usage_user_counts",
  {
    id: uuid("id").primaryKey(),
    componentId: uuid("component_id")
      .notNull()
      .references(() => subscriptionComponents.id, { onDelete: "cascade" }),
    period: text("period").notNull(),
    counted: integer("counted").notNull(),
    contractedUsers: integer("contracted_users").notNull(),
    /** Sum of the billed deltas. */
    billedAmount: numeric("billed_amount", { precision: 12, scale: 2 }),
    /** Deltas billed so far. */
    version: integer("version").notNull().default(0),
    waived: boolean("waived").notNull().default(false),
    lastEventAt: ts("last_event_at").notNull(),
    ...common,
  },
  (t) => [uniqueIndex("usage_counts_uq").on(t.componentId, t.period)],
);

export const extraVisits = pgTable(
  "extra_visits",
  {
    visitId: uuid("visit_id").primaryKey(),
    accountId: uuid("account_id").notNull(),
    contractId: uuid("contract_id"),
    quoteId: uuid("quote_id"),
    ticketNumber: text("ticket_number"),
    acceptedAt: ts("accepted_at"),
    checkedOutAt: ts("checked_out_at"),
    billableExtra: boolean("billable_extra"),
    voidedAt: ts("voided_at"),
    voidReason: text("void_reason"),
    period: text("period"),
    /** sin_precio | sin_contrato */
    ignoredReason: text("ignored_reason"),
    /** Accepted price (event extraVisit.unitPrice, §17 H9); null → snapshot fallback. */
    unitPrice: numeric("unit_price", { precision: 12, scale: 2 }),
    invoiceLineId: uuid("invoice_line_id"),
    ...common,
  },
  (t) => [index("extra_visits_account_idx").on(t.accountId)],
);

/** The credit ledger: one row per ticket (clause «Niveles de servicio»). */
export const slaBreaches = pgTable(
  "sla_breaches",
  {
    ticketId: uuid("ticket_id").primaryKey(),
    number: text("number").notNull(),
    accountId: uuid("account_id").notNull(),
    contractId: uuid("contract_id").notNull(),
    componentId: uuid("component_id"),
    kinds: jsonb("kinds").notNull().default([]),
    period: text("period").notNull(),
    breachedAt: ts("breached_at").notNull(),
    /** conecta | sin_credito | suspendida | sin_contrato */
    ignoredReason: text("ignored_reason"),
    /** Computed at billing (capped). */
    creditAmount: numeric("credit_amount", { precision: 12, scale: 2 }),
    creditApplied: numeric("credit_applied", { precision: 12, scale: 2 }).notNull().default("0.00"),
    ...common,
  },
  (t) => [index("sla_breaches_account_idx").on(t.accountId, t.breachedAt)],
);

/**
 * A2 early termination (owner 2026-11-21): what a person entered per site with a resold link (carrier penalty with its
 * receipt, link installation cost, 3+ carrier failures with the reason) and, once the cancellation is known, the
 * computed breakdown (`TerminationCalc`). Billed when the component's service ends (refs `terminacion_enlace:*`).
 */
export const terminationInputs = pgTable(
  "termination_inputs",
  {
    /** The clientes contract of the internet (Conecta) component. */
    contractId: uuid("contract_id").primaryKey(),
    subscriptionId: uuid("subscription_id").notNull(),
    componentId: uuid("component_id").notNull(),
    accountId: uuid("account_id").notNull(),
    /** What the person chose in the ERP (the cancellation in clientes decides the real exit). */
    exitHint: text("exit_hint", { enum: CONTRACT_EXITS }),
    effectiveDate: text("effective_date"),
    /** LinkTerminationInput[] */
    sites: jsonb("sites").notNull().default([]),
    /** TerminationCalc computed with the recorded exit and end; null until the cancellation is recorded. */
    computed: jsonb("computed"),
    computedAt: ts("computed_at"),
    ...common,
  },
  (t) => [index("termination_inputs_subscription_idx").on(t.subscriptionId)],
);

/** A2: a credit the carrier recognized for a site's link failures; applied on the account's next invoice (negative line). */
export const carrierCredits = pgTable(
  "carrier_credits",
  {
    id: uuid("id").primaryKey(),
    accountId: uuid("account_id").notNull(),
    subscriptionId: uuid("subscription_id").notNull(),
    componentId: uuid("component_id").notNull(),
    site: text("site").notNull(),
    /** What the carrier recognized to Vijor. */
    recognizedAmount: numeric("recognized_amount", { precision: 12, scale: 2 }).notNull(),
    /** What the customer gets: at most the site's monthly link fee. */
    amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
    reference: text("reference").notNull(),
    recognizedOn: text("recognized_on").notNull(),
    status: text("status", { enum: ["pendiente", "aplicado"] }).notNull().default("pendiente"),
    invoiceLineId: uuid("invoice_line_id"),
    ...common,
  },
  (t) => [index("carrier_credits_account_idx").on(t.accountId, t.status), uniqueIndex("carrier_credits_reference_uq").on(t.subscriptionId, t.site, t.reference)],
);

/** A2: carrier penalty + unamortized link installation Vijor bears (first-month guarantee); one row per contract × site. */
export const absorbedCosts = pgTable(
  "absorbed_costs",
  {
    id: uuid("id").primaryKey(),
    accountId: uuid("account_id").notNull(),
    subscriptionId: uuid("subscription_id").notNull(),
    contractId: uuid("contract_id").notNull(),
    site: text("site").notNull(),
    siteIdx: integer("site_idx").notNull(),
    amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
    penalty: numeric("penalty", { precision: 12, scale: 2 }).notNull(),
    installation: numeric("installation", { precision: 12, scale: 2 }).notNull(),
    reference: text("reference"),
    effectiveAt: ts("effective_at").notNull(),
    ...common,
  },
  (t) => [uniqueIndex("absorbed_costs_contract_site_uq").on(t.contractId, t.siteIdx)],
);

/** §17 H4: the SLA-exit ledger — one row per ticket × kind (the clause counts "incumplimientos"). */
export const slaBreachKinds = pgTable(
  "sla_breach_kinds",
  {
    ticketId: uuid("ticket_id").notNull(),
    kind: text("kind").notNull(),
    accountId: uuid("account_id").notNull(),
    contractId: uuid("contract_id").notNull(),
    componentId: uuid("component_id"),
    breachedAt: ts("breached_at").notNull(),
    /** suspendida | conecta | sin_contrato; a snapshot without slaCreditPercent is NOT a reason here (it counts for the exit). */
    ignoredReason: text("ignored_reason"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.ticketId, t.kind] }), index("sla_breach_kinds_account_idx").on(t.accountId, t.breachedAt)],
);

export const invoices = pgTable(
  "invoices",
  {
    id: uuid("id").primaryKey(),
    /** FAC-YYYY-NNNNNN (Panamá year), unique. */
    number: text("number").notNull(),
    accountId: uuid("account_id").notNull(),
    kind: text("kind", { enum: ["mensual", "alta", "cierre"] }).notNull(),
    /** mensual/alta: the advance period; cierre: null. */
    period: text("period"),
    status: text("status", { enum: ["borrador", "rechazada", "emitida", "pagada", "acreditada"] }).notNull(),
    currency: text("currency").notNull().default("USD"),
    itbmsRate: numeric("itbms_rate", { precision: 5, scale: 4 }).notNull(),
    subtotal: money("subtotal"),
    discount: money("discount"),
    taxable: money("taxable"),
    itbms: money("itbms"),
    total: money("total"),
    balance: money("balance"),
    issuedAt: ts("issued_at").notNull(),
    dueAt: ts("due_at").notNull(),
    firstInvoice: boolean("first_invoice").notNull().default(false),
    guaranteeUntil: ts("guarantee_until"),
    pacStatus: text("pac_status", { enum: ["pendiente", "autorizada", "rechazada"] }).notNull().default("pendiente"),
    pacAttempts: integer("pac_attempts").notNull().default(0),
    nextPacAt: ts("next_pac_at"),
    pacSimulated: boolean("pac_simulated"),
    cufe: text("cufe"),
    fiscalNumber: text("fiscal_number"),
    pacProtocol: text("pac_protocol"),
    qrUrl: text("qr_url"),
    pacError: jsonb("pac_error"),
    xmlKey: text("xml_key"),
    cafeKey: text("cafe_key"),
    pdfKey: text("pdf_key"),
    publicToken: text("public_token").notNull(),
    chargeAttempts: integer("charge_attempts").notNull().default(0),
    firstChargeAt: ts("first_charge_at"),
    nextChargeAt: ts("next_charge_at"),
    dunningPaused: boolean("dunning_paused").notNull().default(false),
    dunningPauseReason: text("dunning_pause_reason"),
    leaseUntil: ts("lease_until"),
    correlationId: uuid("correlation_id").notNull(),
    ...common,
  },
  (t) => [
    uniqueIndex("invoices_number_uq").on(t.number),
    uniqueIndex("invoices_cufe_uq").on(t.cufe),
    uniqueIndex("invoices_mensual_uq").on(t.accountId, t.period).where(sql`kind = 'mensual'`),
    index("invoices_status_idx").on(t.status, t.nextChargeAt),
    index("invoices_account_idx").on(t.accountId, t.issuedAt),
  ],
);

export const invoiceLines = pgTable(
  "invoice_lines",
  {
    id: uuid("id").primaryKey(),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => invoices.id, { onDelete: "restrict" }),
    subscriptionId: uuid("subscription_id"),
    componentId: uuid("component_id"),
    /** Business key, unique forever (§5.4 refs). */
    ref: text("ref").notNull(),
    code: text("code").notNull(),
    description: text("description").notNull(),
    qty: numeric("qty", { precision: 12, scale: 4 }).notNull(),
    unitPrice: money("unit_price"),
    amount: money("amount"),
    source: text("source", { enum: LINE_SOURCES }).notNull(),
    period: text("period"),
    taxable: boolean("taxable").notNull().default(true),
    /** Sum of credit-note lines against it. */
    creditedAmount: money("credited_amount"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("invoice_lines_ref_uq").on(t.ref), index("invoice_lines_invoice_idx").on(t.invoiceId)],
);

export const creditNotes = pgTable(
  "credit_notes",
  {
    id: uuid("id").primaryKey(),
    /** NC-YYYY-NNNNNN (Panamá year), unique. */
    number: text("number").notNull(),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => invoices.id),
    accountId: uuid("account_id").notNull(),
    reason: text("reason", { enum: ["garantia", "terminacion", "ajuste", "credito_sla"] }).notNull(),
    status: text("status", { enum: ["borrador", "rechazada", "emitida"] }).notNull(),
    subtotal: money("subtotal"),
    /** Reversed discounts (combo share, §17 B1), positive. */
    discount: money("discount"),
    /** Net credited taxable = subtotal − discount (the B1 cap sums it). */
    taxable: money("taxable"),
    itbms: money("itbms"),
    total: money("total"),
    pacStatus: text("pac_status", { enum: ["pendiente", "autorizada", "rechazada"] }).notNull().default("pendiente"),
    pacAttempts: integer("pac_attempts").notNull().default(0),
    nextPacAt: ts("next_pac_at"),
    pacSimulated: boolean("pac_simulated"),
    cufe: text("cufe"),
    fiscalNumber: text("fiscal_number"),
    pacProtocol: text("pac_protocol"),
    qrUrl: text("qr_url"),
    pacError: jsonb("pac_error"),
    xmlKey: text("xml_key"),
    cafeKey: text("cafe_key"),
    pdfKey: text("pdf_key"),
    leaseUntil: ts("lease_until"),
    issuedAt: ts("issued_at").notNull(),
    correlationId: uuid("correlation_id").notNull(),
    ...common,
  },
  (t) => [uniqueIndex("credit_notes_number_uq").on(t.number), uniqueIndex("credit_notes_cufe_uq").on(t.cufe), index("credit_notes_invoice_idx").on(t.invoiceId)],
);

export const creditNoteLines = pgTable(
  "credit_note_lines",
  {
    id: uuid("id").primaryKey(),
    creditNoteId: uuid("credit_note_id")
      .notNull()
      .references(() => creditNotes.id),
    /** Null only for credito_sla lines (§17 H5). */
    invoiceLineId: uuid("invoice_line_id").references(() => invoiceLines.id),
    /** garantia:<lineId> | no_servido:<lineId>:<effectiveEndISO> | sla_cierre:<ticketId>:<invoiceId> */
    ref: text("ref").notNull(),
    description: text("description").notNull(),
    /** Positive = credited; NEGATIVE = reversed discount (combo share, §17 B1). */
    amount: money("amount"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("credit_note_lines_ref_uq").on(t.ref)],
);

export const paymentMethods = pgTable(
  "payment_methods",
  {
    id: uuid("id").primaryKey(),
    accountId: uuid("account_id").notNull(),
    /** Pull gateways only (§17 B4). */
    gateway: text("gateway", { enum: ["tarjeta", "ach"] }).notNull(),
    /** Provider token / mandate — never a card number. */
    tokenRef: text("token_ref").notNull(),
    label: text("label").notNull(),
    status: text("status", { enum: ["activo", "inactivo", "fallido"] }).notNull().default("activo"),
    isDefault: boolean("is_default").notNull().default(false),
    simulated: boolean("simulated").notNull(),
    /** { textVersion, at, ip, userAgent, setupId } */
    consent: jsonb("consent").notNull(),
    ...common,
  },
  (t) => [index("payment_methods_account_idx").on(t.accountId), uniqueIndex("payment_methods_default_uq").on(t.accountId).where(sql`is_default and status = 'activo'`)],
);

export const paymentSetups = pgTable(
  "payment_setups",
  {
    id: uuid("id").primaryKey(),
    accountId: uuid("account_id").notNull(),
    publicToken: text("public_token").notNull(),
    reason: text("reason", { enum: ["alta", "fallo", "manual"] }).notNull(),
    status: text("status", { enum: ["pendiente", "completado", "expirado"] }).notNull().default("pendiente"),
    gateway: text("gateway"),
    sessionRef: text("session_ref"),
    /** Consent evidence captured when the customer starts the registration ({ textVersion, ip, userAgent, at }); copied to the method. */
    consent: jsonb("consent"),
    expiresAt: ts("expires_at").notNull(),
    completedAt: ts("completed_at"),
    methodId: uuid("method_id"),
    ...common,
  },
  (t) => [index("payment_setups_account_idx").on(t.accountId, t.status), index("payment_setups_session_idx").on(t.sessionRef)],
);

export const payments = pgTable(
  "payments",
  {
    id: uuid("id").primaryKey(),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => invoices.id),
    accountId: uuid("account_id").notNull(),
    methodId: uuid("method_id"),
    channel: text("channel", { enum: ["tarjeta", "ach", "yappy", "manual"] }).notNull(),
    /** retencion = ITBMS withheld by the customer (§17 M15), reference = certificate. */
    kind: text("kind", { enum: ["automatico", "pagina", "manual", "retencion"] }).notNull(),
    /** Automatic attempt number; 0 for page/manual. */
    attempt: integer("attempt").notNull().default(0),
    /** charge:<invoiceId>:<attempt> | pay:<invoiceId>:<sessionId> | manual:<invoiceId>:<uuid> */
    idempotencyKey: text("idempotency_key").notNull(),
    status: text("status", { enum: ["pendiente", "aprobado", "rechazado"] }).notNull(),
    amount: money("amount"),
    gatewayRef: text("gateway_ref"),
    sessionRef: text("session_ref"),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    methodInvalid: boolean("method_invalid").notNull().default(false),
    feeEstimated: money("fee_estimated"),
    itbmsWithheld: money("itbms_withheld"),
    reference: text("reference"),
    requestedAt: ts("requested_at").notNull(),
    settledAt: ts("settled_at"),
    ...common,
  },
  (t) => [
    uniqueIndex("payments_idem_uq").on(t.idempotencyKey),
    uniqueIndex("payments_gateway_ref_uq").on(t.channel, t.gatewayRef),
    index("payments_invoice_idx").on(t.invoiceId),
    index("payments_session_idx").on(t.sessionRef),
  ],
);

export const refunds = pgTable(
  "refunds",
  {
    id: uuid("id").primaryKey(),
    creditNoteId: uuid("credit_note_id")
      .notNull()
      .references(() => creditNotes.id),
    paymentId: uuid("payment_id")
      .notNull()
      .references(() => payments.id),
    /** refund:<cnId>:<paymentId> */
    idempotencyKey: text("idempotency_key").notNull(),
    amount: money("amount"),
    status: text("status", { enum: ["pendiente", "aprobado", "rechazado", "manual"] }).notNull(),
    gatewayRef: text("gateway_ref"),
    error: text("error"),
    leaseUntil: ts("lease_until"),
    ...common,
  },
  (t) => [uniqueIndex("refunds_idem_uq").on(t.idempotencyKey)],
);

export const dunningSteps = pgTable(
  "dunning_steps",
  {
    id: uuid("id").primaryKey(),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => invoices.id),
    step: text("step", { enum: ["recordatorio_3", "recordatorio_7", "aviso_15"] }).notNull(),
    dueAt: ts("due_at").notNull(),
    doneAt: ts("done_at").notNull(),
    /** { whatsapp?: { at, source: "enviado"|"constancia", note? }, email?: … } (§17 M7) */
    noticeChannels: jsonb("notice_channels").notNull().default({}),
    /** Set when both channels are present. */
    noticeSentAt: ts("notice_sent_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("dunning_steps_uq").on(t.invoiceId, t.step)],
);

export const suspensions = pgTable(
  "suspensions",
  {
    id: uuid("id").primaryKey(),
    accountId: uuid("account_id").notNull(),
    reason: text("reason").notNull().default("mora"),
    invoiceIds: jsonb("invoice_ids").notNull(),
    suspendedAt: ts("suspended_at").notNull(),
    liftedAt: ts("lifted_at"),
    liftedReason: text("lifted_reason", { enum: ["pago", "manual"] }),
    liftedBy: text("lifted_by"),
    correlationId: uuid("correlation_id").notNull(),
    ...common,
  },
  (t) => [uniqueIndex("suspensions_open_uq").on(t.accountId).where(sql`lifted_at is null`), index("suspensions_account_idx").on(t.accountId, t.suspendedAt)],
);

/** "FAC-2026", "NC-2026" (Panamá year); "FE-01-001" / "FE-04-001" (fiscal numbers per docType:pointOfSale, §17 DGI). */
export const fiscalCounters = pgTable("fiscal_counters", {
  series: text("series").primaryKey(),
  nextValue: integer("next_value").notNull().default(1),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const pacAttempts = pgTable(
  "pac_attempts",
  {
    id: uuid("id").primaryKey(),
    docKind: text("doc_kind", { enum: ["factura", "nota_credito"] }).notNull(),
    docId: uuid("doc_id").notNull(),
    attempt: integer("attempt").notNull(),
    outcome: text("outcome", { enum: ["autorizado", "rechazado", "error"] }).notNull(),
    code: text("code"),
    message: text("message"),
    simulated: boolean("simulated").notNull(),
    at: ts("at").notNull(),
  },
  (t) => [index("pac_attempts_doc_idx").on(t.docKind, t.docId)],
);
