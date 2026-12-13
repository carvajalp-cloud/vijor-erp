import { createHmac, timingSafeEqual } from "node:crypto";

import { z } from "zod";

/**
 * Phase O3: the self-diagnosis («autodiagnóstico desde la caja», spec 12-12 §3 step 3). The customer opens a link on
 * the phone next to the router; the Worker (Cloudflare) runs its own connection test, takes a photo of the current
 * bill and asks a few questions, then POSTs everything to `api.<apex>/diagnosticos` signed with HMAC (same scheme as
 * the site leads, its own secret). Pure rules: no I/O.
 */

/** Bill photo: what the Worker may send (it resizes to ≤ 1600 px JPEG before sending). */
export const BILL_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" } as const;
export type BillType = keyof typeof BILL_TYPES;
export const BILL_MAX_BYTES = 1_500_000;

/** How long a link sent by the vendedora or the agent stays valid. */
export const DIAG_LINK_DAYS = 14;

export const DIAG_PROBLEMS = ["se_cae", "lento", "wifi_no_llega", "sin_respaldo", "virus_o_robo", "correo", "sin_resenas", "otro"] as const;
export const DIAG_STEPS = ["preguntas", "prueba", "factura", "listo"] as const;
export type DiagStep = (typeof DIAG_STEPS)[number];
export type DiagOutcome = "completo" | "fallido";

const measure = (max: number) => z.number().finite().min(0).max(max).nullable();

export const diagnosticAnswers = z
  .object({
    users: z.number().int().min(1).max(500),
    sites: z.number().int().min(1).max(50).default(1),
    businessType: z.string().trim().min(2).max(80),
    /** Current provider and monthly amount as the customer says them: internal, never shown back. */
    provider: z.string().trim().max(80).optional(),
    monthlyAmount: z.number().finite().min(0).max(100_000).optional(),
    problems: z.array(z.enum(DIAG_PROBLEMS)).max(DIAG_PROBLEMS.length).default([]),
    notes: z.string().trim().max(1000).optional(),
  })
  .strict();
export type DiagnosticAnswers = z.infer<typeof diagnosticAnswers>;

/** The Worker's connection test. Measurements stay internal (the customer texts never promise speed). */
export const connectionResult = z
  .object({
    downMbps: measure(100_000),
    upMbps: measure(100_000),
    latencyMs: measure(60_000),
    jitterMs: measure(60_000),
    lossPct: measure(100),
    error: z.string().trim().max(200).optional(),
  })
  .strict();
export type ConnectionResult = z.infer<typeof connectionResult>;

export const siteDiagnosticEnvelope = z
  .object({
    /** The signed link (`<leadId>.<exp>.<sig>`) when the customer came from the vendedora or the agent. */
    link: z.string().trim().max(200).optional(),
    /** Without a link: the contact, validated as a site lead (`createLeadBody`) by the controller. */
    contact: z.record(z.unknown()).optional(),
    step: z.enum(DIAG_STEPS),
    answers: diagnosticAnswers.optional(),
    connection: connectionResult.optional(),
    bill: z
      .object({ contentType: z.enum(Object.keys(BILL_TYPES) as [BillType, ...BillType[]]), data: z.string().max(Math.ceil((BILL_MAX_BYTES * 4) / 3) + 4) })
      .strict()
      .optional(),
    client: z.object({ ip: z.string().trim().max(64).optional(), userAgent: z.string().max(300).optional() }).strict(),
    turnstile: z.object({ verified: z.literal(true), hostname: z.string().max(200).optional() }).strict(),
  })
  .strict()
  .refine((e) => !!e.link || !!e.contact, { message: "link or contact is required", path: ["contact"] });
export type SiteDiagnosticEnvelope = z.infer<typeof siteDiagnosticEnvelope>;

/** Complete = the customer reached the end and the test measured something; anything else goes to the vendedora. */
export function diagnosticOutcome(step: DiagStep, answers: DiagnosticAnswers | undefined, c: ConnectionResult | undefined): DiagOutcome {
  if (step !== "listo" || !answers || !c || c.error) return "fallido";
  return c.downMbps !== null && c.downMbps > 0 && c.latencyMs !== null ? "completo" : "fallido";
}

/** Decodes and checks the bill photo: base64 only, within the size limit, and the bytes match the declared type. */
export function decodeBill(bill: { contentType: BillType; data: string }): { ok: true; bytes: Buffer; ext: string } | { ok: false; message: string } {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(bill.data)) return { ok: false, message: "la foto no viene en base64" };
  const bytes = Buffer.from(bill.data, "base64");
  if (bytes.length === 0) return { ok: false, message: "la foto está vacía" };
  if (bytes.length > BILL_MAX_BYTES) return { ok: false, message: "la foto pesa demasiado" };
  const magic: Record<BillType, (b: Buffer) => boolean> = {
    "image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
    "image/png": (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    "image/webp": (b) => b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP",
    "application/pdf": (b) => b.subarray(0, 5).toString("latin1") === "%PDF-",
  };
  if (!magic[bill.contentType](bytes)) return { ok: false, message: "el archivo no es la imagen que dice ser" };
  return { ok: true, bytes, ext: BILL_TYPES[bill.contentType] };
}

/** The one-line summary the lead timeline and the vendedora's task show. */
export function diagnosticSummary(outcome: DiagOutcome, step: DiagStep, a: DiagnosticAnswers | undefined): string {
  const who = a ? `${a.businessType}, ${a.users} ${a.users === 1 ? "usuario" : "usuarios"}` : "sin respuestas";
  if (outcome === "completo") return `Autodiagnóstico completo (${who})`;
  const where = { preguntas: "en las preguntas", prueba: "en la prueba de conexión", factura: "en la foto de la factura", listo: "sin medir la conexión" }[step];
  return `Autodiagnóstico sin terminar: se quedó ${where} (${who})`;
}

// ── the signed link ──────────────────────────────────────────────────────────────────────────────────────────────

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function linkSig(secret: string, leadId: string, exp: number): string {
  return createHmac("sha256", secret).update(`diag.${leadId}.${exp}`, "utf8").digest("hex").slice(0, 32);
}

/** `<leadId>.<exp unix seconds>.<32 hex>`: minted and checked by ventas only (DIAG_LINK_SECRET never leaves it). */
export function signDiagnosticLink(secret: string, leadId: string, nowSec: number, days = DIAG_LINK_DAYS): { token: string; exp: number } {
  const exp = nowSec + days * 86_400;
  return { token: `${leadId}.${exp}.${linkSig(secret, leadId, exp)}`, exp };
}

export type LinkCheck = { ok: true; leadId: string } | { ok: false; reason: "formato" | "vencido" | "no_coincide" };

export function verifyDiagnosticLink(secret: string, token: string, nowSec: number): LinkCheck {
  const parts = token.split(".");
  if (parts.length !== 3) return { ok: false, reason: "formato" };
  const [leadId, expRaw, sig] = parts as [string, string, string];
  if (!UUID.test(leadId) || !/^\d{1,12}$/.test(expRaw) || !/^[0-9a-f]{32}$/.test(sig)) return { ok: false, reason: "formato" };
  const exp = Number(expRaw);
  if (exp < nowSec) return { ok: false, reason: "vencido" };
  const ok = timingSafeEqual(Buffer.from(sig, "hex"), Buffer.from(linkSig(secret, leadId, exp), "hex"));
  return ok ? { ok: true, leadId } : { ok: false, reason: "no_coincide" };
}
