/**
 * Phase 4 (CONTRACT §3.1): billing and collections events produced by services/facturacion.
 * Additive only: new subjects and new enums; no value is added to an existing enum.
 */
import { z } from "zod";

import { customerDataAccessSchema } from "./common.js";
import { avisoOperacionSchema, defineEvent, moneySchema, periodSchema } from "./envelope.js";
import { publicLinkSchema } from "./ventas.js";

const uuid = z.string().uuid();
const dt = z.string().datetime({ offset: true });

export const invoiceKindSchema = z.enum(["mensual", "alta", "cierre"]);
export const invoiceLineSourceSchema = z.enum([
  "plan",
  "usuarios_contratados",
  "usuarios_conteo",
  "conecta",
  "combo",
  "instalacion",
  "visita_extra",
  "credito_sla",
  "terminacion",
  // A3 widening (ADR-0017): "Otros productos y servicios" lines (one-time with the first invoice, monthly in advance);
  // consumer-first: contabilidad before facturacion
  "productos",
  // A4 widening (Phase 9, ADR-0018): the 2027 services (NRC once with the first invoice, MRC monthly) and their
  // early-cancellation charge; consumer-first: contabilidad, reportes, mercadeo before facturacion
  "servicios",
]);
export const gatewaySchema = z.enum(["tarjeta", "ach", "yappy"]);
export const paymentChannelSchema = z.enum(["tarjeta", "ach", "yappy", "manual"]);
/** automatico = a card/ACH method on file (Yappy is never automatic, §17 B4); manual = the customer pays on the invoice page. */
export const chargeModeSchema = z.enum(["automatico", "manual"]);
export const creditNoteReasonSchema = z.enum(["garantia", "terminacion", "ajuste", "credito_sla"]);
export const refundStatusSchema = z.enum(["pendiente", "aprobado", "manual"]);
// Event money is moneySchema = { amount: "-?d+.dd", currency: "USD" } (envelope.ts), never a bare string.
// Producers wrap every amount with one helper `usd(x: string)` (ventas quotes.service.ts pattern); consumers read `.amount`.

/** qty is a decimal string (prorated lines keep qty 1; counted users are whole numbers). Negative amount = discount. */
export const invoiceLineSchema = z.object({
  code: z.string().min(1).max(40),
  description: z.string().min(1).max(300),
  qty: z.string().regex(/^\d+(\.\d{1,4})?$/),
  unitPrice: moneySchema,
  amount: moneySchema,
  source: invoiceLineSourceSchema,
  period: periodSchema.optional(),
});

export const FacturaEmitida = defineEvent({
  type: "facturacion.factura.emitida",
  version: 1,
  description:
    "An invoice was authorized by the PAC (CUFE) and its PDF stored; notificaciones sends it to the customer. Charging starts after this event. pacSimulated = test document without fiscal validity.",
  payload: z.object({
    invoiceId: uuid,
    number: z.string().regex(/^FAC-\d{4}-\d{6,}$/),
    fiscalNumber: z.string().min(1).max(40).optional(),
    accountId: uuid,
    company: z.string().min(1),
    kind: invoiceKindSchema,
    period: periodSchema.optional(),
    lines: z.array(invoiceLineSchema).min(1),
    subtotal: moneySchema,
    discount: moneySchema,
    itbms: moneySchema,
    total: moneySchema,
    balance: moneySchema,
    issuedAt: dt,
    dueAt: dt,
    dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), // Panamá due date shown to people (§17 H8)
    cufe: z.string().min(1).max(120),
    pacSimulated: z.boolean(),
    pdfKey: z.string().min(1),
    link: publicLinkSchema,
    firstInvoice: z.boolean(),
    guaranteeUntil: dt.optional(),
    charge: z.object({
      mode: chargeModeSchema,
      gateway: gatewaySchema.optional(),
      methodLabel: z.string().min(1).max(80).optional(),
    }),
  }),
});

export const FacturaPagada = defineEvent({
  type: "facturacion.factura.pagada",
  version: 1,
  description: "The invoice balance reached 0.00 through a payment (gateway or manual). Partial payments emit nothing.",
  payload: z.object({
    invoiceId: uuid,
    number: z.string().min(1),
    accountId: uuid,
    paymentId: uuid,
    channel: paymentChannelSchema,
    amount: moneySchema,
    paidAt: dt,
    methodLabel: z.string().min(1).max(80).optional(),
    link: publicLinkSchema,
  }),
});

export const CobroFallido = defineEvent({
  type: "facturacion.cobro.fallido",
  version: 1,
  description: "An automatic charge attempt was rejected. final = no more automatic attempts with that method.",
  payload: z.object({
    invoiceId: uuid,
    number: z.string().min(1),
    accountId: uuid,
    paymentId: uuid,
    gateway: gatewaySchema,
    attempt: z.number().int().positive(),
    amount: moneySchema,
    reason: z.string().min(1).max(200),
    nextAttemptAt: dt.optional(),
    final: z.boolean(),
    methodLabel: z.string().min(1).max(80).optional(),
    link: publicLinkSchema,
  }),
});

export const FacturaVencida = defineEvent({
  type: "facturacion.factura.vencida",
  version: 1,
  description:
    "Dunning step: 3 and 7 days overdue = reminder; 15 = the contract's prior notice of suspension (suspensionAt present) when the account has a service in force, else a plain reminder plus an internal alert (serviceInForce false).",
  payload: z.object({
    invoiceId: uuid,
    number: z.string().min(1),
    accountId: uuid,
    total: moneySchema,
    balance: moneySchema,
    dueAt: dt,
    /** Panamá due date shown to the customer = date of (dueAt − 1 ms), YYYY-MM-DD (§17 H8). */
    dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    daysOverdue: z.union([z.literal(3), z.literal(7), z.literal(15)]),
    serviceInForce: z.boolean(),
    suspensionAt: dt.optional(),
    link: publicLinkSchema,
  }),
});

export const CuentaSuspendida = defineEvent({
  type: "facturacion.cuenta.suspendida",
  version: 1,
  description: "Service suspended for non-payment after the delivered prior notice. clientes sets the account status; mesa, integraciones and notificaciones honour it.",
  payload: z.object({
    accountId: uuid,
    suspensionId: uuid,
    reason: z.literal("mora"),
    balance: moneySchema,
    invoices: z.array(z.object({ invoiceId: uuid, number: z.string().min(1), balance: moneySchema })).min(1),
    suspendedAt: dt,
    link: publicLinkSchema,
  }),
});

export const CuentaReactivada = defineEvent({
  type: "facturacion.cuenta.reactivada",
  version: 1,
  description: "No invoice is overdue 15 days or more any more (payment) or an admin lifted the suspension.",
  payload: z.object({
    accountId: uuid,
    suspensionId: uuid,
    reason: z.enum(["pago", "manual"]),
    reactivatedAt: dt,
  }),
});

export const NotaCreditoEmitida = defineEvent({
  type: "facturacion.nota_credito.emitida",
  version: 1,
  description: "A credit note was authorized by the PAC: first-month guarantee, unserved days of a termination, or an adjustment. refund = what goes back to the customer.",
  payload: z.object({
    creditNoteId: uuid,
    number: z.string().regex(/^NC-\d{4}-\d{6,}$/),
    fiscalNumber: z.string().min(1).max(40).optional(),
    accountId: uuid,
    invoiceId: uuid,
    invoiceNumber: z.string().min(1),
    reason: creditNoteReasonSchema,
    subtotal: moneySchema,
    itbms: moneySchema,
    total: moneySchema,
    refund: z.object({ amount: moneySchema, channel: paymentChannelSchema, status: refundStatusSchema, methodLabel: z.string().min(1).max(80).optional() }).optional(),
    cufe: z.string().min(1).max(120),
    pacSimulated: z.boolean(),
    pdfKey: z.string().min(1),
    link: publicLinkSchema,
    issuedAt: dt,
    /** Phase 5: the credited invoice's balance after this note (facturacion fills it; reportes uses it, never derives it). */
    invoiceBalanceAfter: moneySchema.optional(),
  }),
});

export const MedioPagoSolicitado = defineEvent({
  type: "facturacion.medio_pago.solicitado",
  version: 1,
  description: "The customer must register (or replace) a payment method on the tokenized site page.",
  payload: z.object({
    accountId: uuid,
    setupId: uuid,
    reason: z.enum(["alta", "fallo", "manual"]),
    link: publicLinkSchema,
    expiresAt: dt,
  }),
});

export const DocumentoFiscalRechazado = defineEvent({
  type: "facturacion.documento_fiscal.rechazado",
  version: 1,
  description: "Internal: the PAC rejected a document (retryable false: staff must fix data and resend) or failed 3 times technically (retryable true).",
  payload: z.object({
    docKind: z.enum(["factura", "nota_credito"]),
    docId: uuid,
    number: z.string().min(1),
    accountId: uuid,
    company: z.string().min(1).optional(),
    code: z.string().min(1).max(40),
    message: z.string().min(1).max(500),
    retryable: z.boolean(),
    at: dt,
  }),
});

/** §17 M6: every approved payment (gateway, page, manual, withholding), partial or total, with the cash data Phase 6 needs. */
export const PagoRegistrado = defineEvent({
  type: "facturacion.pago.registrado",
  version: 1,
  description:
    "A payment was approved and applied to an invoice (partial or total; gateway, invoice page, manual or ITBMS withholding). Carries the estimated gateway fee and the card acquirer's ITBMS withholding for accounting. No customer message (factura.pagada drives pago_recibido).",
  payload: z.object({
    paymentId: uuid,
    invoiceId: uuid,
    invoiceNumber: z.string().min(1),
    accountId: uuid,
    channel: paymentChannelSchema,
    kind: z.enum(["automatico", "pagina", "manual", "retencion"]),
    amount: moneySchema,
    feeEstimated: moneySchema,
    itbmsWithheld: moneySchema,
    balanceAfter: moneySchema,
    partial: z.boolean(),
    reference: z.string().min(1).max(80).optional(),
    paidAt: dt,
  }),
});

/** §17 M6: the final outcome of a refund (gateway or manual). */
export const ReembolsoProcesado = defineEvent({
  type: "facturacion.reembolso.procesado",
  version: 1,
  description: "A refund reached a final state: aprobado (gateway), rechazado (gateway refused: staff must refund by hand, internal alert) or manual (recorded by staff).",
  payload: z.object({
    refundId: uuid,
    creditNoteId: uuid,
    creditNoteNumber: z.string().min(1),
    paymentId: uuid,
    accountId: uuid,
    company: z.string().min(1).optional(),
    channel: paymentChannelSchema,
    amount: moneySchema,
    status: z.enum(["aprobado", "rechazado", "manual"]),
    error: z.string().min(1).max(300).optional(),
    at: dt,
  }),
});

export const FacturacionConsultaRegistrada = defineEvent({
  type: "facturacion.consulta.registrada",
  version: 1,
  description: "Phase 5: access to the account's invoices, credit notes or billing data (throttled); reportes stores it in the access log.",
  payload: customerDataAccessSchema,
});

/**
 * A2 (owner 2026-11-21): inside the first-month guarantee the customer pays nothing for ending a resold link, and Vijor
 * bears what the carrier charges (penalty with its receipt + unamortized link installation). contabilidad posts it as a
 * cost against a payable to the carrier. One event per contract × site (business key `costo_operador:<contractId>:<idx>`).
 */
export const CostoOperadorAbsorbido = defineEvent({
  type: "facturacion.costo_operador.absorbido",
  version: 1,
  description:
    "A2: Vijor absorbs a carrier's early-termination penalty (+ unamortized link installation) because the customer ended inside the first-month guarantee. contabilidad: cost vs payable to carriers.",
  payload: z.object({
    costId: uuid,
    accountId: uuid,
    company: z.string().min(1).optional(),
    subscriptionId: uuid,
    contractId: uuid,
    siteIdx: z.number().int().nonnegative(),
    site: z.string().min(1).max(120),
    amount: moneySchema,
    penalty: moneySchema,
    installation: moneySchema,
    reference: z.string().min(1).max(200).optional(),
    effectiveAt: dt,
    recordedAt: dt,
  }),
});

export const FacturacionAvisoOperacion = defineEvent({
  type: "facturacion.aviso.operacion",
  version: 1,
  description: "Plan B: staff notice from facturacion (subscriptions waiting for their installation).",
  payload: avisoOperacionSchema,
});

export const facturacionEvents = {
  FacturacionAvisoOperacion,
  FacturaEmitida,
  FacturaPagada,
  CobroFallido,
  FacturaVencida,
  CuentaSuspendida,
  CuentaReactivada,
  NotaCreditoEmitida,
  MedioPagoSolicitado,
  DocumentoFiscalRechazado,
  PagoRegistrado,
  ReembolsoProcesado,
  // Phase 5 (11 → 12)
  FacturacionConsultaRegistrada,
  // A2 early termination (12 → 13)
  CostoOperadorAbsorbido,
} as const;

export type InvoiceKind = z.infer<typeof invoiceKindSchema>;
export type InvoiceLineSource = z.infer<typeof invoiceLineSourceSchema>;
export type InvoiceLine = z.infer<typeof invoiceLineSchema>;
export type GatewayCode =z.infer<typeof gatewaySchema>;
export type PaymentChannel = z.infer<typeof paymentChannelSchema>;
export type ChargeMode = z.infer<typeof chargeModeSchema>;
export type CreditNoteReason = z.infer<typeof creditNoteReasonSchema>;
export type RefundStatus = z.infer<typeof refundStatusSchema>;
