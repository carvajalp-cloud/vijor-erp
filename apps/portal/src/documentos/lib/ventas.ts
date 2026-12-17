import { z } from "zod";

import { docsEnv as serverEnv } from "./env";

/** Server-side bridge to ventas (the browser never calls the service directly). */
const problem = z.object({ status: z.number(), detail: z.string().optional(), errors: z.array(z.object({ path: z.string(), message: z.string() })).optional() });

export type ApiResult<T> = { ok: true; data: T } | { ok: false; status: number; message: string; errors?: { path: string; message: string }[] };

/** The visitor's IP and browser user agent, forwarded to ventas as signature and acceptance evidence (A1, D35). */
export interface ClientCtx {
  ip?: string | undefined;
  userAgent?: string | undefined;
}

/** Builds the ctx of a route handler: the first `x-forwarded-for` hop (set by Caddy) and the browser's `user-agent`. */
export function clientCtx(req: Request): ClientCtx {
  return {
    ip: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || undefined,
    userAgent: req.headers.get("user-agent") ?? undefined,
  };
}

async function call<T>(method: string, path: string, body: unknown, ctx?: ClientCtx): Promise<ApiResult<T>> {
  try {
    const res = await fetch(`${serverEnv.ventasUrl}/api/v1${path}`, {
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
      return { ok: false, status: res.status, message: p.success ? (p.data.detail ?? "error") : "error", ...(p.success && p.data.errors ? { errors: p.data.errors } : {}) };
    }
    return { ok: true, data: json as T };
  } catch (err) {
    console.error(`[ventas] ${method} ${path.replace(/\?.*$/, "")}:`, err instanceof Error ? err.message : err);
    return { ok: false, status: 503, message: "servicio no disponible" };
  }
}

/** Binary passthrough (PDFs). */
export async function fetchPdf(path: string): Promise<{ ok: true; bytes: ArrayBuffer; filename: string } | { ok: false; status: number }> {
  try {
    const res = await fetch(`${serverEnv.ventasUrl}/api/v1${path}`, { cache: "no-store", signal: AbortSignal.timeout(20_000) });
    if (!res.ok) return { ok: false, status: res.status };
    const disposition = res.headers.get("content-disposition") ?? "";
    const filename = /filename="([^"]+)"/.exec(disposition)?.[1] ?? "documento.pdf";
    return { ok: true, bytes: await res.arrayBuffer(), filename };
  } catch {
    return { ok: false, status: 503 };
  }
}

export const availabilitySchema = z.object({
  timezone: z.string(),
  durationMin: z.number(),
  generatedAt: z.string().nullable(),
  slots: z.array(z.object({ startAt: z.string() })),
});
export type Availability = z.infer<typeof availabilitySchema>;

export const visitStatusSchema = z.object({
  id: z.string(),
  status: z.enum(["solicitada", "confirmada", "rechazada", "cancelada"]),
  startAt: z.string().nullable(),
  durationMin: z.number(),
  address: z.string(),
  technicianName: z.string().nullable(),
  nextAvailableAt: z.string().nullable(),
  contactName: z.string(),
});
export type VisitStatus = z.infer<typeof visitStatusSchema>;

const lineSchema = z.object({ code: z.string(), description: z.string(), qty: z.number(), unitPrice: z.string(), lineTotal: z.string(), recurring: z.boolean() });

export const quotePublicSchema = z.object({
  id: z.string(),
  number: z.string(),
  /** A1: "visita_extra" = the automatic quote of a billable extra visit (accepted or rejected, no legal data). */
  kind: z.enum(["plan", "visita_extra"]).default("plan"),
  status: z.enum(["enviada", "aceptada", "vencida", "rechazada", "anulada"]),
  company: z.string().nullable(),
  contactName: z.string(),
  lines: z.array(lineSchema),
  subtotal: z.string(),
  discount: z.string(),
  itbms: z.string(),
  total: z.string(),
  monthlyTotal: z.string(),
  /** A3: one-time and monthly apart, each with ITBMS (ventas quoteSplit); null from a ventas before A3. */
  split: z
    .object({
      oneTime: z.object({ subtotal: z.string(), itbms: z.string(), total: z.string() }),
      monthly: z.object({ subtotal: z.string(), itbms: z.string(), total: z.string() }),
    })
    .nullable()
    .default(null),
  /** A4 (Phase 9): a 2027 services proposal — the one-time and monthly blocks as signed (never the carrier). */
  services: z
    .object({
      nrc: z.object({ subtotal: z.string(), discount: z.string(), itbms: z.string(), total: z.string() }),
      mrc: z.object({ subtotal: z.string(), discount: z.string(), itbms: z.string(), total: z.string() }),
      firstPayment: z.string(),
      contractValue: z.string(),
      termMonths: z.number(),
      usesOwnInternet: z.boolean(),
      lines: z.array(z.object({ description: z.string(), chargeType: z.enum(["nrc", "mrc"]), qty: z.number(), unitPrice: z.string(), lineTotal: z.string() })),
    })
    .nullable()
    .default(null),
  promoApplied: z.string().nullable(),
  validUntil: z.string(),
  hasPdf: z.boolean(),
  /** Pablo 17-12: what the customer may change before accepting (null when not allowed). */
  editable: z
    .object({
      users: z.number().nullable(),
      addons: z.array(z.object({ code: z.string(), name: z.string(), qty: z.number() })),
      items: z.array(z.object({ index: z.number(), description: z.string(), qty: z.number() })),
    })
    .nullable()
    .default(null),
  contract: z.object({ id: z.string(), token: z.string(), status: z.string() }).nullable(),
  extraVisit: z
    .object({ ticketNumber: z.string().nullable(), scheduledAt: z.string(), visitsIncluded: z.number(), acceptBy: z.string() })
    .nullable()
    .default(null),
});
export type QuotePublic = z.infer<typeof quotePublicSchema>;

export const contractPublicSchema = z.object({
  id: z.string(),
  number: z.string(),
  status: z.enum(["enviado", "firmado", "anulado"]),
  company: z.string(),
  ruc: z.string(),
  legalRepresentative: z.string(),
  planName: z.string(),
  users: z.number(),
  monthlyTotal: z.string(),
  termMonths: z.number(),
  internetSites: z.array(z.string()),
  quoteNumber: z.string(),
  signedAt: z.string().nullable(),
  channels: z.object({ whatsapp: z.boolean(), email: z.boolean() }),
  maskedWhatsapp: z.string().nullable(),
  maskedEmail: z.string().nullable(),
  /** A1 (D23): the three declarations the signer accepts, served by ventas and stored verbatim. */
  declarations: z.object({ version: z.string(), items: z.array(z.object({ key: z.string(), text: z.string() })).length(3) }),
  templateVersion: z.string().nullable(),
  /** SHA-256 of the document presented for signature (null for contracts issued before A1). */
  documentSha256: z.string().nullable().default(null),
});
export type ContractPublic = z.infer<typeof contractPublicSchema>;

/** Validates a ventas answer with its schema (a drifted service shows "not found" instead of a broken page). */
function parsed<T>(r: ApiResult<unknown>, schema: z.ZodType<T, z.ZodTypeDef, unknown>, label: string): ApiResult<T> {
  if (!r.ok) return r;
  const p = schema.safeParse(r.data);
  if (p.success) return { ok: true, data: p.data };
  console.error(`[ventas] ${label}: unexpected response`, p.error.issues.slice(0, 3));
  return { ok: false, status: 502, message: "respuesta inesperada" };
}

export type ExtraVisitAnswer = { status: "aceptada" | "rechazada"; alreadyAnswered: boolean };

export const ventas = {
  createLead: (body: unknown, ctx?: ClientCtx) => call<{ id: string }>("POST", "/leads", body, ctx),
  availability: () => call<Availability>("GET", "/visit-requests/availability", undefined),
  requestVisit: (body: unknown, ctx?: ClientCtx) => call<{ visitRequestId: string; leadId: string; token: string; status: string }>("POST", "/visit-requests", body, ctx),
  visitStatus: (id: string, token: string) => call<VisitStatus>("GET", `/visit-requests/${id}?token=${token}`, undefined),
  cancelVisit: (id: string, token: string, reason?: string, ctx?: ClientCtx) => call<{ status: string }>("DELETE", `/visit-requests/${id}?token=${token}`, reason ? { reason } : {}, ctx),
  // Phase 2 (+ A1)
  quotePublic: async (id: string, token: string) => parsed(await call<unknown>("GET", `/quotes/${id}/public?token=${token}`, undefined), quotePublicSchema, "quotePublic"),
  quoteQuantities: (id: string, token: string, body: unknown, ctx?: ClientCtx) => call<unknown>("POST", `/quotes/${id}/public/quantities?token=${token}`, body, ctx),
  acceptQuote: (id: string, token: string, body: unknown, ctx?: ClientCtx) => call<{ contractId: string; contractToken: string; alreadyAccepted: boolean }>("POST", `/quotes/${id}/public/accept?token=${token}`, body, ctx),
  acceptExtraVisit: (id: string, token: string, body: unknown, ctx?: ClientCtx) => call<ExtraVisitAnswer>("POST", `/quotes/${id}/public/accept-extra-visit?token=${token}`, body, ctx),
  rejectExtraVisit: (id: string, token: string, body: unknown, ctx?: ClientCtx) => call<ExtraVisitAnswer>("POST", `/quotes/${id}/public/reject-extra-visit?token=${token}`, body, ctx),
  contractPublic: async (id: string, token: string) => parsed(await call<unknown>("GET", `/contracts/${id}/public?token=${token}`, undefined), contractPublicSchema, "contractPublic"),
  requestOtp: (id: string, token: string, channel: "whatsapp" | "email", ctx?: ClientCtx) => call<{ channel: string; to: string; expiresAt: string }>("POST", `/contracts/${id}/public/otp?token=${token}`, { channel }, ctx),
  sign: (id: string, token: string, body: unknown, ctx?: ClientCtx) => call<{ status: string; signedAt: string | null }>("POST", `/contracts/${id}/public/sign?token=${token}`, body, ctx),
};
