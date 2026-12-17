/**
 * Real WhatsApp (Meta Cloud API): what leaves for one outbound row. Inside Meta's 24-hour customer-service window
 * (the person wrote to the business number in the last 24 h) the rendered free text goes out as today; outside it only
 * an approved template can be sent, with positional parameters in the order the `{{x}}` placeholders appear in the
 * body registered in Meta (`waTemplateBody ?? body`); a code without a Meta template is refused with a clear reason
 * and never retried as free text. The signing code (`firma_otp`) always goes as the AUTHENTICATION template.
 * Pure: no I/O. The service brings the last inbound instant from `messages`.
 */
import type { TemplateDef } from "./templates.js";

/** Language code of every transactional Meta template (registered as "Español", `es`, never `es_MX`/`es_ES`). */
export const WA_TEMPLATE_LANGUAGE = "es";
export const WINDOW_24H_MS = 24 * 60 * 60 * 1000;
/** `messages.error` of a WhatsApp refused in real mode: outside the window and the code has no Meta template. */
export const OUT_OF_WINDOW_NO_TEMPLATE = "fuera_de_ventana_sin_plantilla";
/** O12 (Pablo, 16-12): every internal alert to a staff number that has no template of its own goes through this one. */
export const STAFF_WA_TEMPLATE_NAME = "vijor_aviso_interno";
const STAFF_PARAM_MAX = 900;
/** Meta refuses a text parameter longer than this. */
export const WA_PARAM_MAX_LENGTH = 1024;
/** Meta refuses an empty parameter: an empty segment variable (hoursNote, periodText, testNote…) goes as a dash. */
export const WA_PARAM_EMPTY = "—";
/** Practical limit of body parameters per template (CONTRACT: 10). */
export const WA_MAX_PARAMS = 10;
export const OTP_TEMPLATE_CODE = "firma_otp";
/** Fallback Meta name of the signing code (the definition carries the same name). */
export const OTP_WA_TEMPLATE_NAME = "vijor_firma_otp";
/** `excerpt` of ticket_respuesta outside the window: the first characters of the staff reply, one line. */
export const REPLY_EXCERPT_MAX = 120;

/** `messages.variables` as stored (jsonb): the handler variables plus `extra` keys never rendered. */
export type TemplateVars = Record<string, unknown>;

/** A button component of a template message (AUTHENTICATION "copy code": `sub_type url`, index 0, the code). */
export interface TemplateButtonParams {
  subType: "url" | "quick_reply";
  index: number;
  params: string[];
}

export type WhatsappDelivery =
  | { kind: "text" }
  | { kind: "template"; name: string; language: string; params: string[]; buttons: TemplateButtonParams[] }
  | { kind: "failed"; reason: string };

export type WaTemplateSource = Pick<TemplateDef, "code" | "body" | "waTemplateName" | "waTemplateBody">;

/** Inside the window: an inbound from the number at or after `now − 24 h`. */
export function withinWindow(lastInboundAt: Date | undefined, now: Date): boolean {
  return lastInboundAt !== undefined && lastInboundAt.getTime() >= now.getTime() - WINDOW_24H_MS;
}

/** The body registered in Meta: the explicit one, else the free text. */
export function metaBodyOf(template: WaTemplateSource): string {
  return template.waTemplateBody ?? template.body;
}

/** Placeholder names in order of appearance (a repeated placeholder is a repeated positional parameter). */
export function templateParamNames(body: string): string[] {
  return [...body.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)].map((m) => m[1] ?? "");
}

/**
 * One line: tabs become spaces, a line break becomes " · " (a plain space after a sentence end such as ".", ":" or
 * "!"), runs of spaces collapse (Meta refuses more than four in a row). Edge whitespace becomes a single space, never
 * nothing: a segment variable glued to the previous word (`{{number}}{{periodText}}`, `{{number}}.{{hoursNote}}`)
 * keeps the space the free text has. Blank and non-text values become "".
 */
export function flattenParam(value: unknown): string {
  const raw = typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
  const text = raw.replace(/\t/g, " ");
  const core = text.trim();
  if (core === "") return "";
  const lead = /^\s/.test(text) ? " " : "";
  const trail = /\s$/.test(text) ? " " : "";
  const flat = core
    .replace(/[^\S\n]*\n\s*/g, (_m, offset: number) => (/[.!?:;…]$/.test(core.slice(0, offset).trimEnd()) ? " " : " · "))
    .replace(/[ \u00a0]{2,}/g, " ");
  return `${lead}${flat}${trail}`;
}

/** A Meta-safe text parameter: flattened, never empty ("—"), at most 1024 characters (cut with "…"). Idempotent. */
export function sanitizeTemplateParam(value: unknown): string {
  const text = flattenParam(value);
  if (text === "") return WA_PARAM_EMPTY;
  return text.length > WA_PARAM_MAX_LENGTH ? `${text.slice(0, WA_PARAM_MAX_LENGTH - 1).trimEnd()}…` : text;
}

/** Positional parameters of the Meta body, in order of appearance, sanitized. */
export function templateParams(metaBody: string, vars: TemplateVars): string[] {
  return templateParamNames(metaBody).map((name) => sanitizeTemplateParam(vars[name]));
}

/** First `max` characters of a staff reply on one line, trimmed ("" when empty); a cut reply ends with "…". */
export function replyExcerpt(text: string | undefined, max = REPLY_EXCERPT_MAX): string {
  const flat = flattenParam(text).trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

/**
 * The decision for one outbound WhatsApp in real mode.
 * 1. `firma_otp` → always its AUTHENTICATION template (body parameter + "copy code" button), window or not.
 * 2. Inside the 24-hour window → the rendered free text (the row's body).
 * 3. Outside it, a code with a Meta name → that template with its positional parameters.
 * 4. Outside it, no Meta name → `failed` with `fuera_de_ventana_sin_plantilla`; free text is never attempted.
 */
export function whatsappDelivery(template: WaTemplateSource | undefined, vars: TemplateVars, lastInboundAt: Date | undefined, now: Date, staffBody?: string): WhatsappDelivery {
  if (template?.code === OTP_TEMPLATE_CODE) {
    const code = sanitizeTemplateParam(vars["code"]);
    return {
      kind: "template",
      name: template.waTemplateName ?? OTP_WA_TEMPLATE_NAME,
      language: WA_TEMPLATE_LANGUAGE,
      params: [code],
      buttons: [{ subType: "url", index: 0, params: [code] }],
    };
  }
  if (withinWindow(lastInboundAt, now)) return { kind: "text" };
  if (template?.waTemplateName) {
    return { kind: "template", name: template.waTemplateName, language: WA_TEMPLATE_LANGUAGE, params: templateParams(metaBodyOf(template), vars), buttons: [] };
  }
  // 5. A staff number (internal alert) without a template of its own → the generic internal template with the text
  if (staffBody !== undefined) {
    const text = sanitizeTemplateParam(staffBody);
    return { kind: "template", name: STAFF_WA_TEMPLATE_NAME, language: WA_TEMPLATE_LANGUAGE, params: [text.length > STAFF_PARAM_MAX ? `${text.slice(0, STAFF_PARAM_MAX - 1).trimEnd()}…` : text], buttons: [] };
  }
  return { kind: "failed", reason: OUT_OF_WINDOW_NO_TEMPLATE };
}

/** Pablo's rule (2026-12-13): the reason a held WhatsApp waits; an admin authorizes or discards it in the ERP. */
export const FIRST_CONTACT_HELD = "primer_contacto_por_autorizar";

/**
 * Pablo's rule (2026-12-13): a real WhatsApp may answer a customer who wrote in the last 24 hours; when Vijor would
 * write first (no inbound from that number in 24 h) it waits for an admin's authorization (`waApprovedAt`).
 */
/**
 * Pablo (2026-12-15, option 1): visit messages leave without authorization (approved Meta templates; the customer
 * booked the visit). Everything else that writes first still waits for an admin.
 */
export const VISIT_AUTO_CODES: ReadonlySet<string> = new Set([
  "visita_confirmada",
  "visita_recordatorio",
  "visita_soporte_confirmada",
  "visita_preventiva_agendada",
  "visita_extra_no_aceptada",
  "visita_en_camino",
  "visita_documento",
  "visita_cancelada",
]);

/**
 * Pablo (2026-12-16, plan A): the signing flow the customer started leaves on its own: the signing code, the signing
 * link after the customer accepted the quote and the payment-method link right after the signature.
 */
export const CUSTOMER_FLOW_CODES: ReadonlySet<string> = new Set(["firma_otp", "contrato_para_firma", "medio_pago_solicitud"]);

/** True when a WhatsApp code never waits for the first-contact authorization. */
export function autoSendCode(code: string | null | undefined): boolean {
  return !!code && (VISIT_AUTO_CODES.has(code) || CUSTOMER_FLOW_CODES.has(code));
}

/** Variables that mark a WhatsApp as authorized by an admin (the admin's own click in the ERP is the authorization). */
export function adminApproval(by: string, now = new Date()): { waApprovedAt: string; waApprovedBy: string } {
  return { waApprovedAt: now.toISOString(), waApprovedBy: by };
}

export function needsFirstContactApproval(input: { real: boolean; channel: string; lastInboundAt: Date | undefined; approvedAt: unknown; now: Date }): boolean {
  if (!input.real || input.channel !== "whatsapp") return false;
  if (typeof input.approvedAt === "string" && input.approvedAt.length > 0) return false;
  return !(input.lastInboundAt && input.lastInboundAt.getTime() >= input.now.getTime() - WINDOW_24H_MS);
}
