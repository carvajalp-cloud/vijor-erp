"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { ApiError, api, apiResult } from "@/lib/api";
import { type ControlsView, NETOPS_CONTROL_LABEL, flagOnRefusal, lockSources } from "@/lib/flags";
import { CONTRACT_EXIT, DELIVERY_STATUS, dateTime, dayLabel, dueDateOf, extraQuoteLabel, periodLabel } from "@/lib/format";
import { isUuid, qs } from "@/lib/params";
import type { Preset } from "@/lib/quote-items";
import type {
  ClientesStatus,
  EquipmentView,
  NetopsDevResult,
  PreventiveRunResult,
  ScheduleVisitResult,
  SweepResult,
  FacturacionStatus,
  M365ChangeResult,
  NotificacionesStatus,
  ReportesStatus,
  TerminationPreview,
  TicketDetail,
  CarrierCreditView,
  ClaimView,
  LinkTerminationInput,
} from "@/lib/types";
import { M365_ERROR } from "@/lib/types";

export type ActionResult = { ok: true; message?: string } | { ok: false; message: string };

/** Machine codes of CONTRACT §4.0: their `message` is a Spanish detail written for the user. */
const DOMAIN_CODES: ReadonlySet<string> = new Set([
  "already_done", "checkin_required", "dependency_pending", "visit_closed", "ticket_closed", "invalid_transition", "idempotency_key_reused",
  "no_customer_channel", "sin_cupo", "slot_not_free", "fuera_de_cobertura", "sin_contrato_activo", "sin_cuenta", "account_not_synced",
  "duplicate_serial", "email_taken", "holiday_exists", "site_not_in_account",
  "technician_unknown", "account_unknown", "not_your_visit", "not_technician", "forbidden_field", "dev_only", "payload_too_large",
  "unsupported_media_type", "storage_unavailable", "session_expired",
  // A1 (§5.9)
  "security_exists", "security_unknown", "security_open", "security_closed", "use_security_endpoint", "known_at_invalid", "incident_unknown",
  // Phase 4: facturacion (§7.1) and the clientes cancellation (§7.2.2)
  "sin_medio_pago", "factura_sin_saldo", "cobro_en_curso", "monto_invalido", "no_rechazada", "sin_suspension", "pasarela_no_disponible",
  "consentimiento_requerido", "enlace_vencido", "modo_real", "sin_terminos", "retencion_invalida", "sin_aviso", "facturacion_desactivada",
  "fecha_no_aplica", "fecha_requerida", "fecha_invalida", "fecha_pasada", "fecha_posterior_vencimiento", "solo_admin", "motivo_requerido",
  // Phase 8: proposals (ventas) and renewals (clientes)
  "lineas_requeridas", "linea_invalida", "renovacion_cerrada", "fecha_no_posterior",
  // Phase 6: contabilidad (§5.1) and mercadeo (§5.2)
  "codigo_existe", "cuenta_usada", "cuenta_asignada", "cuenta_inactiva", "ya_revertido", "es_reverso", "sin_periodo_abierto", "no_pendiente",
  "periodo_en_curso", "documentos_pendientes", "datos_en_camino", "ya_cerrado", "ya_abierto", "solo_desarrollo", "periodo_invalido",
  "rango_invalido", "rol_sin_cuenta", "datos_invalidos", "no_encontrado", "campana_no_editable", "marcador_desconocido", "sin_mensaje",
  "no_aprobada", "mercadeo_desactivado", "ya_terminada", "evidencia_requerida", "plantilla_requerida", "no_activa", "canal_no_incluido",
  "asunto_requerido", "mensaje_largo", "direccion_invalida",
  // A2: early termination, carrier credits (facturacion) and customer claims (mesa)
  "falta_penalidad", "sede_sin_enlace", "contrato_no_internet", "credito_duplicado",
  "claim_unknown", "claim_not_open", "claim_channel", "claim_answer_required", "received_at_invalid",
  // "Nuevo cliente" (clientes POST /accounts)
  "cliente_ruc_existe",
]);

/**
 * ventas answers Phase-2 style (`path` + Spanish `message`, no code) for these A1 paths (§3.9): the message is written
 * for the user, so it is shown without the path.
 */
const SPANISH_PATHS: ReadonlySet<string> = new Set(["channel", "contract", "signerIdNumber", "dueAt", "doneAt", "next"]);

function fail(err: unknown): ActionResult {
  if (err instanceof ApiError) {
    const first = err.errors[0];
    // Phase 6: contabilidad's `datos_invalidos` keeps the raw (possibly English) Zod text in `errors[0].message`; the
    // Spanish text for the user is the problem `detail` (ApiError.message)
    if (first?.code === "datos_invalidos") return { ok: false, message: err.message };
    // a domain code carries the service's Spanish detail; Zod issues are English, so they keep their field path
    // Phase 5: every Microsoft 365 code of clientes (`m365_*`, §5.1) carries a Spanish message too
    if (first?.code && (DOMAIN_CODES.has(first.code) || first.code.startsWith("m365_"))) return { ok: false, message: first.message };
    if (first && !first.code && SPANISH_PATHS.has(first.path)) return { ok: false, message: first.message };
    if (err.status === 409 && !first && /^contract is /.test(err.message)) return { ok: false, message: "Este contrato ya no está esperando la firma." };
    if (first) return { ok: false, message: first.path ? `${first.path}: ${first.message}` : first.message };
    if (err.status === 401) return { ok: false, message: "Tu sesión venció. Sal y vuelve a entrar." };
    if (err.status === 403) return { ok: false, message: "Tu usuario no tiene permiso para esta acción." };
    return { ok: false, message: err.message };
  }
  if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError" || (err instanceof TypeError && err.message === "fetch failed"))) {
    return { ok: false, message: "El servicio no está disponible en este momento. Intenta de nuevo en unos minutos." };
  }
  return { ok: false, message: err instanceof Error ? err.message : "error" };
}
const str = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v.trim() : "";
};
const opt = (s: string) => (s ? s : undefined);
const checked = (fd: FormData, k: string) => fd.get(k) === "on";
/** `datetime-local` values are Panamá wall-clock time (UTC-5 all year); the ERP server runs in UTC. */
function panamaInputToIso(v: string): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(v)) return undefined;
  const at = new Date(`${v.length === 16 ? `${v}:00` : v}-05:00`);
  return Number.isNaN(at.getTime()) ? undefined : at.toISOString();
}

// ── clientes: «Nuevo cliente» (an existing customer registered by hand) ─────
export async function createCustomerAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const company = str(fd, "company");
  const ruc = str(fd, "ruc");
  const dv = str(fd, "dv");
  const billingEmail = str(fd, "billingEmail");
  const whatsapp = str(fd, "whatsapp");
  const contactName = str(fd, "contactName");
  const contactEmail = str(fd, "contactEmail");
  const portalAccess = fd.get("portalAccess") === "on";
  if (company.length < 2) return { ok: false, message: "Escribe el nombre de la empresa." };
  if (ruc.length < 3) return { ok: false, message: "Escribe el RUC (o la cédula si es persona natural)." };
  if (!dv) return { ok: false, message: "Escribe el DV del RUC." };
  if (!EMAIL_RE.test(billingEmail)) return { ok: false, message: "El correo de facturación no es válido." };
  if (whatsapp.replace(/\D+/g, "").length < 7) return { ok: false, message: "Escribe el WhatsApp de la empresa." };
  if (contactName.length < 2) return { ok: false, message: "Escribe el nombre del contacto principal." };
  if (contactEmail && !EMAIL_RE.test(contactEmail)) return { ok: false, message: "El correo del contacto no es válido." };
  if (portalAccess && !contactEmail) return { ok: false, message: "Para darle acceso al portal, el contacto necesita correo." };
  const leadId = str(fd, "leadId");
  try {
    const r = await api<{ id: string }>("clientes", "/accounts", {
      method: "POST",
      body: {
        company,
        ruc,
        dv,
        legalRepresentative: opt(str(fd, "legalRepresentative")),
        billingEmail,
        whatsapp,
        contact: { name: contactName, role: opt(str(fd, "contactRole")), phone: opt(str(fd, "contactPhone")), email: opt(contactEmail) },
        portalAccess,
        welcome: fd.get("welcome") === "on",
        ...(isUuid(leadId) ? { leadId } : {}),
      },
    });
    revalidatePath("/clientes");
    redirect(`/clientes/${r.id}`);
  } catch (err) {
    if (isRedirect(err)) throw err;
    return fail(err);
  }
}

/** Company and fiscal data of a customer (completes one created from «Nuevo lead»); answers on the customer page. */
export async function updateFiscalAction(fd: FormData): Promise<void> {
  const id = str(fd, "id");
  if (!isUuid(id)) return;
  const company = str(fd, "company");
  const ruc = str(fd, "ruc");
  const dv = str(fd, "dv");
  const billingEmail = str(fd, "billingEmail");
  const whatsapp = str(fd, "whatsapp");
  let msg = "";
  if (company.length < 2) msg = "Escribe el nombre de la empresa.";
  else if (ruc.length < 3 || /^PEND-/i.test(ruc)) msg = "Escribe el RUC (o la cédula si es persona natural).";
  else if (!dv) msg = "Escribe el DV del RUC.";
  else if (!EMAIL_RE.test(billingEmail)) msg = "El correo de facturación no es válido.";
  else if (whatsapp.replace(/\D+/g, "").length < 7) msg = "Escribe el WhatsApp de la empresa.";
  if (!msg) {
    try {
      await api("clientes", `/accounts/${id}/fiscal`, { method: "POST", body: { company, ruc, dv, legalRepresentative: opt(str(fd, "legalRepresentative")), billingEmail, whatsapp } });
      revalidatePath("/clientes");
      msg = "ok";
    } catch (err) {
      msg = fail(err).message ?? "No se pudo guardar.";
    }
  }
  revalidatePath(`/clientes/${id}`);
  redirect(`/clientes/${id}?fiscal=${encodeURIComponent(msg)}`);
}

// ── leads ───────────────────────────────────────────────────────────────────
/** Saves a «Nuevo lead»; the company typed there becomes a customer when none has that name (its RUC is completed later). */
async function saveLead(fd: FormData): Promise<{ leadId: string; newAccount: string | null }> {
  const users = Number(str(fd, "users"));
  // Phase 8: the prospect card (only the fields typed reach ventas; any of them marks a cold prospect)
  const card = cardFields(fd, false);
  const r = await api<{ id: string }>("ventas", "/leads/manual", {
    method: "POST",
    body: { name: str(fd, "name"), company: opt(str(fd, "company")), phone: opt(str(fd, "phone")), email: opt(str(fd, "email")), need: str(fd, "need") || "otros", source: str(fd, "source") || "manual", message: opt(str(fd, "message")), users: users > 0 ? users : undefined, ...card },
  });
  const company = str(fd, "company");
  let newAccount: string | null = null;
  // a prospect the team found (prospect card typed) is not a customer yet: no automatic account for it
  if (company.length >= 2 && str(fd, "pickedKind") !== "cliente" && Object.keys(card).length === 0) {
    try {
      const acc = await api<{ id: string; created: boolean }>("clientes", "/accounts/quick", {
        method: "POST",
        body: { company, contact: { name: str(fd, "name"), phone: opt(str(fd, "phone")), email: opt(str(fd, "email")) } },
      });
      if (acc.created) newAccount = acc.id;
      revalidatePath("/clientes");
    } catch (err) {
      console.error("[erp] cliente desde el lead:", err instanceof Error ? err.message : err);
    }
  }
  revalidatePath("/leads");
  return { leadId: r.id, newAccount };
}

export async function createLeadAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  try {
    const { leadId, newAccount } = await saveLead(fd);
    redirect(newAccount ? `/leads/${leadId}?cliente=${newAccount}` : `/leads/${leadId}`);
  } catch (err) {
    if (isRedirect(err)) throw err;
    return fail(err);
  }
}

/** «Nuevo lead» with the quote built on the same page: the lead (and customer) are saved when the quote is created. */
export async function leadForQuoteAction(fd: FormData): Promise<{ ok: true; leadId: string } | { ok: false; message: string }> {
  if (str(fd, "name").length < 2) return { ok: false, message: "Escribe arriba el nombre del contacto." };
  try {
    const { leadId } = await saveLead(fd);
    return { ok: true, leadId };
  } catch (err) {
    return { ok: false, message: fail(err).message ?? "No se pudo guardar el lead." };
  }
}

export async function updateLeadAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  try {
    const body: Record<string, unknown> = {};
    const stage = str(fd, "stage");
    if (stage) body["stage"] = stage;
    if (fd.has("ownerId")) body["ownerId"] = str(fd, "ownerId") || null;
    const lost = str(fd, "lostReason");
    if (lost) body["lostReason"] = lost;
    // Phase 8
    if (str(fd, "assignToMe") === "1") {
      body["assignToMe"] = true;
      delete body["ownerId"];
    }
    if (fd.has("funnelStep")) body["funnelStep"] = str(fd, "funnelStep") || null;
    const code = str(fd, "lostReasonCode");
    if (code && stage === "perdido") body["lostReasonCode"] = code;
    if (str(fd, "card") === "1") Object.assign(body, cardFields(fd, true));
    await api("ventas", `/leads/${id}`, { method: "PATCH", body });
    revalidatePath(`/leads/${id}`);
    revalidatePath("/leads");
    return { ok: true, message: "Lead actualizado" };
  } catch (err) {
    return fail(err);
  }
}

export async function addNoteAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  try {
    await api("ventas", `/leads/${id}/notes`, { method: "POST", body: { text: str(fd, "text") } });
    revalidatePath(`/leads/${id}`);
    return { ok: true, message: "Nota guardada" };
  } catch (err) {
    return fail(err);
  }
}

// ── quotes ──────────────────────────────────────────────────────────────────
export interface QuoteDraft {
  supportPlanCode?: string | undefined;
  users?: number | undefined;
  internetSites?: string[] | undefined;
  /** A2: resold link (concession ASEP No. 500) of a Conecta site; price entered by sales, pre-ITBMS, monthly. ventas validates and prices it. */
  internetLinks?: { site: string; monthlyPrice: string; speedMbps: number; carrier: string }[] | undefined;
  /** A3: other products and services; the unit price is typed by sales (pre-ITBMS). ventas validates and prices them. */
  items?: { kind: string; description: string; qty: number; unitPrice: string; billing: "unico" | "mensual" }[] | undefined;
  includeInstallation: boolean;
  withoutItbms?: boolean | undefined;
  validDays?: number | undefined;
}

export async function previewQuoteAction(draft: QuoteDraft): Promise<{ ok: true; totals: QuoteTotals } | { ok: false; message: string }> {
  try {
    const totals = await api<QuoteTotals>("ventas", "/quotes/preview", { method: "POST", body: draft });
    return { ok: true, totals };
  } catch (err) {
    return fail(err) as { ok: false; message: string };
  }
}

export interface QuoteTotals {
  lines: { code: string; description: string; qty: number; unitPrice: string; lineTotal: string; recurring: boolean }[];
  subtotal: string;
  discount: string;
  itbms: string;
  total: string;
  monthlyRecurring: string;
  monthlyTotal: string;
  oneTime: string;
  promoApplied?: string;
  /** A3: one-time and monthly apart, each with ITBMS (ventas `quoteSplit`) */
  split?: { oneTime: QuoteSplitPart; monthly: QuoteSplitPart } | undefined;
}

export interface QuoteSplitPart {
  subtotal: string;
  itbms: string;
  total: string;
}

export async function createAndSendQuoteAction(leadId: string, draft: QuoteDraft, send: boolean): Promise<ActionResult & { quoteId?: string }> {
  try {
    const q = await api<{ id: string }>("ventas", `/leads/${leadId}/quotes`, { method: "POST", body: draft });
    if (send) await api("ventas", `/quotes/${q.id}/send`, { method: "POST" });
    revalidatePath(`/leads/${leadId}`);
    revalidatePath("/cotizaciones");
    return { ok: true, message: send ? "Cotización enviada" : "Cotización creada", quoteId: q.id };
  } catch (err) {
    return fail(err);
  }
}

/** Pablo 17-12: «Modificar» a draft or sent quote in place (same number and link); optionally send it again. */
export async function updateQuoteAction(quoteId: string, draft: QuoteDraft, send: boolean): Promise<ActionResult & { quoteId?: string }> {
  try {
    await api("ventas", `/quotes/${quoteId}`, { method: "PUT", body: draft });
    if (send) await api("ventas", `/quotes/${quoteId}/send`, { method: "POST" });
    revalidatePath(`/cotizaciones/${quoteId}`);
    revalidatePath("/cotizaciones");
    return { ok: true, message: send ? "Cambios guardados y enviados" : "Cambios guardados", quoteId };
  } catch (err) {
    return fail(err);
  }
}

// ── «Cotizar» (quick quote) and «Mis productos» ─────────────────────────────
interface LeadLite { id: string; stage: string; contactName: string; company: string | null; phone: string | null; email: string | null; need: string; details?: Record<string, unknown> | null }
interface AccountLite { id: string; company: string; legalRepresentative: string | null; billingEmail: string; whatsapp: string; contacts?: { name: string; phone: string | null; email: string | null }[] }

async function newManualLead(body: { name: string; company?: string | undefined; phone?: string | undefined; email?: string | undefined; need?: string | undefined; message?: string | undefined; users?: number | undefined }): Promise<string> {
  const r = await api<{ id: string }>("ventas", "/leads/manual", { method: "POST", body: { need: "otros", source: "manual", ...body } });
  return r.id;
}

/**
 * The lead a quick quote hangs on (ventas quotes always belong to a lead): an open lead as is; a closed lead or an
 * existing customer get a new lead with the same data (their contract still lands on the customer: clientes finds it by RUC).
 */
export async function quoteLeadAction(input: { kind: "lead" | "cliente"; id: string } | { kind: "nuevo"; name: string; company?: string; phone?: string; email?: string }): Promise<{ ok: true; leadId: string } | { ok: false; message: string }> {
  try {
    if (input.kind === "nuevo") {
      if (input.name.trim().length < 2) return { ok: false, message: "Escribe el nombre del cliente." };
      const leadId = await newManualLead({ name: input.name.trim(), company: opt(input.company?.trim() ?? ""), phone: opt(input.phone?.trim() ?? ""), email: opt(input.email?.trim() ?? "") });
      revalidatePath("/leads");
      return { ok: true, leadId };
    }
    if (!isUuid(input.id)) return { ok: false, message: "Referencia inválida: recarga la página e intenta de nuevo." };
    if (input.kind === "lead") {
      const l = await api<LeadLite>("ventas", `/leads/${input.id}`);
      if (!["ganado", "perdido", "spam"].includes(l.stage)) return { ok: true, leadId: l.id };
      const users = Number(l.details?.["users"]);
      const leadId = await newManualLead({ name: l.contactName, company: l.company ?? undefined, phone: l.phone ?? undefined, email: l.email ?? undefined, need: l.need, users: users > 0 ? users : undefined, message: "Nueva cotización (lead anterior cerrado)." });
      return { ok: true, leadId };
    }
    const a = await api<AccountLite>("clientes", `/accounts/${input.id}`);
    const c = a.contacts?.[0];
    const leadId = await newManualLead({ name: c?.name || a.legalRepresentative || a.company, company: a.company, phone: c?.phone || a.whatsapp, email: c?.email || a.billingEmail, message: "Cotización para cliente existente." });
    revalidatePath("/leads");
    return { ok: true, leadId };
  } catch (err) {
    const f = fail(err);
    return { ok: false, message: f.ok ? "No se pudo preparar la cotización." : f.message };
  }
}

/** «Cotizar» on a customer's page: a lead with its data, then the quick quote. */
export async function quoteForAccountAction(fd: FormData): Promise<void> {
  const r = await quoteLeadAction({ kind: "cliente", id: str(fd, "accountId") });
  if (!r.ok) redirect(`/cotizaciones/nueva?error=${encodeURIComponent(r.message)}`);
  redirect(`/cotizaciones/nueva?lead=${r.leadId}`);
}

export type PresetResult = { ok: true; preset: Preset } | { ok: false; message: string };
export async function savePresetAction(input: { kind: string; description: string; unitPrice: string; billing: string }): Promise<PresetResult> {
  if (!input.description || input.description.length > 200) return { ok: false, message: "La descripción debe tener entre 1 y 200 caracteres." };
  try {
    const preset = await api<Preset>("ventas", "/item-presets", { method: "POST", body: input });
    return { ok: true, preset };
  } catch (err) {
    const f = fail(err);
    return { ok: false, message: f.ok ? "No se pudo guardar." : f.message };
  }
}

export async function deletePresetAction(id: string): Promise<ActionResult> {
  if (!isUuid(id)) return BAD_ID;
  try {
    await api("ventas", `/item-presets/${id}`, { method: "DELETE" });
    return { ok: true };
  } catch (err) {
    return fail(err);
  }
}

export async function markPresetsUsedAction(ids: string[]): Promise<void> {
  const valid = ids.filter(isUuid).slice(0, 50);
  if (valid.length === 0) return;
  try {
    await api("ventas", "/item-presets/used", { method: "POST", body: { ids: valid } });
  } catch {
    // only the order of «Mis productos» depends on it
  }
}

export async function sendQuoteAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  try {
    await api("ventas", `/quotes/${id}/send`, { method: "POST" });
    revalidatePath(`/cotizaciones/${id}`);
    revalidatePath("/cotizaciones");
    return { ok: true, message: "Cotización enviada" };
  } catch (err) {
    return fail(err);
  }
}

export async function voidQuoteAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  if (!isUuid(id)) return BAD_ID;
  try {
    await api("ventas", `/quotes/${id}/void`, { method: "POST" });
    revalidatePath(`/cotizaciones/${id}`);
    revalidatePath("/cotizaciones");
    return { ok: true, message: "Cotización anulada" };
  } catch (err) {
    return fail(err);
  }
}

// ── contracts / customers ───────────────────────────────────────────────────
/** A1 (D19): an admin allows the e-mail code for one contract whose signer has no usable WhatsApp (audited by ventas). */
export async function allowEmailOtpAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  const reason = str(fd, "reason");
  if (!isUuid(id)) return BAD_ID;
  if (reason.length < 5 || reason.length > 300) return { ok: false, message: "Escribe el motivo (entre 5 y 300 caracteres)." };
  try {
    await api("ventas", `/contracts/${id}/allow-email-otp`, { method: "POST", body: { reason } });
    revalidatePath(`/contratos/${id}`);
    return { ok: true, message: "Listo: este contrato ya puede firmarse con un código por correo." };
  } catch (err) {
    return fail(err);
  }
}

export async function resendContractAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  try {
    await api("ventas", `/contracts/${id}/resend`, { method: "POST" });
    return { ok: true, message: "Enlace de firma reenviado" };
  } catch (err) {
    return fail(err);
  }
}

const EXITS: readonly string[] = ["no_renovacion", "anticipada", "salida_sla", "incumplimiento_proveedor"];
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The body of clientes `POST /contracts/:id/cancel` (Phase 4 §7.2.2) from the cancellation form. */
function cancelBody(fd: FormData): { reason?: string | undefined; exit?: string | undefined; effectiveDate?: string | undefined } {
  const exit = str(fd, "exit");
  const effectiveDate = str(fd, "effectiveDate");
  return {
    reason: opt(str(fd, "reason")),
    exit: EXITS.includes(exit) ? exit : undefined,
    // "No renovar" never carries a date (clientes answers fecha_no_aplica otherwise)
    effectiveDate: exit && exit !== "no_renovacion" && effectiveDate ? effectiveDate : undefined,
  };
}

/** The last day of service a person reads: `effectiveAt` is 00:00 Panamá of the day after it. */
function lastServiceDay(effectiveAt: string): string {
  return dayLabel(dueDateOf(effectiveAt));
}

export async function cancelContractAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  const accountId = str(fd, "accountId");
  if (!isUuid(id)) return BAD_ID;
  const body = cancelBody(fd);
  if (body.exit && body.exit !== "no_renovacion" && (!body.effectiveDate || !ISO_DAY.test(body.effectiveDate))) return { ok: false, message: "Indica la fecha de término." };
  try {
    const r = await api<{ withinGuarantee: boolean; effectiveAt: string; exit: string; inputIgnored?: boolean | undefined }>("clientes", `/contracts/${id}/cancel`, { method: "POST", body });
    if (isUuid(accountId)) revalidatePath(`/clientes/${accountId}`);
    revalidatePath("/contratos");
    if (r.withinGuarantee) {
      return {
        ok: true,
        message: `Cancelado dentro de la garantía del primer mes: se emite la nota de crédito y se devuelve lo pagado.${r.inputIgnored ? " El tipo de salida y la fecha no aplican dentro de la garantía." : ""}`,
      };
    }
    if (r.exit === "no_renovacion") return { ok: true, message: `Cancelación registrada: el contrato termina al vencimiento (${lastServiceDay(r.effectiveAt)}).` };
    return { ok: true, message: `Cancelación registrada (${(CONTRACT_EXIT[r.exit] ?? r.exit).toLowerCase()}): el último día de servicio es el ${lastServiceDay(r.effectiveAt)}.` };
  } catch (err) {
    return fail(err);
  }
}

/** The termination preview of the cancellation form ("Calcular", §10.1): read-only, from facturacion. */
export async function terminationPreviewAction(
  contractId: string,
  exit: string,
  effectiveDate: string,
): Promise<{ ok: true; preview: TerminationPreview } | { ok: false; message: string }> {
  if (!isUuid(contractId)) return { ok: false, message: "Referencia inválida: recarga la página e intenta de nuevo." };
  if (!EXITS.includes(exit)) return { ok: false, message: "Elige el tipo de salida." };
  if (exit !== "no_renovacion" && !ISO_DAY.test(effectiveDate)) return { ok: false, message: "Indica la fecha de término." };
  try {
    // "No renovar" sends no date: facturacion uses the current term end (subscriptions.end_at)
    const preview = await api<TerminationPreview>("facturacion", `/contracts/${contractId}/termination-preview${qs({ exit, effectiveDate: exit === "no_renovacion" ? undefined : effectiveDate })}`);
    return { ok: true, preview };
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return { ok: false, message: "Facturación todavía no tiene este contrato: no se puede calcular el cargo." };
    return fail(err) as { ok: false; message: string };
  }
}

// ── A2: early-termination recalculation (facturacion) ─────────────────────────
export interface TerminationDraft {
  exit: string;
  effectiveDate: string;
  reason: string;
  sites: LinkTerminationInput[];
}

const MONEY_IN = /^\d{1,9}(\.\d{1,2})?$/;

/** Only the rows the person actually filled, with amounts as facturacion expects them ("," → "."). */
function cleanSites(sites: readonly LinkTerminationInput[]): LinkTerminationInput[] {
  return sites.map((s) => {
    const penalty = (s.carrierPenalty ?? "").trim().replace(",", ".");
    const cost = (s.installationCost ?? "").trim().replace(",", ".");
    const ref = s.penaltyRef?.trim();
    const note = s.carrierFailuresNote?.trim();
    return {
      site: s.site,
      carrierPenalty: penalty === "" ? null : penalty,
      ...(ref ? { penaltyRef: ref } : {}),
      installationCost: cost === "" ? null : cost,
      ...(s.carrierFailures ? { carrierFailures: true } : {}),
      ...(s.carrierFailures && note ? { carrierFailuresNote: note } : {}),
    };
  });
}

function badSites(sites: readonly LinkTerminationInput[]): string | null {
  for (const s of sites) {
    if (s.carrierPenalty !== null && !MONEY_IN.test(s.carrierPenalty)) return `Revisa la penalidad del operador de ${s.site}: solo números, hasta 2 decimales.`;
    if (s.installationCost != null && !MONEY_IN.test(s.installationCost)) return `Revisa la instalación del enlace de ${s.site}: solo números, hasta 2 decimales.`;
    if (s.carrierFailures && (s.carrierFailuresNote ?? "").length < 3) return `Indica el motivo de las fallas del operador en ${s.site} (tickets o fechas).`;
  }
  return null;
}

/** «Calcular terminación anticipada»: the breakdown with what was entered (writes nothing). */
export async function terminationCalcAction(contractId: string, d: TerminationDraft): Promise<{ ok: true; preview: TerminationPreview } | { ok: false; message: string }> {
  if (!isUuid(contractId)) return { ok: false, message: "Referencia inválida: recarga la página e intenta de nuevo." };
  if (!EXITS.includes(d.exit)) return { ok: false, message: "Elige el motivo de la salida." };
  if (d.exit !== "no_renovacion" && !ISO_DAY.test(d.effectiveDate)) return { ok: false, message: "Indica la fecha de término." };
  const sites = cleanSites(d.sites);
  const bad = badSites(sites);
  if (bad) return { ok: false, message: bad };
  try {
    const preview = await api<TerminationPreview>("facturacion", `/contracts/${contractId}/termination-calc`, {
      method: "POST",
      body: { exit: d.exit, ...(d.exit === "no_renovacion" ? {} : { effectiveDate: d.effectiveDate }), sites },
    });
    return { ok: true, preview };
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return { ok: false, message: "Facturación todavía no tiene este contrato: no se puede calcular el cargo." };
    return fail(err) as { ok: false; message: string };
  }
}

/**
 * «Confirmar»: keeps the carrier penalties in facturacion (resold links only), then records the cancellation in
 * clientes — the same call as «Registrar cancelación»; facturacion bills the charge when the service ends.
 */
export async function confirmTerminationAction(contractId: string, accountId: string, d: TerminationDraft & { hasResoldSites: boolean }): Promise<ActionResult> {
  if (!isUuid(contractId)) return BAD_ID;
  if (!EXITS.includes(d.exit)) return { ok: false, message: "Elige el motivo de la salida." };
  if (d.exit !== "no_renovacion" && !ISO_DAY.test(d.effectiveDate)) return { ok: false, message: "Indica la fecha de término." };
  if (d.exit === "incumplimiento_proveedor" && d.reason.trim() === "") return { ok: false, message: "Escribe el motivo: es obligatorio para un incumplimiento de Vijor." };
  const sites = cleanSites(d.sites);
  const bad = badSites(sites);
  if (bad) return { ok: false, message: bad };
  try {
    if (d.hasResoldSites) {
      await api("facturacion", `/contracts/${contractId}/termination-inputs`, {
        method: "PUT",
        body: { exit: d.exit, ...(d.exit === "no_renovacion" ? {} : { effectiveDate: d.effectiveDate }), sites },
      });
    }
    const r = await api<{ withinGuarantee: boolean; effectiveAt: string; exit: string }>("clientes", `/contracts/${contractId}/cancel`, {
      method: "POST",
      body: {
        exit: d.exit,
        ...(d.exit === "no_renovacion" ? {} : { effectiveDate: d.effectiveDate }),
        ...(d.reason.trim() ? { reason: d.reason.trim() } : {}),
        // A2: clientes refuses to cancel a Conecta with a resold link unless it went through this calculation
        terminationReviewed: true,
      },
    });
    if (isUuid(accountId)) revalidatePath(`/clientes/${accountId}`);
    revalidatePath("/contratos");
    if (r.withinGuarantee) return { ok: true, message: "Cancelado dentro de la garantía del primer mes: sin cargo para el cliente; si el operador cobra penalidad, la asume Vijor." };
    return { ok: true, message: `Terminación registrada (${(CONTRACT_EXIT[r.exit] ?? r.exit).toLowerCase()}): el último día de servicio es el ${lastServiceDay(r.effectiveAt)}. Facturación cobra el cargo al terminar el servicio.` };
  } catch (err) {
    return fail(err);
  }
}

// ── A2: carrier credits (facturacion) ──────────────────────────────────────────
export async function addCarrierCreditAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const accountId = str(fd, "accountId");
  if (!isUuid(accountId)) return BAD_ID;
  const amount = str(fd, "amount").replace(",", ".");
  if (!MONEY_IN.test(amount) || Number(amount) <= 0) return { ok: false, message: "Escribe el monto del crédito: mayor que cero, hasta 2 decimales." };
  const recognizedOn = str(fd, "recognizedOn");
  if (!ISO_DAY.test(recognizedOn)) return { ok: false, message: "Indica la fecha en que el operador reconoció el crédito." };
  try {
    const r = await api<CarrierCreditView>("facturacion", `/accounts/${accountId}/carrier-credits`, {
      method: "POST",
      body: { site: str(fd, "site"), amount, reference: str(fd, "reference"), recognizedOn },
    });
    revalidatePath(`/clientes/${accountId}`);
    return { ok: true, message: r.capped ? `Crédito registrado: se aplica ${r.amount} (el máximo es la mensualidad del enlace de la sede) en la próxima factura.` : `Crédito registrado: se aplica ${r.amount} en la próxima factura.` };
  } catch (err) {
    return fail(err);
  }
}

// ── A2: customer claims (mesa) ─────────────────────────────────────────────────
const CLAIM_CATEGORIES: readonly string[] = ["enlace", "facturacion", "calidad", "atencion", "otro"];

function revalidateClaim(ticketId: string): void {
  revalidateTicket(ticketId);
  revalidatePath("/reclamos");
}

export async function registerClaimAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  if (!isUuid(id)) return BAD_ID;
  const receivedRaw = str(fd, "receivedAt");
  const receivedAt = receivedRaw ? panamaInputToIso(receivedRaw) : undefined;
  if (receivedRaw && !receivedAt) return { ok: false, message: "Revisa «Cuándo lo recibimos»: indica día y hora." };
  try {
    const c = await api<ClaimView>("mesa", `/tickets/${id}/claim`, {
      method: "POST",
      body: { category: pick(str(fd, "category"), CLAIM_CATEGORIES, "otro"), ...(receivedAt ? { receivedAt } : {}) },
    });
    revalidateClaim(id);
    return { ok: true, message: `Reclamo ${c.number} registrado: la respuesta escrita vence el ${dayLabel(dueDateOf(c.dueAt))}.` };
  } catch (err) {
    return fail(err);
  }
}

export async function respondClaimAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  if (!isUuid(id)) return BAD_ID;
  const text = opt(str(fd, "text"));
  const url = opt(str(fd, "url"));
  if (!text && !url) return { ok: false, message: "Escribe la respuesta enviada al cliente o pega el enlace del documento." };
  try {
    const c = await api<ClaimView>("mesa", `/tickets/${id}/claim/response`, { method: "POST", body: { ...(text ? { text } : {}), ...(url ? { url } : {}) } });
    revalidateClaim(id);
    return { ok: true, message: c.answeredOnTime === false ? "Respuesta registrada (fuera del plazo de 10 días hábiles)." : "Respuesta registrada dentro del plazo: el reloj se detuvo." };
  } catch (err) {
    return fail(err);
  }
}

export async function escalateClaimAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  if (!isUuid(id)) return BAD_ID;
  try {
    await api("mesa", `/tickets/${id}/claim/asep`, { method: "POST", body: { note: str(fd, "note") } });
    revalidateClaim(id);
    return { ok: true, message: "Registrado: el cliente acudió a la ASEP." };
  } catch (err) {
    return fail(err);
  }
}

export async function closeClaimAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  if (!isUuid(id)) return BAD_ID;
  try {
    await api("mesa", `/tickets/${id}/claim/close`, { method: "POST" });
    revalidateClaim(id);
    return { ok: true, message: "Reclamo cerrado." };
  } catch (err) {
    return fail(err);
  }
}

// ── billing (facturacion, Phase 4 §7.1) ─────────────────────────────────────
const MONEY_RE = /^\d+(\.\d{1,2})?$/;
function revalidateInvoice(id: string, accountId: string): void {
  revalidatePath(`/facturacion/${id}`);
  revalidatePath("/facturacion");
  if (isUuid(accountId)) revalidatePath(`/clientes/${accountId}`);
}

export async function chargeInvoiceAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  if (!isUuid(id)) return BAD_ID;
  try {
    await api("facturacion", `/invoices/${id}/charge`, { method: "POST" });
    revalidateInvoice(id, str(fd, "accountId"));
    return { ok: true, message: "Cobro en cola: se intenta con el medio de pago registrado en unos segundos." };
  } catch (err) {
    return fail(err);
  }
}

export async function manualPaymentAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  if (!isUuid(id)) return BAD_ID;
  const amount = str(fd, "amount");
  const paidDay = str(fd, "paidAt");
  const reference = str(fd, "reference");
  const channel = str(fd, "channel");
  const withholdingAmount = str(fd, "withholdingAmount");
  const withholdingCertificate = str(fd, "withholdingCertificate");
  if (!MONEY_RE.test(amount)) return { ok: false, message: "Escribe el monto con punto decimal, por ejemplo 401.25." };
  if (!ISO_DAY.test(paidDay)) return { ok: false, message: "Indica la fecha del pago." };
  if (reference.length < 1 || reference.length > 80) return { ok: false, message: "Escribe la referencia del pago (hasta 80 caracteres)." };
  if (!["transferencia", "efectivo", "otro"].includes(channel)) return { ok: false, message: "Elige el canal del pago." };
  if (withholdingAmount && !MONEY_RE.test(withholdingAmount)) return { ok: false, message: "Escribe la retención con punto decimal, por ejemplo 12.50." };
  if (withholdingAmount && Number(withholdingAmount) > 0 && (withholdingCertificate.length < 1 || withholdingCertificate.length > 80)) {
    return { ok: false, message: "Con retención de ITBMS, escribe el número de certificado." };
  }
  const withheld = withholdingAmount && Number(withholdingAmount) > 0;
  try {
    await api("facturacion", `/invoices/${id}/manual-payments`, {
      method: "POST",
      body: {
        amount,
        // a calendar day typed in Panamá: noon Panamá keeps it on that day whatever the server's time zone
        paidAt: new Date(`${paidDay}T12:00:00-05:00`).toISOString(),
        reference,
        channel,
        ...(withheld ? { withholdingAmount, withholdingCertificate } : {}),
      },
    });
    revalidateInvoice(id, str(fd, "accountId"));
    return { ok: true, message: withheld ? "Pago y retención registrados." : "Pago registrado." };
  } catch (err) {
    return fail(err);
  }
}

export async function noticeEvidenceAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  const channel = str(fd, "channel");
  const note = str(fd, "note");
  if (!isUuid(id)) return BAD_ID;
  if (channel !== "whatsapp" && channel !== "email") return { ok: false, message: "Elige el canal del aviso." };
  if (note.length < 5 || note.length > 300) return { ok: false, message: "Escribe la nota (entre 5 y 300 caracteres)." };
  try {
    await api("facturacion", `/invoices/${id}/dunning/notice-evidence`, { method: "POST", body: { channel, note } });
    revalidateInvoice(id, str(fd, "accountId"));
    return { ok: true, message: "Constancia de aviso registrada." };
  } catch (err) {
    return fail(err);
  }
}

export async function pacRetryAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  if (!isUuid(id)) return BAD_ID;
  try {
    await api("facturacion", `/invoices/${id}/pac/retry`, { method: "POST" });
    revalidateInvoice(id, str(fd, "accountId"));
    return { ok: true, message: "Factura reenviada a la DGI: el resultado aparece en unos segundos." };
  } catch (err) {
    return fail(err);
  }
}

export async function dunningPauseAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  const paused = str(fd, "paused") === "true";
  const reason = str(fd, "reason");
  if (!isUuid(id)) return BAD_ID;
  if (paused && (reason.length < 5 || reason.length > 300)) return { ok: false, message: "Escribe el motivo (entre 5 y 300 caracteres)." };
  try {
    await api("facturacion", `/invoices/${id}/dunning`, { method: "PUT", body: paused ? { paused, reason } : { paused } });
    revalidateInvoice(id, str(fd, "accountId"));
    return { ok: true, message: paused ? "Cobranza pausada." : "Cobranza reanudada." };
  } catch (err) {
    return fail(err);
  }
}

export async function paymentSetupAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const accountId = str(fd, "accountId");
  if (!isUuid(accountId)) return BAD_ID;
  try {
    const r = await api<{ setupId: string; url: string }>("facturacion", `/accounts/${accountId}/payment-setups`, { method: "POST", body: {} });
    revalidatePath(`/clientes/${accountId}`);
    return { ok: true, message: `Enlace enviado al cliente por WhatsApp y correo: ${r.url}` };
  } catch (err) {
    return fail(err);
  }
}

export async function deactivateMethodAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  const accountId = str(fd, "accountId");
  if (!isUuid(id)) return BAD_ID;
  try {
    await api("facturacion", `/payment-methods/${id}`, { method: "DELETE" });
    if (isUuid(accountId)) revalidatePath(`/clientes/${accountId}`);
    return { ok: true, message: "Medio de pago desactivado." };
  } catch (err) {
    return fail(err);
  }
}

export async function reactivateAccountAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const accountId = str(fd, "accountId");
  const reason = str(fd, "reason");
  if (!isUuid(accountId)) return BAD_ID;
  if (reason.length < 5 || reason.length > 300) return { ok: false, message: "Escribe el motivo (entre 5 y 300 caracteres)." };
  try {
    await api("facturacion", `/accounts/${accountId}/reactivate`, { method: "POST", body: { reason } });
    revalidatePath(`/clientes/${accountId}`);
    revalidatePath("/facturacion");
    return { ok: true, message: "Cuenta reactivada: la mesa de ayuda vuelve a atenderla y se avisa a Vijor NetOps." };
  } catch (err) {
    return fail(err);
  }
}

// ── Microsoft 365 (clientes, Phase 5 §5.1, F4.1, F4.4b) ─────────────────────
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALIAS_RE = /^[a-z0-9]([a-z0-9._-]{0,62}[a-z0-9])?$/;
const DOMAIN_RE = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
/** Graph calls take up to 10 s each (GRAPH_TIMEOUT_MS): alta = create + licence, baja = roles + block + sessions + licences. */
const ALTA_TIMEOUT_MS = 35_000;
const BAJA_TIMEOUT_MS = 45_000;

function revalidateM365(accountId: string): void {
  if (isUuid(accountId)) revalidatePath(`/clientes/${accountId}`);
}

/** "Vincular directorio": the customer's tenant id, domain, default licence and the portal switch (PUT /accounts/:id/m365). */
export async function linkM365Action(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const accountId = str(fd, "accountId");
  if (!isUuid(accountId)) return BAD_ID;
  const msTenantId = str(fd, "msTenantId").toLowerCase();
  const domain = str(fd, "domain").toLowerCase();
  const defaultSkuId = str(fd, "defaultSkuId").toLowerCase();
  if (!UUID_RE.test(msTenantId)) return { ok: false, message: "El directorio (tenant id) es un identificador como 00000000-0000-0000-0000-000000000000." };
  if (!DOMAIN_RE.test(domain)) return { ok: false, message: "Escribe el dominio del cliente, por ejemplo empresa.com.pa." };
  if (!UUID_RE.test(defaultSkuId)) return { ok: false, message: "Elige la licencia por defecto." };
  try {
    await api("clientes", `/accounts/${accountId}/m365`, {
      method: "PUT",
      body: { msTenantId, domain, defaultSkuId, portalChangesEnabled: checked(fd, "portalChangesEnabled") },
      timeoutMs: ALTA_TIMEOUT_MS,
    });
    revalidateM365(accountId);
    return { ok: true, message: "Directorio vinculado y sincronizado." };
  } catch (err) {
    return fail(err);
  }
}

/** "Usuarios protegidos": one e-mail per line (or comma separated), at most 50 (PUT /accounts/:id/m365/protected). */
export async function protectedUpnsAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const accountId = str(fd, "accountId");
  if (!isUuid(accountId)) return BAD_ID;
  const upns = [...new Set(str(fd, "upns").split(/[\s,;]+/).map((u) => u.trim().toLowerCase()).filter(Boolean))];
  if (upns.length > 50) return { ok: false, message: "Máximo 50 usuarios protegidos." };
  const bad = upns.find((u) => !EMAIL_RE.test(u) || u.length > 200);
  if (bad) return { ok: false, message: `«${bad}» no es un correo válido.` };
  try {
    await api("clientes", `/accounts/${accountId}/m365/protected`, { method: "PUT", body: { upns } });
    revalidateM365(accountId);
    return { ok: true, message: upns.length ? `Usuarios protegidos guardados (${upns.length}).` : "Ya no hay usuarios protegidos." };
  } catch (err) {
    return fail(err);
  }
}

export async function syncM365Action(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const accountId = str(fd, "accountId");
  if (!isUuid(accountId)) return BAD_ID;
  try {
    const v = await api<{ licensedUsers: number; lastSyncError?: string | null | undefined }>("clientes", `/accounts/${accountId}/m365/sync`, { method: "POST", timeoutMs: ALTA_TIMEOUT_MS });
    revalidateM365(accountId);
    if (v.lastSyncError) return { ok: false, message: `La sincronización falló: ${v.lastSyncError}` };
    return { ok: true, message: `Sincronizado: ${v.licensedUsers} usuario(s) con licencia.` };
  } catch (err) {
    return fail(err);
  }
}

/** A change Graph refused: the change exists and mesa opened a ticket (§5.1: 201/200 with status fallido). */
function m365Refused(r: M365ChangeResult): ActionResult {
  const why = (r.change.errorCode ? M365_ERROR[r.change.errorCode] : undefined) ?? M365_ERROR["m365_error"] ?? "Microsoft no aceptó el cambio.";
  return { ok: false, message: `${why} Quedó un ticket abierto en la mesa de ayuda para terminarlo.` };
}

/**
 * Staff alta (§19 minor 14): the temporary password comes only in this answer and is shown once, in the form's
 * message (the ERP never stores or logs it). `clientRequestId` is rendered with the form, so retrying the same
 * submission is idempotent in clientes; a replay never carries the password.
 */
export async function m365AltaAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const accountId = str(fd, "accountId");
  const clientRequestId = str(fd, "clientRequestId");
  if (!isUuid(accountId) || !UUID_RE.test(clientRequestId)) return BAD_ID;
  const firstName = str(fd, "firstName");
  const lastName = str(fd, "lastName");
  const alias = str(fd, "alias").toLowerCase();
  if (!firstName || firstName.length > 60 || !lastName || lastName.length > 60) return { ok: false, message: "Escribe el nombre y el apellido (hasta 60 caracteres cada uno)." };
  if (!ALIAS_RE.test(alias) || alias.includes("..")) {
    return { ok: false, message: "El usuario admite letras minúsculas, números, punto, guion y guion bajo (hasta 64 caracteres), sin «..»." };
  }
  try {
    const r = await api<M365ChangeResult>("clientes", `/accounts/${accountId}/m365/users`, { method: "POST", body: { clientRequestId, firstName, lastName, alias }, timeoutMs: ALTA_TIMEOUT_MS });
    revalidateM365(accountId);
    if (r.change.status === "fallido") return m365Refused(r);
    const upn = r.change.userPrincipalName;
    if (r.temporaryPassword) {
      return { ok: true, message: `Contraseña temporal de ${upn}: ${r.temporaryPassword}. Cópiala ahora: no la volveremos a mostrar. Al entrar por primera vez deberá cambiarla.` };
    }
    if (r.replayed) return { ok: true, message: `Esa alta ya estaba registrada (${upn}). La contraseña temporal solo se muestra la primera vez.` };
    return { ok: true, message: `Se creó ${upn}, pero no recibimos la contraseña temporal: restablécela en el centro de administración de Microsoft 365.` };
  } catch (err) {
    return fail(err);
  }
}

/** Staff baja: blocks sign-in, revokes the sessions and frees the licence; never deletes (D10). Protected users refuse. */
export async function m365BajaAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const accountId = str(fd, "accountId");
  const userId = str(fd, "userId");
  const clientRequestId = str(fd, "clientRequestId");
  if (!isUuid(accountId) || !UUID_RE.test(userId) || !UUID_RE.test(clientRequestId)) return BAD_ID;
  try {
    const r = await api<M365ChangeResult>("clientes", `/accounts/${accountId}/m365/users/${userId}/disable`, { method: "POST", body: { clientRequestId }, timeoutMs: BAJA_TIMEOUT_MS });
    revalidateM365(accountId);
    if (r.change.status === "fallido") return m365Refused(r);
    return { ok: true, message: `${r.change.userPrincipalName} quedó dado de baja: no puede entrar y su licencia quedó libre.` };
  } catch (err) {
    return fail(err);
  }
}

// ── agenda / catalogue ──────────────────────────────────────────────────────
export async function blockAgendaAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  // the inputs are Panamá wall-clock time: `new Date(value)` on the UTC server would move the block 5 h earlier
  const from = panamaInputToIso(str(fd, "from"));
  const to = panamaInputToIso(str(fd, "to"));
  if (!from || !to) return { ok: false, message: "Revisa las fechas: indica día y hora en los dos campos." };
  try {
    const r = await api<{ blocked: number }>("mesa", "/agenda/blocks", { method: "POST", body: { from, to, note: opt(str(fd, "note")) } });
    revalidatePath("/agenda");
    return { ok: true, message: `${r.blocked} horario(s) bloqueado(s)` };
  } catch (err) {
    return fail(err);
  }
}

export async function setFlagAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const key = str(fd, "key");
  const implemented = str(fd, "implemented") === "true";
  try {
    // A1 §0.4 + Phase 4/5/7/8 (§6.12): before a switch to ON the action re-reads the statuses the flag's locks need and
    // refuses with the same text the catalogue shows (no-control → mfa → NetOps → billing → graph → report). Switching
    // OFF always works.
    if (implemented) {
      const src = lockSources(key);
      const none = Promise.resolve(null);
      const [clientes, facturacion, controls, reportes, notificaciones] = await Promise.all([
        src.clientes ? apiResult<ClientesStatus>("clientes", "/status") : none,
        src.facturacion ? apiResult<FacturacionStatus>("facturacion", "/status") : none,
        src.controls ? apiResult<ControlsView>("integraciones", "/controls") : none,
        src.reports ? apiResult<ReportesStatus>("reportes", "/status") : none,
        src.reports ? apiResult<NotificacionesStatus>("notificaciones", "/status") : none,
      ]);
      const refusal = flagOnRefusal(key, {
        clientes: clientes?.ok ? clientes.data : null,
        facturacion: facturacion?.ok ? facturacion.data : null,
        controls: controls?.ok ? controls.data : null,
        reportes: reportes?.ok ? reportes.data : null,
        notificaciones: notificaciones?.ok ? notificaciones.data : null,
      });
      if (refusal) return { ok: false, message: refusal };
    }
    await api("catalogo", `/flags/${encodeURIComponent(key)}`, { method: "PUT", body: { implemented } });
    revalidatePath("/catalogo");
    return { ok: true, message: "Flag actualizado" };
  } catch (err) {
    return fail(err);
  }
}

export async function updatePlanPriceAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  try {
    const code = str(fd, "code");
    const current = await api<{ type: string; name: string; maxUsers: number; visitsIncluded: number; recommended: boolean; active: boolean }>("catalogo", `/plans/${code}`);
    await api("catalogo", `/plans/${code}`, { method: "PUT", body: { type: current.type, name: current.name, maxUsers: current.maxUsers, visitsIncluded: current.visitsIncluded, recommended: current.recommended, active: current.active, price: str(fd, "price") } });
    revalidatePath("/catalogo");
    return { ok: true, message: `Precio de ${current.name} actualizado` };
  } catch (err) {
    return fail(err);
  }
}

// ── help desk (mesa, CONTRACT §9.3) ─────────────────────────────────────────
function revalidateTicket(id: string): void {
  revalidatePath(`/tickets/${id}`);
  revalidatePath("/tickets");
  revalidatePath("/");
}

export async function createTicketAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  try {
    const requester = { name: opt(str(fd, "requesterName")), phone: opt(str(fd, "requesterPhone")), email: opt(str(fd, "requesterEmail")) };
    const t = await api<TicketDetail>("mesa", "/tickets", {
      method: "POST",
      body: {
        accountId: opt(str(fd, "accountId")),
        siteId: opt(str(fd, "siteId")),
        channel: str(fd, "channel") || "manual",
        subject: str(fd, "subject"),
        description: opt(str(fd, "description")),
        kind: opt(str(fd, "kind")),
        priority: opt(str(fd, "priority")),
        requester: requester.name || requester.phone || requester.email ? requester : undefined,
        notifyCustomer: checked(fd, "notifyCustomer"),
      },
    });
    revalidatePath("/tickets");
    revalidatePath("/");
    redirect(`/tickets/${t.id}`);
  } catch (err) {
    if (isRedirect(err)) throw err;
    return fail(err);
  }
}

export async function replyTicketAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  try {
    await api("mesa", `/tickets/${id}/events`, { method: "POST", body: { kind: "mensaje", body: str(fd, "body") } });
    revalidateTicket(id);
    return { ok: true, message: "Respuesta enviada" };
  } catch (err) {
    return fail(err);
  }
}

export async function noteTicketAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  try {
    await api("mesa", `/tickets/${id}/events`, { method: "POST", body: { kind: "nota", body: str(fd, "body") } });
    revalidateTicket(id);
    return { ok: true, message: "Nota guardada" };
  } catch (err) {
    return fail(err);
  }
}

export async function ticketStatusAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  try {
    await api("mesa", `/tickets/${id}/status`, { method: "POST", body: { status: str(fd, "status"), note: opt(str(fd, "note")) } });
    revalidateTicket(id);
    return { ok: true, message: "Estado actualizado" };
  } catch (err) {
    return fail(err);
  }
}

export async function assignTicketAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  // "Sin asignar" sends null: mesa takes the technician off (an `asignado` ticket goes back to `nuevo`)
  const assigneeId = str(fd, "assigneeId") || null;
  try {
    await api("mesa", `/tickets/${id}/assign`, { method: "POST", body: { assigneeId } });
    revalidateTicket(id);
    return { ok: true, message: assigneeId ? "Técnico asignado" : "Ticket sin técnico asignado" };
  } catch (err) {
    return fail(err);
  }
}

export async function classifyTicketAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  try {
    await api("mesa", `/tickets/${id}`, { method: "PATCH", body: { kind: opt(str(fd, "kind")), priority: opt(str(fd, "priority")) } });
    revalidateTicket(id);
    return { ok: true, message: "Clasificación corregida" };
  } catch (err) {
    return fail(err);
  }
}

/**
 * "Cliente del ticket" (admin/coordinador only, PATCH `accountId`): a request registered "Sin cliente", or a WhatsApp
 * ticket matched to the wrong account (shared phone numbers, trap #39). mesa needs the account to book a visit (F4.2.1).
 */
export async function ticketAccountAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  const accountId = str(fd, "accountId");
  if (!isUuid(id)) return { ok: false, message: "Referencia inválida: recarga la página e intenta de nuevo." };
  if (!isUuid(accountId)) return { ok: false, message: "Elige el cliente del ticket." };
  try {
    await api("mesa", `/tickets/${id}`, { method: "PATCH", body: { accountId } });
    revalidateTicket(id);
    return { ok: true, message: "Cliente del ticket actualizado" };
  } catch (err) {
    return fail(err);
  }
}

export async function scheduleVisitAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  try {
    const r = await api<ScheduleVisitResult>("mesa", `/tickets/${id}/visits`, {
      method: "POST",
      body: {
        siteId: opt(str(fd, "siteId")),
        address: opt(str(fd, "address")),
        wantedAt: panamaInputToIso(str(fd, "wantedAt")),
        customerRequested: checked(fd, "customerRequested"),
        kind: str(fd, "kind") === "instalacion" ? "instalacion" : "soporte",
      },
    });
    revalidateTicket(id);
    revalidatePath("/agenda");
    return { ok: true, message: `Visita agendada para ${dateTime(r.visit.scheduledAt)}${r.billableExtra ? ` · ${extraQuoteLabel(r.visit.extraQuote)}` : ""}` };
  } catch (err) {
    // sin_cupo commits the attempt on the timeline before answering 409 (F4.2.4): show it
    revalidatePath(`/tickets/${id}`);
    return fail(err);
  }
}

export async function resolveTicketAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  try {
    await api("mesa", `/tickets/${id}/resolve`, { method: "POST", body: { resolutionCode: str(fd, "resolutionCode"), note: opt(str(fd, "note")), customerSummary: opt(str(fd, "customerSummary")) } });
    revalidateTicket(id);
    return { ok: true, message: "Ticket resuelto" };
  } catch (err) {
    return fail(err);
  }
}

/** One number for sales and support: a ticket that was a sales reply is resolved and closed without telling the customer. */
export async function salesTicketAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  try {
    await api("mesa", `/tickets/${id}/resolve`, { method: "POST", body: { resolutionCode: "no_procede", note: "Era una consulta de ventas: la conversación sigue en ventas.", silent: true } });
    await api("mesa", `/tickets/${id}/close`, { method: "POST", body: { note: "Cerrado: era de ventas" } });
    revalidateTicket(id);
    return { ok: true, message: "Listo: era de ventas, ticket cerrado sin avisar al cliente" };
  } catch (err) {
    return fail(err);
  }
}

export async function closeTicketAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  try {
    await api("mesa", `/tickets/${id}/close`, { method: "POST", body: { note: opt(str(fd, "note")) } });
    revalidateTicket(id);
    return { ok: true, message: "Ticket cerrado" };
  } catch (err) {
    return fail(err);
  }
}

export async function cancelVisitAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const visitId = str(fd, "visitId");
  const ticketId = str(fd, "ticketId");
  try {
    await api("mesa", `/visits/${visitId}/cancel`, { method: "POST", body: { reason: opt(str(fd, "reason")) } });
    if (ticketId) revalidateTicket(ticketId);
    revalidatePath("/agenda");
    return { ok: true, message: "Visita cancelada" };
  } catch (err) {
    return fail(err);
  }
}

/** A1 (§5.4): "Cotizar visita extra" re-asks ventas for the quote of a billable extra visit that was never quoted. */
export async function republishExtraVisitAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const visitId = str(fd, "visitId");
  const ticketId = str(fd, "ticketId");
  if (!isUuid(visitId)) return BAD_ID;
  try {
    const r = await api<{ emitted: number }>("mesa", "/admin/extra-visits/republish", { method: "POST", body: { visitId } });
    if (isUuid(ticketId)) revalidateTicket(ticketId);
    revalidatePath("/agenda");
    if (r.emitted === 0) return { ok: false, message: "No había nada que cotizar: la visita ya tiene cotización, ya pasó o ya no está confirmada." };
    return { ok: true, message: "Pedimos la cotización de la visita adicional." };
  } catch (err) {
    return fail(err);
  }
}

// ── security incident (mesa, A1 §5.2) ───────────────────────────────────────
const SECURITY_DETECTED_BY = ["cliente", "personal", "pista", "monitoreo"] as const;
const SECURITY_PERSONAL_DATA = ["por_determinar", "si", "no"] as const;

/** "Tipos de datos afectados": a comma list → at most 20 labels of up to 60 characters (mesa's DTO). */
function dataCategories(v: string): string[] {
  return [...new Set(v.split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean))].slice(0, 20).map((x) => x.slice(0, 60));
}

function affectedEstimate(v: string): number | null | "invalid" {
  if (v === "") return null;
  return /^\d{1,9}$/.test(v) ? Number(v) : "invalid";
}

export async function confirmSecurityAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  if (!isUuid(id)) return BAD_ID;
  const knownRaw = str(fd, "knownAt");
  const knownAt = knownRaw ? panamaInputToIso(knownRaw) : undefined;
  if (knownRaw && !knownAt) return { ok: false, message: "Revisa «Cuándo lo conocimos»: indica día y hora." };
  const estimate = affectedEstimate(str(fd, "affectedEstimate"));
  if (estimate === "invalid") return { ok: false, message: "«Personas afectadas» debe ser un número entero." };
  const categories = dataCategories(str(fd, "dataCategories"));
  try {
    await api("mesa", `/tickets/${id}/security`, {
      method: "POST",
      body: {
        ...(knownAt ? { knownAt } : {}),
        detectedBy: pick(str(fd, "detectedBy"), SECURITY_DETECTED_BY, "cliente"),
        summary: opt(str(fd, "summary")),
        measures: opt(str(fd, "measures")),
        personalData: pick(str(fd, "personalData"), SECURITY_PERSONAL_DATA, "por_determinar"),
        ...(categories.length > 0 ? { dataCategories: categories } : {}),
        ...(estimate !== null ? { affectedEstimate: estimate } : {}),
      },
    });
    revalidateTicket(id);
    return { ok: true, message: "Incidente de seguridad confirmado: avisamos al cliente." };
  } catch (err) {
    return fail(err);
  }
}

export async function updateSecurityAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  if (!isUuid(id)) return BAD_ID;
  const estimate = affectedEstimate(str(fd, "affectedEstimate"));
  if (estimate === "invalid") return { ok: false, message: "«Personas afectadas» debe ser un número entero." };
  try {
    await api("mesa", `/tickets/${id}/security`, {
      method: "PATCH",
      body: {
        summary: opt(str(fd, "summary")),
        measures: opt(str(fd, "measures")),
        personalData: pick(str(fd, "personalData"), SECURITY_PERSONAL_DATA, "por_determinar"),
        dataCategories: dataCategories(str(fd, "dataCategories")),
        affectedEstimate: estimate,
      },
    });
    revalidateTicket(id);
    return { ok: true, message: "Detalle actualizado." };
  } catch (err) {
    return fail(err);
  }
}

export async function closeSecurityAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  if (!isUuid(id)) return BAD_ID;
  const reason = str(fd, "reason");
  if (reason !== "notificado_por_cliente" && reason !== "no_aplica") return { ok: false, message: "Elige cómo se cerró el seguimiento." };
  const note = str(fd, "note");
  if (note.length < 3) return { ok: false, message: "Escribe una nota de cierre (al menos 3 caracteres)." };
  const reportedRaw = reason === "notificado_por_cliente" ? str(fd, "customerReportedAt") : "";
  const customerReportedAt = reportedRaw ? panamaInputToIso(reportedRaw) : undefined;
  if (reportedRaw && !customerReportedAt) return { ok: false, message: "Revisa la fecha en que el cliente lo informó: indica día y hora." };
  try {
    await api("mesa", `/tickets/${id}/security/close`, {
      method: "POST",
      body: { reason, note, ...(customerReportedAt ? { customerReportedAt } : {}) },
    });
    revalidateTicket(id);
    return { ok: true, message: "Seguimiento cerrado." };
  } catch (err) {
    return fail(err);
  }
}

// ── equipment (mesa, /clientes/[id]?tab=equipos, F8) ────────────────────────
const BAD_ID: ActionResult = { ok: false, message: "Referencia inválida: recarga la página e intenta de nuevo." };

function revalidateEquipment(accountId: string): void {
  if (isUuid(accountId)) revalidatePath(`/clientes/${accountId}`);
  revalidatePath("/inventario");
}

export async function createEquipmentAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const accountId = str(fd, "accountId");
  if (!isUuid(accountId)) return BAD_ID;
  try {
    const e = await api<EquipmentView>("mesa", `/accounts/${accountId}/equipment`, {
      method: "POST",
      body: {
        type: str(fd, "type"),
        hostname: str(fd, "hostname"),
        serial: opt(str(fd, "serial")),
        os: opt(str(fd, "os")),
        siteId: opt(str(fd, "siteId")),
        note: opt(str(fd, "note")),
      },
    });
    revalidateEquipment(accountId);
    return { ok: true, message: `Equipo guardado: ${e.hostname}` };
  } catch (err) {
    return fail(err);
  }
}

/** Edit (only the fields present in the form) or retire/reactivate (`status`): PATCH /equipment/:id. */
export async function updateEquipmentAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  if (!isUuid(id)) return BAD_ID;
  try {
    const body: Record<string, unknown> = {};
    for (const k of ["type", "hostname", "status"]) {
      const v = str(fd, k);
      if (v) body[k] = v;
    }
    // clearing an optional field sends null (the DTO accepts null for these four)
    for (const k of ["serial", "os", "siteId", "note"]) if (fd.has(k)) body[k] = str(fd, k) || null;
    await api("mesa", `/equipment/${id}`, { method: "PATCH", body });
    revalidateEquipment(str(fd, "accountId"));
    return { ok: true, message: body["status"] === "retirado" ? "Equipo retirado" : "Equipo guardado" };
  } catch (err) {
    return fail(err);
  }
}

const pick = <T extends string>(v: string, allowed: readonly T[], fallback: T): T => allowed.find((a) => a === v) ?? fallback;

/** Admin buttons of /tickets ("Procesos"): mesa's scheduled jobs run now (preventive visits, SLA sweep). */
export async function runJobAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const job = str(fd, "job");
  try {
    let detail: string;
    switch (job) {
      case "preventive-visits": {
        const r = await api<PreventiveRunResult>("mesa", "/jobs/preventive-visits", { method: "POST", body: {} });
        detail = `${periodLabel(r.period)}: ${r.booked} preventiva(s) agendada(s), ${r.remoteOnly} solo remota(s)`;
        break;
      }
      case "sweep": {
        const r = await api<SweepResult>("mesa", "/jobs/sweep", { method: "POST", body: {} });
        detail = `${r.evaluated} ticket(s) revisado(s), ${r.escalated} escalamiento(s), ${r.breached} incumplimiento(s)`;
        break;
      }
      default:
        return { ok: false, message: "Proceso desconocido" };
    }
    revalidatePath("/tickets");
    revalidatePath("/");
    return { ok: true, message: `Proceso ejecutado · ${detail}` };
  } catch (err) {
    return fail(err);
  }
}

// ── Phase 8: integraciones — Vijor NetOps (CONTRACT §4.1, §4.2, §9.1) ────────
function revalidateIntegraciones(): void {
  revalidatePath("/integraciones");
  revalidatePath("/");
}

/** "Reintentar" (admin): integraciones re-runs a pending, discarded or rejected delivery now. */
export async function retryDeliveryAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  if (!isUuid(id)) return BAD_ID;
  try {
    const r = await api<{ status: string }>("integraciones", `/deliveries/${id}/retry`, { method: "POST" });
    revalidateIntegraciones();
    revalidatePath("/tickets");
    return { ok: true, message: `Entrega reintentada: ${DELIVERY_STATUS[r.status] ?? r.status}` };
  } catch (err) {
    return fail(err);
  }
}

/** "Reenviar" (admin): marks the customer's snapshot due now; the push loop sends it to NetOps (nothing leaves while simulated). */
export async function pushCustomerAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const accountId = str(fd, "accountId");
  if (!isUuid(accountId)) return BAD_ID;
  try {
    await api<{ status: string }>("integraciones", `/customers/${accountId}/push`, { method: "POST" });
    revalidateIntegraciones();
    return { ok: true, message: "Cliente marcado para reenviar a Vijor NetOps." };
  } catch (err) {
    return fail(err);
  }
}

const NETOPS_KINDS = ["link_down", "device_alert", "backup_failed", "config_backup_failed", "security_alert", "other"] as const;
const NETOPS_SEVERITIES = ["critical", "high", "warning", "info"] as const;
const ACCESS_ACTIONS = ["remote_session", "command", "script"] as const;
const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const COUNT_RE = /^\d{1,6}$/;

/** The ingest answer of a dev delivery as one line: "Procesado · referencia sim-…". */
function devOutcome(prefix: string, r: NetopsDevResult): string {
  const status = typeof r.status === "string" ? (DELIVERY_STATUS[r.status] ?? r.status) : "enviado";
  const ref = typeof r.externalId === "string" ? ` · referencia ${r.externalId}` : "";
  // integraciones answers `outcome` for procesado/pendiente and `reason` for descartado (webhook.service answerFor)
  const why = typeof r.outcome === "string" ? r.outcome : typeof r.reason === "string" ? r.reason : null;
  const reason = why ? ` (${why})` : "";
  return `${prefix}: ${status}${reason}${ref}`;
}

/**
 * Dev panel of /integraciones (only when integraciones `/status.devTools`; `/dev/netops/*` refuses outside dev/test or
 * with NETOPS_MODE=real): builds a NetOps delivery, signed by integraciones with its webhook secret, through the same
 * ingest path as the real webhook.
 */
export async function netopsSimAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const kind = str(fd, "kind");
  const accountId = str(fd, "accountId");
  try {
    let message: string;
    switch (kind) {
      case "ticket": {
        if (!isUuid(accountId)) return { ok: false, message: "Elige un cliente." };
        const title = str(fd, "title");
        if (title.length < 1 || title.length > 200) return { ok: false, message: "Escribe el título del aviso (hasta 200 caracteres)." };
        const r = await api<NetopsDevResult>("integraciones", "/dev/netops/tickets", {
          method: "POST",
          body: {
            accountId,
            kind: pick(str(fd, "ticketKind"), NETOPS_KINDS, "device_alert"),
            severity: pick(str(fd, "severity"), NETOPS_SEVERITIES, "critical"),
            title,
            detail: opt(str(fd, "detail")),
          },
        });
        message = devOutcome("Aviso técnico enviado", r);
        break;
      }
      case "resolve": {
        const externalId = str(fd, "externalId");
        if (!externalId || externalId.length > 120) return { ok: false, message: "Elige un aviso abierto." };
        const minutes = str(fd, "durationMin");
        if (minutes && !COUNT_RE.test(minutes)) return { ok: false, message: "«Minutos sin servicio» debe ser un número entero." };
        const r = await api<NetopsDevResult>("integraciones", `/dev/netops/tickets/${encodeURIComponent(externalId)}/resolve`, {
          method: "POST",
          body: { ...(minutes ? { durationMin: Number(minutes) } : {}), cause: opt(str(fd, "cause")) },
        });
        message = devOutcome("Resolución enviada", r);
        break;
      }
      case "usage": {
        if (!isUuid(accountId)) return { ok: false, message: "Elige un cliente." };
        const period = str(fd, "period");
        if (!PERIOD_RE.test(period)) return { ok: false, message: "Elige el mes del conteo." };
        const devices = str(fd, "devicesCounted");
        const users = str(fd, "usersCounted");
        const servers = str(fd, "servers");
        if (!COUNT_RE.test(devices) || (users && !COUNT_RE.test(users)) || (servers && !COUNT_RE.test(servers))) {
          return { ok: false, message: "Los conteos deben ser números enteros." };
        }
        const r = await api<NetopsDevResult>("integraciones", "/dev/netops/usage", {
          method: "POST",
          body: { accountId, period, devicesCounted: Number(devices), ...(users ? { usersCounted: Number(users) } : {}), ...(servers ? { servers: Number(servers) } : {}) },
        });
        message = devOutcome("Uso mensual enviado", r);
        break;
      }
      case "access": {
        if (!isUuid(accountId)) return { ok: false, message: "Elige un cliente." };
        const technician = str(fd, "technician");
        const device = str(fd, "device");
        if (!technician || technician.length > 120 || !device || device.length > 120) return { ok: false, message: "Escribe el técnico y el equipo (hasta 120 caracteres)." };
        const r = await api<NetopsDevResult>("integraciones", "/dev/netops/access", {
          method: "POST",
          body: { accountId, technician, technicianName: opt(str(fd, "technicianName")), device, action: pick(str(fd, "action"), ACCESS_ACTIONS, "remote_session") },
        });
        message = devOutcome("Acceso remoto registrado", r);
        break;
      }
      case "controls": {
        const controls = Object.keys(NETOPS_CONTROL_LABEL).map((key) => ({ key, active: fd.get(`control:${key}`) === "on" }));
        const r = await api<NetopsDevResult>("integraciones", "/dev/netops/controls", { method: "POST", body: { controls } });
        message = devOutcome(`Controles reportados (${controls.filter((c) => c.active).length} activos)`, r);
        break;
      }
      case "report": {
        if (!isUuid(accountId)) return { ok: false, message: "Elige un cliente." };
        const period = str(fd, "period");
        if (!PERIOD_RE.test(period)) return { ok: false, message: "Elige el mes del informe." };
        const url = str(fd, "url");
        if (url && !/^https?:\/\/\S{3,1990}$/.test(url)) return { ok: false, message: "El enlace del informe debe empezar con http:// o https://." };
        const r = await api<NetopsDevResult>("integraciones", "/dev/netops/reports", { method: "POST", body: { accountId, period, url: opt(url) } });
        message = devOutcome("Informe técnico publicado", r);
        break;
      }
      default:
        return { ok: false, message: "Simulación desconocida" };
    }
    revalidateIntegraciones();
    revalidatePath("/tickets");
    revalidatePath("/catalogo");
    return { ok: true, message };
  } catch (err) {
    return fail(err);
  }
}

function isRedirect(err: unknown): boolean {
  return typeof err === "object" && err !== null && "digest" in err && String((err as { digest?: unknown }).digest).startsWith("NEXT_REDIRECT");
}

// ── Phase 6: contabilidad (CONTRACT §5.1, §13.3) ─────────────────────────────
const BAD_REF: ActionResult = { ok: false, message: "Referencia inválida: recarga la página e intenta de nuevo." };
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;

function revalidateConta(): void {
  revalidatePath("/contabilidad");
}

/** "Revertir asiento": mirror entry with a reason; "Volver a contabilizar con las cuentas actuales" = `repost`. */
export async function reverseEntryAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  if (!isUuid(id)) return BAD_REF;
  try {
    const r = await api<{ reversal?: { number?: string }; repost?: { number?: string } }>("contabilidad", `/entries/${id}/reverse`, {
      method: "POST",
      body: { reason: str(fd, "reason"), repost: checked(fd, "repost") },
    });
    revalidateConta();
    const parts = [r.reversal?.number ? `reverso ${r.reversal.number}` : "reverso registrado", r.repost?.number ? `nuevo asiento ${r.repost.number}` : null].filter(Boolean);
    return { ok: true, message: `Asiento revertido · ${parts.join(" · ")}` };
  } catch (err) {
    return fail(err);
  }
}

/** "Reintentar" a pending source document now. */
export async function retrySourceAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  if (!isUuid(id)) return BAD_REF;
  try {
    const r = await api<{ status: string }>("contabilidad", `/source-documents/${id}/retry`, { method: "POST", body: {} });
    revalidateConta();
    return r.status === "contabilizado" ? { ok: true, message: "Documento contabilizado" } : { ok: false, message: "El documento sigue pendiente: revisa el motivo." };
  } catch (err) {
    return fail(err);
  }
}

/** "Descartar con motivo" (B6): the document stays without an entry; the accountant books it outside. */
export async function dismissSourceAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  if (!isUuid(id)) return BAD_REF;
  try {
    await api("contabilidad", `/source-documents/${id}/dismiss`, { method: "POST", body: { reason: str(fd, "reason") } });
    revalidateConta();
    return { ok: true, message: "Documento descartado" };
  } catch (err) {
    return fail(err);
  }
}

export async function closePeriodAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const period = str(fd, "period");
  if (!PERIOD.test(period)) return BAD_REF;
  try {
    await api("contabilidad", `/periods/${period}/close`, { method: "POST", body: {} });
    revalidateConta();
    return { ok: true, message: `Período ${periodLabel(period)} cerrado` };
  } catch (err) {
    return fail(err);
  }
}

/** "Reabrir período" (admin only, reason ≥ 10 characters). */
export async function reopenPeriodAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const period = str(fd, "period");
  if (!PERIOD.test(period)) return BAD_REF;
  try {
    await api("contabilidad", `/periods/${period}/reopen`, { method: "POST", body: { reason: str(fd, "reason") } });
    revalidateConta();
    return { ok: true, message: `Período ${periodLabel(period)} reabierto` };
  } catch (err) {
    return fail(err);
  }
}

/** "Nueva cuenta" of the chart. */
export async function createAccountAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  try {
    const a = await api<{ code: string }>("contabilidad", "/accounts", { method: "POST", body: { code: str(fd, "code"), name: str(fd, "name"), kind: str(fd, "kind") } });
    revalidateConta();
    return { ok: true, message: `Cuenta ${a.code} creada` };
  } catch (err) {
    return fail(err);
  }
}

/** Rename an account, or activate/deactivate it (`active` = "true" | "false"). */
export async function updateAccountAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  if (!isUuid(id)) return BAD_REF;
  const body: Record<string, unknown> = {};
  const name = str(fd, "name");
  if (name) body["name"] = name;
  const active = str(fd, "active");
  if (active === "true" || active === "false") body["active"] = active === "true";
  try {
    await api("contabilidad", `/accounts/${id}`, { method: "PATCH", body });
    revalidateConta();
    return { ok: true, message: body["active"] === false ? "Cuenta desactivada" : body["active"] === true ? "Cuenta activada" : "Cuenta actualizada" };
  } catch (err) {
    return fail(err);
  }
}

/** "Conceptos y cuentas": map a concept to an account ("" unmaps); pending documents are retried by the service. */
export async function setRoleAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const role = str(fd, "role");
  const accountId = str(fd, "accountId");
  if (!/^[a-z_]{3,40}$/.test(role) || (accountId !== "" && !isUuid(accountId))) return BAD_REF;
  try {
    await api("contabilidad", `/roles/${role}`, { method: "PUT", body: { accountId: accountId || null } });
    revalidateConta();
    return { ok: true, message: accountId ? "Cuenta asignada" : "Concepto sin cuenta" };
  } catch (err) {
    return fail(err);
  }
}

// ── Phase 6: mercadeo (CONTRACT §5.2, §13.3) ─────────────────────────────────
function revalidateMerc(id?: string): void {
  revalidatePath("/mercadeo");
  if (id) revalidatePath(`/mercadeo/campanas/${id}`);
}

const many = (fd: FormData, k: string): string[] => fd.getAll(k).filter((v): v is string => typeof v === "string" && v.trim() !== "").map((v) => v.trim());
const list = (s: string): string[] => s.split(/[,\n]/).map((x) => x.trim().toLowerCase()).filter(Boolean);
const tri = (s: string): boolean | undefined => (s === "si" ? true : s === "no" ? false : undefined);

/** The `SegmentDef` (§5.2) of the campaign form: only the filled filters reach the strict DTO. */
function segmentOf(fd: FormData): Record<string, unknown> {
  const prefix = str(fd, "companyPrefix");
  if (str(fd, "segmentKind") === "cuentas") {
    const statuses = many(fd, "statuses");
    const out: Record<string, unknown> = { kind: "cuentas", statuses: statuses.length ? statuses : ["activo"] };
    const support = tri(str(fd, "withSupport"));
    if (support !== undefined) out["withSupport"] = support;
    const conecta = tri(str(fd, "withConecta"));
    if (conecta !== undefined) out["withConecta"] = conecta;
    const plans = list(str(fd, "planCodes"));
    if (plans.length) out["planCodes"] = plans;
    if (prefix) out["companyPrefix"] = prefix;
    return out;
  }
  const out: Record<string, unknown> = { kind: "leads" };
  for (const k of ["stages", "needs", "sources", "firstChannels"]) {
    const v = many(fd, k);
    if (v.length) out[k] = v;
  }
  const codes = list(str(fd, "campaignCodes"));
  if (codes.length) out["campaignCodes"] = codes;
  const from = str(fd, "createdFrom");
  if (from) out["createdFrom"] = from;
  const to = str(fd, "createdTo");
  if (to) out["createdTo"] = to;
  if (prefix) out["companyPrefix"] = prefix;
  return out;
}

/** "Nueva campaña" → `borrador`, then the campaign page (messages, preview, approval). */
export async function createCampaignAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const channels = many(fd, "channels");
  if (channels.length === 0) return { ok: false, message: "Elige al menos un canal." };
  let id: string;
  try {
    const r = await api<{ id: string }>("mercadeo", "/campaigns", {
      method: "POST",
      body: { code: str(fd, "code").toLowerCase(), name: str(fd, "name"), channels, segment: segmentOf(fd) },
    });
    id = r.id;
  } catch (err) {
    return fail(err);
  }
  revalidateMerc();
  redirect(`/mercadeo/campanas/${id}`);
}

/** The message of one channel (WhatsApp or e-mail); the footer with the opt-out is added by mercadeo. */
export async function saveCampaignMessageAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  const channel = str(fd, "channel");
  if (!isUuid(id) || (channel !== "whatsapp" && channel !== "email")) return BAD_REF;
  const body: Record<string, unknown> = { body: str(fd, "body") };
  if (channel === "email") body["subject"] = str(fd, "subject");
  const tpl = str(fd, "waTemplateName");
  if (channel === "whatsapp" && tpl) {
    body["waTemplateName"] = tpl;
    body["waTemplateLanguage"] = str(fd, "waTemplateLanguage") || "es";
  }
  try {
    const r = await api<{ warnings?: string[] }>("mercadeo", `/campaigns/${id}/messages/${channel}`, { method: "PUT", body });
    revalidateMerc(id);
    const w = r?.warnings ?? [];
    return { ok: true, message: w.length ? `Mensaje guardado. Revisa antes de aprobar: ${w.join(" ")}` : "Mensaje guardado" };
  } catch (err) {
    return fail(err);
  }
}

/** "Aprobar" (admin): freezes segment and texts; the promise-word warnings are repeated in the answer (D23). */
export async function approveCampaignAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  if (!isUuid(id)) return BAD_REF;
  try {
    const r = await api<{ warnings?: string[] }>("mercadeo", `/campaigns/${id}/approve`, { method: "POST", body: {} });
    revalidateMerc(id);
    const w = r.warnings ?? [];
    return { ok: true, message: w.length ? `Campaña aprobada. Revisa antes de enviar: ${w.join(" ")}` : "Campaña aprobada" };
  } catch (err) {
    return fail(err);
  }
}

/** "Programar": `at` is Panamá wall-clock time from a `datetime-local` field. */
export async function scheduleCampaignAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  if (!isUuid(id)) return BAD_REF;
  const at = panamaInputToIso(str(fd, "at"));
  if (!at) return { ok: false, message: "Escribe la fecha y la hora del envío." };
  try {
    await api("mercadeo", `/campaigns/${id}/schedule`, { method: "POST", body: { at } });
    revalidateMerc(id);
    return { ok: true, message: `Campaña programada para el ${dateTime(at)}` };
  } catch (err) {
    return fail(err);
  }
}

export async function cancelCampaignAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  if (!isUuid(id)) return BAD_REF;
  try {
    await api("mercadeo", `/campaigns/${id}/cancel`, { method: "POST", body: {} });
    revalidateMerc(id);
    return { ok: true, message: "Campaña cancelada" };
  } catch (err) {
    return fail(err);
  }
}

/** "Activar" / "Desactivar" a sequence (admin). Deactivating stops its active enrolments. */
export async function setSequenceActiveAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  if (!isUuid(id)) return BAD_REF;
  const active = str(fd, "active") === "true";
  try {
    await api("mercadeo", `/sequences/${id}/${active ? "activate" : "deactivate"}`, { method: "POST", body: {} });
    revalidateMerc();
    revalidatePath(`/mercadeo/secuencias/${id}`);
    return { ok: true, message: active ? "Secuencia activada" : "Secuencia desactivada" };
  } catch (err) {
    return fail(err);
  }
}

/** Edit one step of a sequence (admin); promise-word warnings are repeated in the answer. */
export async function saveStepAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  const ordinal = Number(str(fd, "ordinal"));
  if (!isUuid(id) || !Number.isInteger(ordinal) || ordinal < 1) return BAD_REF;
  const body: Record<string, unknown> = { delayHours: Number(str(fd, "delayHours")), channel: str(fd, "channel"), body: str(fd, "body") };
  const subject = str(fd, "subject");
  if (subject) body["subject"] = subject;
  const emailBody = str(fd, "emailBody");
  if (emailBody) body["emailBody"] = emailBody;
  const tpl = str(fd, "waTemplateName");
  if (tpl) {
    body["waTemplateName"] = tpl;
    body["waTemplateLanguage"] = str(fd, "waTemplateLanguage") || "es";
  }
  try {
    const r = await api<{ warnings?: string[] }>("mercadeo", `/sequences/${id}/steps/${ordinal}`, { method: "PUT", body });
    revalidatePath(`/mercadeo/secuencias/${id}`);
    const w = r.warnings ?? [];
    return { ok: true, message: w.length ? `Paso guardado. ${w.join(" ")}` : "Paso guardado" };
  } catch (err) {
    return fail(err);
  }
}

/** "Detener" (`manual`) or "Respondió por correo" (`respondio`) on an active enrolment. */
export async function stopEnrollmentAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  const sequenceId = str(fd, "sequenceId");
  if (!isUuid(id)) return BAD_REF;
  const reason = str(fd, "reason") === "respondio" ? "respondio" : "manual";
  try {
    await api("mercadeo", `/enrollments/${id}/stop`, { method: "POST", body: { reason } });
    if (isUuid(sequenceId)) revalidatePath(`/mercadeo/secuencias/${sequenceId}`);
    revalidateMerc();
    return { ok: true, message: reason === "respondio" ? "Seguimiento detenido: respondió" : "Seguimiento detenido" };
  } catch (err) {
    return fail(err);
  }
}

/** "Registrar autorización" (evidence required, D17) and "Registrar baja" of a contact point. */
export async function consentAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  if (!isUuid(id)) return BAD_REF;
  const optIn = str(fd, "op") === "opt-in";
  const evidence = str(fd, "evidence");
  if (optIn && evidence.length < 10) return { ok: false, message: "Escribe cómo y cuándo la persona aceptó recibir mensajes." };
  try {
    await api("mercadeo", `/contact-points/${id}/${optIn ? "opt-in" : "opt-out"}`, { method: "POST", body: evidence ? { evidence } : {} });
    revalidateMerc();
    return { ok: true, message: optIn ? "Autorización registrada" : "Baja registrada" };
  } catch (err) {
    return fail(err);
  }
}


// ── Phase 8: prospecting, activities, proposals, renewals (manual de los 90 días) ──────────────────────────────
const CARD_TEXT = ["contactRole", "ruc", "sector", "province", "linkedinUrl", "website", "signal", "prospectSource"] as const;

/** The prospect card fields of a form. On update (`clear`) an emptied field is sent as null so it is erased. */
function cardFields(fd: FormData, clear: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const put = (k: string, v: unknown) => {
    if (v !== undefined && v !== "") out[k] = v;
    else if (clear && fd.has(k)) out[k] = null;
  };
  for (const k of CARD_TEXT) {
    let v = str(fd, k);
    if ((k === "linkedinUrl" || k === "website") && v && !/^https?:\/\//i.test(v)) v = `https://${v}`;
    put(k, v);
  }
  for (const k of ["employees", "sites", "priority"] as const) {
    const v = str(fd, k);
    put(k, v === "" ? undefined : Number(v));
  }
  const value = str(fd, "estimatedValue").replace(/[$,\s]/g, "");
  put("estimatedValue", value || undefined);
  const signalAt = str(fd, "signalAt");
  put("signalAt", signalAt ? `${signalAt}T12:00:00-05:00` : undefined);
  return out;
}

export interface ImportPreview {
  read: number;
  toCreate: number;
  created: number;
  batchId: string | null;
  duplicates: { line: number; name: string; existingLeadId: string | null; existingName: string }[];
  issues: { line: number; message: string }[];
}
export type ImportState = { ok: true; result: ImportPreview; dryRun: boolean; filename: string } | { ok: false; message: string } | null;

/** CSV of prospects → ventas `POST /lead-imports`: first a preview (dryRun), then the real import of the same file. */
export async function importLeadsAction(_prev: ImportState, fd: FormData): Promise<ImportState> {
  const file = fd.get("file");
  const csvText = typeof fd.get("csv") === "string" ? str(fd, "csv") : "";
  let csv = csvText;
  let filename = str(fd, "filename");
  if (!csv && file instanceof File && file.size > 0) {
    if (file.size > 2_000_000) return { ok: false, message: "El archivo pesa más de 2 MB. Divídelo en partes de hasta 1000 filas." };
    csv = await file.text();
    filename = file.name;
  }
  if (!csv) return { ok: false, message: "Elige el archivo CSV (en Excel: Archivo → Guardar como → CSV UTF-8)." };
  const dryRun = str(fd, "mode") !== "import";
  try {
    const result = await api<ImportPreview>("ventas", "/lead-imports", { method: "POST", body: { csv, dryRun, filename: filename || undefined }, timeoutMs: 60_000 });
    if (!dryRun) revalidatePath("/leads");
    return { ok: true, result, dryRun, filename };
  } catch (err) {
    return fail(err) as { ok: false; message: string };
  }
}

function nextStepOf(fd: FormData): { kind: string; dueAt: string; subject?: string | undefined } | undefined {
  const due = panamaInputToIso(str(fd, "nextAt"));
  if (!due) return undefined;
  return { kind: str(fd, "nextKind") || "llamada", dueAt: due, subject: opt(str(fd, "nextSubject")) };
}

/** Log a touch (and its next step) or schedule a task on a lead. */
export async function addActivityAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const leadId = str(fd, "leadId");
  if (!isUuid(leadId)) return { ok: false, message: "Referencia inválida: recarga la página." };
  const kind = str(fd, "kind") || "llamada";
  const body: Record<string, unknown> = { kind, outcome: opt(str(fd, "outcome")), notes: opt(str(fd, "notes")), subject: opt(str(fd, "subject")) };
  if (kind === "tarea") {
    const due = panamaInputToIso(str(fd, "nextAt"));
    if (!due) return { ok: false, message: "Indica la fecha de la tarea." };
    body["dueAt"] = due;
    body["subject"] = opt(str(fd, "nextSubject")) ?? body["subject"];
  } else {
    const next = nextStepOf(fd);
    // manual rule 2: no open opportunity without a next step
    if (!next && str(fd, "requireNext") === "1" && str(fd, "outcome") !== "no_interesado") return { ok: false, message: "Agenda el próximo paso con fecha (regla 2 del manual). Si ya no hay nada que hacer, márcalo como perdido." };
    if (next) body["next"] = next;
  }
  try {
    await api("ventas", `/leads/${leadId}/activities`, { method: "POST", body });
    revalidatePath(`/leads/${leadId}`);
    revalidatePath("/pendientes");
    return { ok: true, message: kind === "tarea" ? "Tarea agendada" : "Actividad registrada" };
  } catch (err) {
    return fail(err);
  }
}

export async function completeActivityAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  if (!isUuid(id)) return { ok: false, message: "Referencia inválida: recarga la página." };
  const next = nextStepOf(fd);
  try {
    await api("ventas", `/activities/${id}/complete`, { method: "POST", body: { outcome: opt(str(fd, "outcome")), notes: opt(str(fd, "notes")), ...(next ? { next } : {}) } });
    revalidatePath("/pendientes");
    const leadId = str(fd, "leadId");
    if (isUuid(leadId)) revalidatePath(`/leads/${leadId}`);
    return { ok: true, message: "Hecho" };
  } catch (err) {
    return fail(err);
  }
}

export async function rescheduleActivityAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  const due = panamaInputToIso(str(fd, "dueAt"));
  if (!isUuid(id) || !due) return { ok: false, message: "Indica la nueva fecha." };
  try {
    await api("ventas", `/activities/${id}`, { method: "PATCH", body: { dueAt: due } });
    revalidatePath("/pendientes");
    const leadId = str(fd, "leadId");
    if (isUuid(leadId)) revalidatePath(`/leads/${leadId}`);
    return { ok: true, message: "Reprogramada" };
  } catch (err) {
    return fail(err);
  }
}

export async function deleteActivityAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  if (!isUuid(id)) return { ok: false, message: "Referencia inválida: recarga la página." };
  try {
    await api("ventas", `/activities/${id}`, { method: "DELETE" });
    revalidatePath("/pendientes");
    const leadId = str(fd, "leadId");
    if (isUuid(leadId)) revalidatePath(`/leads/${leadId}`);
    return { ok: true, message: "Tarea eliminada" };
  } catch (err) {
    return fail(err);
  }
}

export async function setTeamProfileAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const ownerId = str(fd, "ownerId");
  const profile = str(fd, "profile");
  if (!ownerId) return { ok: false, message: "Referencia inválida: recarga la página." };
  try {
    await api("ventas", `/sales-team/${encodeURIComponent(ownerId)}`, { method: "PUT", body: { profile: profile || null } });
    revalidatePath("/tablero-comercial");
    return { ok: true, message: "Perfil guardado" };
  } catch (err) {
    return fail(err);
  }
}

// proposals
export interface ProposalLineDraft {
  kind: string;
  description: string;
  sku?: string | undefined;
  qty: string;
  unitCost: string;
  unitPrice: string;
  taxable: boolean;
}
export interface ProposalDraft {
  title: string;
  lines: ProposalLineDraft[];
  validDays?: number | undefined;
  paymentTerms?: string | undefined;
  deliveryTerms?: string | undefined;
  notes?: string | undefined;
}
export interface ProposalTotals {
  subtotal: string;
  tax: string;
  total: string;
  costTotal: string;
  marginPercent: string | null;
  lowMargin: boolean;
}

const cleanLines = (lines: ProposalLineDraft[]) =>
  lines
    .filter((l) => l.description.trim() !== "")
    .map((l) => ({ kind: l.kind, description: l.description.trim(), sku: l.sku?.trim() || undefined, qty: l.qty.trim() || "0", unitCost: l.unitCost.trim() || "0", unitPrice: l.unitPrice.trim() || "0", taxable: l.taxable }));

export async function previewProposalAction(lines: ProposalLineDraft[]): Promise<{ ok: true; totals: ProposalTotals } | { ok: false; message: string }> {
  const clean = cleanLines(lines);
  if (clean.length === 0) return { ok: false, message: "Agrega al menos una línea con descripción." };
  try {
    return { ok: true, totals: await api<ProposalTotals>("ventas", "/proposals/preview", { method: "POST", body: { lines: clean } }) };
  } catch (err) {
    return fail(err) as { ok: false; message: string };
  }
}

/** Creates (leadId) or updates (proposalId) a draft and opens it. */
export async function saveProposalAction(target: { leadId?: string | undefined; proposalId?: string | undefined }, draft: ProposalDraft): Promise<{ ok: false; message: string }> {
  const body = {
    title: draft.title.trim(),
    lines: cleanLines(draft.lines),
    validDays: draft.validDays,
    paymentTerms: draft.paymentTerms?.trim() || undefined,
    deliveryTerms: draft.deliveryTerms?.trim() || undefined,
    notes: draft.notes?.trim() || undefined,
  };
  if (body.title.length < 3) return { ok: false, message: "Escribe un título para la propuesta." };
  if (body.lines.length === 0) return { ok: false, message: "Agrega al menos una línea con descripción." };
  let id: string;
  try {
    if (target.proposalId && isUuid(target.proposalId)) {
      await api("ventas", `/proposals/${target.proposalId}`, { method: "PUT", body });
      id = target.proposalId;
    } else if (target.leadId && isUuid(target.leadId)) {
      id = (await api<{ id: string }>("ventas", `/leads/${target.leadId}/proposals`, { method: "POST", body })).id;
      revalidatePath(`/leads/${target.leadId}`);
    } else return { ok: false, message: "Referencia inválida: recarga la página." };
  } catch (err) {
    return fail(err) as { ok: false; message: string };
  }
  revalidatePath("/propuestas");
  redirect(`/propuestas/${id}`);
}

const PROPOSAL_DONE: Record<string, string> = {
  enviar_a_aprobacion: "Enviada a aprobación",
  aprobar: "Propuesta aprobada",
  devolver: "Devuelta al borrador",
  marcar_enviada: "PDF generado: descárgalo y envíalo al cliente",
  aceptar: "Marcada como aceptada",
  rechazar: "Marcada como rechazada",
  anular: "Propuesta anulada",
};

export async function proposalActAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  const action = str(fd, "action");
  if (!isUuid(id) || !PROPOSAL_DONE[action]) return { ok: false, message: "Referencia inválida: recarga la página." };
  try {
    await api("ventas", `/proposals/${id}/actions`, { method: "POST", body: { action, note: opt(str(fd, "note")) }, timeoutMs: 60_000 });
    revalidatePath(`/propuestas/${id}`);
    revalidatePath("/propuestas");
    return { ok: true, message: PROPOSAL_DONE[action] };
  } catch (err) {
    return fail(err);
  }
}

// renewals (clientes)
export async function createRenewalAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const accountId = str(fd, "accountId");
  if (!isUuid(accountId)) return { ok: false, message: "Elige el cliente." };
  const qty = Number(str(fd, "quantity"));
  const notice = Number(str(fd, "noticeDays"));
  try {
    await api("clientes", `/accounts/${accountId}/renewals`, {
      method: "POST",
      body: {
        kind: str(fd, "kind") || "otro",
        description: str(fd, "description"),
        vendor: opt(str(fd, "vendor")),
        reference: opt(str(fd, "reference")),
        quantity: qty > 0 ? qty : undefined,
        expiresOn: str(fd, "expiresOn"),
        noticeDays: notice > 0 ? notice : undefined,
        costAmount: opt(str(fd, "costAmount").replace(/[$,\s]/g, "")),
        priceAmount: opt(str(fd, "priceAmount").replace(/[$,\s]/g, "")),
        notes: opt(str(fd, "notes")),
      },
    });
    revalidatePath("/vencimientos");
    return { ok: true, message: "Vencimiento guardado" };
  } catch (err) {
    return fail(err);
  }
}

export async function renewalAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  const op = str(fd, "op");
  if (!isUuid(id)) return { ok: false, message: "Referencia inválida: recarga la página." };
  try {
    if (op === "contacted") await api("clientes", `/renewals/${id}`, { method: "PATCH", body: { contacted: true, ...(str(fd, "notes") ? { notes: str(fd, "notes") } : {}) } });
    else if (op === "renew") await api("clientes", `/renewals/${id}/renew`, { method: "POST", body: { expiresOn: str(fd, "expiresOn"), priceAmount: opt(str(fd, "priceAmount").replace(/[$,\s]/g, "")), note: opt(str(fd, "note")) } });
    else if (op === "close") await api("clientes", `/renewals/${id}/close`, { method: "POST", body: { status: str(fd, "status") || "no_renovar", note: str(fd, "note") } });
    else return { ok: false, message: "Acción desconocida." };
    revalidatePath("/vencimientos");
    return { ok: true, message: op === "contacted" ? "Llamada registrada" : op === "renew" ? "Renovado: se abrió el nuevo período" : "Cerrado" };
  } catch (err) {
    return fail(err);
  }
}

/** Plan C: Pablo allows (or stops) the AI agent answering this customer's WhatsApp questions. */
export async function agentPermissionAction(fd: FormData): Promise<void> {
  const id = str(fd, "id");
  if (!isUuid(id)) return;
  await api("notificaciones", `/agente/permisos/${id}`, { method: "POST", body: { allowed: str(fd, "allowed") === "true" } });
  revalidatePath(`/clientes/${id}`);
}

/** Pablo 17-12: the extra visit's list price, edited in the catalogue (a new price version from now). */
export async function setExtraVisitPriceAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const price = str(fd, "price").replace(",", ".");
  if (!/^\d{1,5}(\.\d{1,2})?$/.test(price)) return { ok: false, message: "Escribe el precio, por ejemplo 40.00." };
  try {
    await api("catalogo", "/addons/visita_adicional", { method: "PUT", body: { name: "Visita adicional en sitio", price: Number(price).toFixed(2), billing: "unico", active: true, pricing: "lista" } });
    revalidatePath("/catalogo");
    return { ok: true, message: "Precio guardado" };
  } catch (err) {
    return fail(err);
  }
}
