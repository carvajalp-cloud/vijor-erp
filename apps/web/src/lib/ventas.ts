import { z } from "zod";

import { serverEnv } from "./env";

/** Server-side bridge to ventas (the browser never calls the service directly). */
const problem = z.object({ status: z.number(), detail: z.string().optional(), errors: z.array(z.object({ path: z.string(), message: z.string() })).optional() });

export type ApiResult<T> = { ok: true; data: T } | { ok: false; status: number; message: string; errors?: { path: string; message: string }[] };

async function call<T>(method: string, path: string, body: unknown, ip: string | undefined): Promise<ApiResult<T>> {
  try {
    const res = await fetch(`${serverEnv.ventasUrl}/api/v1${path}`, {
      method,
      headers: { "content-type": "application/json", ...(ip ? { "x-forwarded-for": ip } : {}) },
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
    console.error(`[ventas] ${method} ${path}:`, err instanceof Error ? err.message : err);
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
  status: z.enum(["enviada", "aceptada", "vencida", "rechazada"]),
  company: z.string().nullable(),
  contactName: z.string(),
  lines: z.array(lineSchema),
  subtotal: z.string(),
  discount: z.string(),
  itbms: z.string(),
  total: z.string(),
  monthlyTotal: z.string(),
  promoApplied: z.string().nullable(),
  validUntil: z.string(),
  hasPdf: z.boolean(),
  contract: z.object({ id: z.string(), token: z.string(), status: z.string() }).nullable(),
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
});
export type ContractPublic = z.infer<typeof contractPublicSchema>;

export const ventas = {
  createLead: (body: unknown, ip?: string) => call<{ id: string }>("POST", "/leads", body, ip),
  availability: () => call<Availability>("GET", "/visit-requests/availability", undefined, undefined),
  requestVisit: (body: unknown, ip?: string) => call<{ visitRequestId: string; leadId: string; token: string; status: string }>("POST", "/visit-requests", body, ip),
  visitStatus: (id: string, token: string) => call<VisitStatus>("GET", `/visit-requests/${id}?token=${token}`, undefined, undefined),
  cancelVisit: (id: string, token: string, reason?: string) => call<{ status: string }>("DELETE", `/visit-requests/${id}?token=${token}`, reason ? { reason } : {}, undefined),
  // Phase 2
  quotePublic: (id: string, token: string) => call<QuotePublic>("GET", `/quotes/${id}/public?token=${token}`, undefined, undefined),
  acceptQuote: (id: string, token: string, body: unknown, ip?: string) => call<{ contractId: string; contractToken: string; alreadyAccepted: boolean }>("POST", `/quotes/${id}/public/accept?token=${token}`, body, ip),
  contractPublic: (id: string, token: string) => call<ContractPublic>("GET", `/contracts/${id}/public?token=${token}`, undefined, undefined),
  requestOtp: (id: string, token: string, channel: "whatsapp" | "email", ip?: string) => call<{ channel: string; to: string; expiresAt: string }>("POST", `/contracts/${id}/public/otp?token=${token}`, { channel }, ip),
  sign: (id: string, token: string, body: unknown, ip?: string) => call<{ status: string; signedAt: string | null }>("POST", `/contracts/${id}/public/sign?token=${token}`, body, ip),
};
