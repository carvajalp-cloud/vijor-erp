import { z } from "zod";

import { docsEnv as serverEnv } from "./env";
import type { ClientCtx } from "./ventas";

/**
 * Server-side bridge to facturacion (Phase 4, CONTRACT §10.2): the customer's tokenized invoice and payment-method
 * pages. Only route handlers and server components import this file; the browser never calls the service.
 * Every answer is validated with Zod: a drifted service shows "not found" instead of a broken page.
 */
const problem = z.object({
  status: z.number(),
  detail: z.string().optional(),
  errors: z.array(z.object({ path: z.string(), code: z.string().optional(), message: z.string() })).optional(),
});

export type BillingError = { path: string; code?: string | undefined; message: string };
export type BillingResult<T> = { ok: true; data: T } | { ok: false; status: number; message: string; errors?: BillingError[] };

async function call<T>(method: string, path: string, body: unknown, ctx?: ClientCtx): Promise<BillingResult<T>> {
  try {
    const res = await fetch(`${serverEnv.facturacionUrl}/api/v1${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        ...(ctx?.ip ? { "x-forwarded-for": ctx.ip } : {}),
        ...(ctx?.userAgent ? { "user-agent": ctx.userAgent.slice(0, 300) } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    const json: unknown = res.status === 204 ? null : await res.json().catch(() => null);
    if (!res.ok) {
      const p = problem.safeParse(json);
      return {
        ok: false,
        status: res.status,
        message: p.success ? (p.data.detail ?? "error") : "error",
        ...(p.success && p.data.errors ? { errors: p.data.errors } : {}),
      };
    }
    return { ok: true, data: json as T };
  } catch (err) {
    console.error(`[facturacion] ${method} ${path.replace(/\?.*$/, "")}:`, err instanceof Error ? err.message : err);
    return { ok: false, status: 503, message: "servicio no disponible" };
  }
}

function parsed<T>(r: BillingResult<unknown>, schema: z.ZodType<T, z.ZodTypeDef, unknown>, label: string): BillingResult<T> {
  if (!r.ok) return r;
  const p = schema.safeParse(r.data);
  if (p.success) return { ok: true, data: p.data };
  console.error(`[facturacion] ${label}: unexpected response`, p.error.issues.slice(0, 3));
  return { ok: false, status: 502, message: "respuesta inesperada" };
}

/** Binary passthrough (invoice and credit-note PDFs). */
async function fetchPdf(path: string): Promise<{ ok: true; bytes: ArrayBuffer; filename: string } | { ok: false; status: number }> {
  try {
    const res = await fetch(`${serverEnv.facturacionUrl}/api/v1${path}`, { cache: "no-store", signal: AbortSignal.timeout(30_000) });
    if (!res.ok) return { ok: false, status: res.status === 404 ? 404 : res.status };
    const disposition = res.headers.get("content-disposition") ?? "";
    const filename = /filename="([^"]+)"/.exec(disposition)?.[1] ?? "factura.pdf";
    return { ok: true, bytes: await res.arrayBuffer(), filename };
  } catch {
    return { ok: false, status: 503 };
  }
}

/** Money as a decimal string: the HTTP API sends strings (numeric(12,2)); `{ amount }` (event style) is accepted too. */
const amount = z.preprocess((v) => {
  if (v && typeof v === "object" && "amount" in v) return v.amount;
  if (typeof v === "number") return v.toFixed(2);
  return v;
}, z.string().regex(/^-?\d+(\.\d+)?$/));

const numberish = z.preprocess((v) => (typeof v === "number" ? String(v) : v), z.string());

export const billingStatusSchema = z.object({
  envName: z.string(),
  billingEnabled: z.boolean().default(true),
  paymentsMode: z.enum(["simulated", "real"]),
  pacMode: z.enum(["simulated", "real"]),
  gateways: z.array(z.string()).default([]),
  /** The automatic (merchant-initiated) gateways: card and ACH only — never Yappy (§17 B4). */
  pullGateways: z.array(z.string()).default([]),
});
export type BillingStatus = z.infer<typeof billingStatusSchema>;

const lineSchema = z.preprocess(
  (v) => (v && typeof v === "object" && !("amount" in v) && "lineTotal" in v ? { ...v, amount: v.lineTotal } : v),
  z.object({ description: z.string(), qty: numberish.optional(), unitPrice: amount.optional(), amount }),
);

const creditNoteSchema = z.object({
  id: z.string(),
  number: z.string(),
  reason: z.string().nullable().optional(),
  total: amount.optional(),
  issuedAt: z.string().nullable().optional(),
});

/** `GET /public/invoices/:id?token=` — the customer's view (CONTRACT §7.1, F10.2). */
export const invoicePublicSchema = z.preprocess(
  (v) => {
    if (!v || typeof v !== "object") return v;
    const o = v as Record<string, unknown>;
    // the DGI query link may be named after the PAC field (qrUrl) or as a plain link
    return { ...o, qrUrl: o["qrUrl"] ?? o["dgiUrl"] ?? o["queryUrl"] ?? null };
  },
  z.object({
    id: z.string(),
    number: z.string(),
    fiscalNumber: z.string().nullable().default(null),
    kind: z.string().optional(),
    /** emitida | pagada | acreditada | vencida (facturacion already reports an overdue open invoice as "vencida"). */
    status: z.string(),
    company: z.string().nullable().default(null),
    issuedAt: z.string().nullable().default(null),
    dueAt: z.string().nullable().default(null),
    /** Panamá due date (YYYY-MM-DD) = `dueDateOf(dueAt)` (§17 H8): the "Vence el" label uses it, never `dueAt`. */
    dueDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .default(null),
    period: z.string().nullable().optional(),
    lines: z.array(lineSchema),
    subtotal: amount,
    discount: amount.default("0.00"),
    itbms: amount,
    itbmsRate: numberish,
    total: amount,
    balance: amount,
    cufe: z.string().nullable().default(null),
    qrUrl: z.string().url().nullable().default(null),
    pacSimulated: z.boolean().nullable().default(null),
    overdueDays: z.number().nullable().default(null),
    firstInvoice: z.boolean().default(false),
    guaranteeUntil: z.string().nullable().default(null),
    creditNotes: z.array(creditNoteSchema).default([]),
    /** The page payments of this invoice: one still waiting for the provider, and the status of the newest one. */
    payment: z
      .object({ pending: z.boolean().default(false), lastPageStatus: z.enum(["pendiente", "aprobado", "rechazado"]).nullable().default(null) })
      .default({ pending: false, lastPageStatus: null }),
    /** The pay-now gateways facturacion offers for this invoice (empty when it is not payable); null = older service. */
    payGateways: z.array(z.string()).nullable().default(null),
  }),
);
export type InvoicePublic = z.infer<typeof invoicePublicSchema>;

/** `GET /public/payment-setups/:id?token=` (CONTRACT §7.1, F10.1). */
export const setupPublicSchema = z.object({
  company: z.string(),
  status: z.enum(["pendiente", "completado", "expirado"]),
  gateways: z.array(z.string()).default([]),
  expiresAt: z.string(),
  consentText: z.string().default(""),
  consentVersion: z.string().default(""),
});
export type SetupPublic = z.infer<typeof setupPublicSchema>;

/** The answer of `/pay` and `/start`: a hosted page of the provider (real) or a test session (simulated). */
export const sessionSchema = z.discriminatedUnion("mode", [
  z.object({ sessionId: z.string(), mode: z.literal("simulated") }),
  z.object({ sessionId: z.string(), mode: z.literal("real"), redirectUrl: z.string().url() }),
]);
export type BillingSession = z.infer<typeof sessionSchema>;

export const PAY_GATEWAYS = ["yappy", "tarjeta"] as const;
export type PayGateway = (typeof PAY_GATEWAYS)[number];
export const SETUP_GATEWAYS = ["tarjeta", "ach"] as const;
export type SetupGateway = (typeof SETUP_GATEWAYS)[number];
export const SIM_BEHAVIOURS = ["aprobar", "rechazar_1", "rechazar"] as const;
export type SimBehaviour = (typeof SIM_BEHAVIOURS)[number];

export const ID_RE = /^[0-9a-f-]{36}$/;
export const TOKEN_RE = /^[0-9a-f]{48}$/;
/** Session references of the gateways (e.g. `sim-pay:yappy:<uuid>`), passed back to the dev simulator only. */
export const SESSION_RE = /^[A-Za-z0-9:._-]{1,200}$/;

const q = (token: string) => `?token=${encodeURIComponent(token)}`;

export const facturacion = {
  status: async () => parsed(await call<unknown>("GET", "/status", undefined), billingStatusSchema, "status"),
  invoicePublic: async (id: string, token: string) => parsed(await call<unknown>("GET", `/public/invoices/${id}${q(token)}`, undefined), invoicePublicSchema, "invoicePublic"),
  invoicePdf: (id: string, token: string) => fetchPdf(`/public/invoices/${id}/pdf${q(token)}`),
  creditNotePdf: (creditNoteId: string, token: string) => fetchPdf(`/public/credit-notes/${creditNoteId}/pdf${q(token)}`),
  payInvoice: async (id: string, token: string, gateway: PayGateway, ctx?: ClientCtx) =>
    parsed(await call<unknown>("POST", `/public/invoices/${id}/pay${q(token)}`, { gateway }, ctx), sessionSchema, "payInvoice"),
  setupPublic: async (id: string, token: string) => parsed(await call<unknown>("GET", `/public/payment-setups/${id}${q(token)}`, undefined), setupPublicSchema, "setupPublic"),
  startSetup: async (id: string, token: string, gateway: SetupGateway, ctx?: ClientCtx) =>
    parsed(await call<unknown>("POST", `/public/payment-setups/${id}/start${q(token)}`, { gateway, consent: true }, ctx), sessionSchema, "startSetup"),
  /** Dev/test only: facturacion answers 403 outside dev/test or with the real gateway (the route handlers turn it into 404). */
  completeSimulated: (sessionId: string, body: { outcome: "aprobado" | "rechazado"; behaviour?: SimBehaviour | undefined }) =>
    call<unknown>("POST", `/dev/pagos/sessions/${encodeURIComponent(sessionId)}/complete`, body),
};

/**
 * The gateways the invoice page offers to pay now: Yappy and card. The invoice's own `payGateways` (what facturacion
 * accepts for this invoice, empty when it is not payable) wins; `/status.gateways` is the fallback.
 */
export function payGateways(status: BillingStatus | null, invoice?: Pick<InvoicePublic, "payGateways">): PayGateway[] {
  const offered = invoice?.payGateways ?? status?.gateways ?? null;
  if (!offered) return [];
  return PAY_GATEWAYS.filter((g) => offered.includes(g));
}

/** The automatic methods of the setup page: only `/status.pullGateways` (card, ACH), never Yappy (§17 B4). */
export function setupGateways(status: BillingStatus | null, setup: SetupPublic): SetupGateway[] {
  if (!status) return [];
  return SETUP_GATEWAYS.filter((g) => status.pullGateways.includes(g) && (setup.gateways.length === 0 || setup.gateways.includes(g)));
}

const PANAMA_TZ = "America/Panama";
const dateFmt = new Intl.DateTimeFormat("es-PA", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" });
const dayKeyFmt = new Intl.DateTimeFormat("en-CA", { timeZone: PANAMA_TZ, year: "numeric", month: "2-digit", day: "2-digit" });

/** "2027-01-06" → "6 de enero de 2027" (a calendar date, no time zone shift). */
export function dateLabel(isoDate: string): string {
  return dateFmt.format(new Date(`${isoDate}T12:00:00Z`));
}

/** An instant → the Panamá calendar date "YYYY-MM-DD". */
export function panamaDate(iso: string): string {
  return dayKeyFmt.format(new Date(iso));
}

/** The status the customer reads: an emitted invoice past its Panamá due date (or with overdue days) reads "Vencida". */
export function displayStatus(inv: InvoicePublic, now = new Date()): "emitida" | "pagada" | "acreditada" | "vencida" | null {
  if (inv.status === "vencida") return "vencida";
  if (inv.status === "emitida") {
    const overdue = (inv.overdueDays ?? 0) > 0 || (inv.dueDate !== null && inv.dueDate < panamaDate(now.toISOString()));
    return overdue ? "vencida" : "emitida";
  }
  if (inv.status === "pagada" || inv.status === "acreditada") return inv.status;
  return null;
}

/** True when the amount string is above zero (decimal strings only; no float arithmetic on money). */
export function positive(amountStr: string): boolean {
  return !amountStr.startsWith("-") && /[1-9]/.test(amountStr);
}

export function notZero(amountStr: string): boolean {
  return /[1-9]/.test(amountStr);
}
