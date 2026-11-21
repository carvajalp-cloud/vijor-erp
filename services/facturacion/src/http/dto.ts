import { SlaIncumplido } from "@vijor/events";
import { z } from "zod";

/** Zod DTOs of CONTRACT §7.1 (`.strict()`: unknown keys are a 400). */
export const uuidParam = z.string().uuid();

const moneyIn = z.string().regex(/^\d{1,9}(\.\d{1,2})?$/, "monto con hasta 2 decimales");
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "fecha AAAA-MM-DD");
const dt = z.string().datetime({ offset: true });

export const invoiceStatus = z.enum(["borrador", "rechazada", "emitida", "pagada", "acreditada"]);

export const invoicesQuery = z
  .object({
    accountId: z.string().uuid().optional(),
    status: invoiceStatus.optional(),
    period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
    overdue: z.enum(["true", "false"]).transform((v) => v === "true").optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();
export type InvoicesQuery = z.infer<typeof invoicesQuery>;

export const accountQuery = z.object({ accountId: z.string().uuid() }).strict();
export const optionalAccountQuery = z.object({ accountId: z.string().uuid().optional() }).strict();

export const manualPaymentBody = z
  .object({
    amount: moneyIn,
    paidAt: dt,
    reference: z.string().trim().min(1).max(80),
    channel: z.enum(["transferencia", "efectivo", "otro"]),
    withholdingAmount: moneyIn.optional(),
    withholdingCertificate: z.string().trim().min(1).max(80).optional(),
  })
  .strict()
  .refine((b) => b.withholdingAmount === undefined || b.withholdingCertificate !== undefined, {
    message: "El número de certificado es obligatorio con la retención",
    path: ["withholdingCertificate"],
  });
export type ManualPaymentBody = z.infer<typeof manualPaymentBody>;

export const noticeEvidenceBody = z.object({ channel: z.enum(["whatsapp", "email"]), note: z.string().trim().min(5).max(300) }).strict();
export type NoticeEvidenceBody = z.infer<typeof noticeEvidenceBody>;

export const dunningBody = z
  .object({ paused: z.boolean(), reason: z.string().trim().min(1).max(300).optional() })
  .strict()
  .refine((b) => !b.paused || b.reason !== undefined, { message: "Indica el motivo de la pausa", path: ["reason"] });
export type DunningBody = z.infer<typeof dunningBody>;

export const emptyBody = z.object({}).strict();
export const orEmpty = <T extends z.ZodTypeAny>(s: T) => z.preprocess((v) => v ?? {}, s);

export const reactivateBody = z.object({ reason: z.string().trim().min(5).max(300) }).strict();

/**
 * `effectiveDate` may be omitted only for `no_renovacion` (a non-renewal ends at the current term end).
 * `at` (dev|test only, 403 `dev_only` elsewhere) is the simulated "now" of the preview, like `/dev/billing/run {at}`.
 */
export const terminationQuery = z
  .object({ exit: z.enum(["garantia", "no_renovacion", "anticipada", "salida_sla", "incumplimiento_proveedor"]), effectiveDate: isoDate.optional(), at: dt.optional() })
  .strict()
  .refine((q) => q.effectiveDate !== undefined || q.exit === "no_renovacion", { path: ["effectiveDate"], message: "fecha AAAA-MM-DD" });
export type TerminationQuery = z.infer<typeof terminationQuery>;

/** A2: one resold site of the termination form; 3+ carrier failures need their reason. */
const linkTerminationInput = z
  .object({
    site: z.string().trim().min(1).max(120),
    carrierPenalty: moneyIn.nullable(),
    penaltyRef: z.string().trim().min(1).max(200).optional(),
    installationCost: moneyIn.nullable().optional(),
    carrierFailures: z.boolean().optional(),
    carrierFailuresNote: z.string().trim().min(3).max(500).optional(),
  })
  .strict()
  .refine((s) => s.carrierFailures !== true || s.carrierFailuresNote !== undefined, { path: ["carrierFailuresNote"], message: "indica el motivo (tickets o fechas de las fallas)" });

export const terminationCalcBody = z
  .object({
    exit: z.enum(["garantia", "no_renovacion", "anticipada", "salida_sla", "incumplimiento_proveedor"]),
    effectiveDate: isoDate.optional(),
    sites: z.array(linkTerminationInput).max(50).default([]),
    at: dt.optional(),
  })
  .strict()
  .refine((q) => q.effectiveDate !== undefined || q.exit === "no_renovacion", { path: ["effectiveDate"], message: "fecha AAAA-MM-DD" })
  .refine((q) => new Set(q.sites.map((s) => s.site)).size === q.sites.length, { path: ["sites"], message: "una sola fila por sede" });
export type TerminationCalcBody = z.infer<typeof terminationCalcBody>;

/** A2 «Créditos del operador». */
export const carrierCreditBody = z
  .object({
    site: z.string().trim().min(1).max(120),
    amount: moneyIn.refine((x) => Number(x) > 0, "mayor que cero"),
    reference: z.string().trim().min(2).max(200),
    recognizedOn: isoDate,
  })
  .strict();
export type CarrierCreditBody = z.infer<typeof carrierCreditBody>;

export const tokenQuery = z.object({ token: z.string().max(100).optional() }).passthrough();

export const payBody = z.object({ gateway: z.string().min(1).max(20) }).strict();
export const setupStartBody = z.object({ gateway: z.string().min(1).max(20), consent: z.boolean() }).strict();

export const devRunBody = z.object({ at: dt.optional(), accountId: z.string().uuid().optional() }).strict();
export type DevRunBody = z.infer<typeof devRunBody>;

export const devHoldBody = z
  .object({ on: z.boolean(), accountId: z.string().uuid().optional(), companyPrefix: z.string().min(3).max(60).optional() })
  .strict()
  .refine((b) => (b.accountId === undefined) !== (b.companyPrefix === undefined), { message: "accountId o companyPrefix (uno de los dos)", path: ["accountId"] });
export type DevHoldBody = z.infer<typeof devHoldBody>;

export const devFixturesBody = z
  .object({
    company: z.string().min(6).max(120).refine((c) => c.startsWith("TEST "), "La empresa debe empezar con «TEST »"),
    gateway: z.literal("tarjeta").optional(),
    /** Phase 5 (§5.3): reuse this account (e.g. a clientes portal fixture); `account_rm` is filled from the body only if missing. */
    accountId: z.string().uuid().optional(),
  })
  .strict();
export type DevFixturesBody = z.infer<typeof devFixturesBody>;

export const devCompleteBody = z
  .object({ outcome: z.enum(["aprobado", "rechazado"]), behaviour: z.enum(["aprobar", "rechazar_1", "rechazar", "colgar"]).optional(), at: dt.optional() })
  .strict();
export type DevCompleteBody = z.infer<typeof devCompleteBody>;

/** A `mesa.sla.incumplido` payload, never simulated (the demo's only way to a credited breach). */
export const devSlaBody = SlaIncumplido.payload.extend({ simulated: z.literal(false) }).strict();
export type DevSlaBody = z.infer<typeof devSlaBody>;

export const devOutboxQuery = z.object({ subject: z.string().min(1).max(120).optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }).strict();
export type DevOutboxQuery = z.infer<typeof devOutboxQuery>;
