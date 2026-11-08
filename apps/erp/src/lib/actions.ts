"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { ApiError, api, apiResult } from "@/lib/api";
import {
  BILLING_UNAVAILABLE,
  NO_CONTROL,
  REPORTES_UNAVAILABLE,
  RMM_REQUIRED,
  billingLock,
  graphLock,
  isBillingFlag,
  isGraphDependentFlag,
  isMfaFlag,
  isNoControlFlag,
  isReportFlag,
  isRmmDependentFlag,
  mfaLock,
  reportLock,
} from "@/lib/flags";
import { CONTRACT_EXIT, LINK_STATE, dateTime, dayLabel, dueDateOf, extraQuoteLabel, periodLabel } from "@/lib/format";
import { isUuid, qs } from "@/lib/params";
import type {
  AgentView,
  BackupCheckResult,
  ClientesStatus,
  DevAlertResult,
  DeviceCountRunResult,
  EquipmentView,
  MonitoreoStatus,
  PreventiveRunResult,
  ProbeRunResult,
  ScheduleVisitResult,
  SweepResult,
  FacturacionStatus,
  M365ChangeResult,
  NotificacionesStatus,
  ReportesStatus,
  TerminationPreview,
  TicketDetail,
} from "@/lib/types";
import { M365_ERROR } from "@/lib/types";

export type ActionResult = { ok: true; message?: string } | { ok: false; message: string };

/** Machine codes of CONTRACT §4.0: their `message` is a Spanish detail written for the user. */
const DOMAIN_CODES: ReadonlySet<string> = new Set([
  "already_done", "checkin_required", "dependency_pending", "visit_closed", "ticket_closed", "invalid_transition", "idempotency_key_reused",
  "no_customer_channel", "sin_cupo", "slot_not_free", "fuera_de_cobertura", "sin_contrato_activo", "sin_cuenta", "account_not_synced",
  "duplicate_serial", "monitor_exists", "rmm_client_taken", "email_taken", "holiday_exists", "site_not_in_account", "invalid_target",
  "technician_unknown", "account_unknown", "not_your_visit", "not_technician", "forbidden_field", "dev_only", "payload_too_large",
  "unsupported_media_type", "storage_unavailable", "session_expired",
  // A1 (§5.9)
  "security_exists", "security_unknown", "security_open", "security_closed", "use_security_endpoint", "known_at_invalid", "incident_unknown",
  // Phase 4: facturacion (§7.1) and the clientes cancellation (§7.2.2)
  "sin_medio_pago", "factura_sin_saldo", "cobro_en_curso", "monto_invalido", "no_rechazada", "sin_suspension", "pasarela_no_disponible",
  "consentimiento_requerido", "enlace_vencido", "modo_real", "sin_terminos", "retencion_invalida", "sin_aviso", "facturacion_desactivada",
  "fecha_no_aplica", "fecha_requerida", "fecha_invalida", "fecha_pasada", "fecha_posterior_vencimiento", "solo_admin", "motivo_requerido",
  // Phase 6: contabilidad (§5.1) and mercadeo (§5.2)
  "codigo_existe", "cuenta_usada", "cuenta_asignada", "cuenta_inactiva", "ya_revertido", "es_reverso", "sin_periodo_abierto", "no_pendiente",
  "periodo_en_curso", "documentos_pendientes", "datos_en_camino", "ya_cerrado", "ya_abierto", "solo_desarrollo", "periodo_invalido",
  "rango_invalido", "rol_sin_cuenta", "datos_invalidos", "no_encontrado", "campana_no_editable", "marcador_desconocido", "sin_mensaje",
  "no_aprobada", "mercadeo_desactivado", "ya_terminada", "evidencia_requerida", "plantilla_requerida", "no_activa", "canal_no_incluido",
  "asunto_requerido", "mensaje_largo", "direccion_invalida",
]);

/**
 * ventas answers Phase-2 style (`path` + Spanish `message`, no code) for these A1 paths (§3.9): the message is written
 * for the user, so it is shown without the path.
 */
const SPANISH_PATHS: ReadonlySet<string> = new Set(["channel", "contract", "signerIdNumber"]);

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

// ── leads ───────────────────────────────────────────────────────────────────
export async function createLeadAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  try {
    const users = Number(str(fd, "users"));
    const r = await api<{ id: string }>("ventas", "/leads/manual", {
      method: "POST",
      body: { name: str(fd, "name"), company: opt(str(fd, "company")), phone: opt(str(fd, "phone")), email: opt(str(fd, "email")), need: str(fd, "need") || "otros", source: str(fd, "source") || "manual", message: opt(str(fd, "message")), users: users > 0 ? users : undefined },
    });
    revalidatePath("/leads");
    redirect(`/leads/${r.id}`);
  } catch (err) {
    if (isRedirect(err)) throw err;
    return fail(err);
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
  includeInstallation: boolean;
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
    return { ok: true, message: "Cuenta reactivada: la mesa de ayuda y el monitoreo vuelven a atenderla." };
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
  // A1 §0.4: a promise without its control is never published (switching it OFF always works)
  if (implemented && isNoControlFlag(key)) return { ok: false, message: `${NO_CONTROL}.` };
  try {
    // Phase 7 (§0.4, §13.4): mfa_cuentas also needs its prerequisites (portal MFA + real Graph), after the no-control check
    if (implemented && isMfaFlag(key)) {
      const status = await apiResult<ClientesStatus>("clientes", "/status");
      const locked = mfaLock(key, status.ok ? status.data : null);
      if (locked) return { ok: false, message: `${locked}.` };
    }
    // N35: an RMM-dependent promise is never switched ON while monitoreo is not connected to a real Tactical RMM
    if (implemented && isRmmDependentFlag(key)) {
      const status = await apiResult<MonitoreoStatus>("monitoreo", "/status");
      if (!status.ok) return { ok: false, message: `${RMM_REQUIRED}: no pudimos confirmar el modo del monitoreo.` };
      if (status.data.mode !== "real") return { ok: false, message: `${RMM_REQUIRED}: el monitoreo sigue en modo simulado.` };
    }
    // Phase 4 (§10.1, §17 B5): a billing promise is switched ON outside dev/test only with the real modes behind it
    if (implemented && isBillingFlag(key)) {
      const status = await apiResult<FacturacionStatus>("facturacion", "/status");
      const locked = billingLock(key, status.ok ? status.data : null);
      if (locked) return { ok: false, message: locked === BILLING_UNAVAILABLE ? `${BILLING_UNAVAILABLE}: no pudimos confirmar el modo de la facturación.` : `${locked}.` };
    }
    // Phase 5 (§0.4, §12.2): Microsoft 365 administrado needs the real Graph (and, outside dev/test, portal MFA)
    if (implemented && isGraphDependentFlag(key)) {
      const status = await apiResult<ClientesStatus>("clientes", "/status");
      const locked = graphLock(key, status.ok ? status.data : null);
      if (locked) return { ok: false, message: `${locked}.` };
    }
    // Phase 5 (§0.4, §19 M2): the monthly report needs reportes on with storage, and real WhatsApp, e-mail and RMM
    if (implemented && isReportFlag(key)) {
      const [reportes, notificaciones, monitoreo] = await Promise.all([
        apiResult<ReportesStatus>("reportes", "/status"),
        apiResult<NotificacionesStatus>("notificaciones", "/status"),
        apiResult<MonitoreoStatus>("monitoreo", "/status"),
      ]);
      const locked = reportLock(key, {
        reportes: reportes.ok ? reportes.data : null,
        notificaciones: notificaciones.ok ? notificaciones.data : null,
        monitoreo: monitoreo.ok ? monitoreo.data : null,
      });
      if (locked) {
        return { ok: false, message: locked === REPORTES_UNAVAILABLE ? `${REPORTES_UNAVAILABLE}: no pudimos confirmar el estado de los reportes.` : `${locked}.` };
      }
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
      body: { siteId: opt(str(fd, "siteId")), address: opt(str(fd, "address")), wantedAt: panamaInputToIso(str(fd, "wantedAt")), customerRequested: checked(fd, "customerRequested") },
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

// ── monitoreo (CONTRACT §9.3 /monitoreo, F8–F12) ────────────────────────────
function revalidateMonitoreo(): void {
  revalidatePath("/monitoreo");
}

export async function createLinkMonitorAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const accountId = str(fd, "accountId");
  const siteId = str(fd, "siteId");
  if (!isUuid(accountId)) return BAD_ID;
  if (!isUuid(siteId)) return { ok: false, message: "Elige la sede del enlace." };
  try {
    await api("monitoreo", "/link-monitors", {
      method: "POST",
      body: {
        accountId,
        siteId,
        target: str(fd, "target"),
        method: str(fd, "method") === "tcp" ? "tcp" : "http",
        carrierName: opt(str(fd, "carrierName")),
        carrierEmail: opt(str(fd, "carrierEmail")),
        carrierPhone: opt(str(fd, "carrierPhone")),
        circuitId: opt(str(fd, "circuitId")),
        carrierAccountRef: opt(str(fd, "carrierAccountRef")),
      },
    });
    revalidateMonitoreo();
    return { ok: true, message: "Monitor guardado" };
  } catch (err) {
    return fail(err);
  }
}

/** Per-row edit of a link monitor: target and active (a target change keeps the counters and the open incident). */
export async function updateLinkMonitorAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  if (!isUuid(id)) return BAD_ID;
  try {
    const target = str(fd, "target");
    // the account reference is in the edit form only: clearing it sends null (A1, linkMonitorPatch)
    const accountRef = fd.has("carrierAccountRef") ? { carrierAccountRef: str(fd, "carrierAccountRef") || null } : {};
    await api("monitoreo", `/link-monitors/${id}`, { method: "PATCH", body: { ...(target ? { target } : {}), ...accountRef, active: checked(fd, "active") } });
    revalidateMonitoreo();
    return { ok: true, message: "Monitor guardado" };
  } catch (err) {
    return fail(err);
  }
}

/** A1 (D30): the carrier's claim number on a link incident ("Reclamo del operador"); empty clears it. */
export async function saveCarrierClaimAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  if (!isUuid(id)) return BAD_ID;
  const n = str(fd, "carrierClaimNumber");
  if (n.length > 80) return { ok: false, message: "El número de reclamo admite hasta 80 caracteres." };
  try {
    await api("monitoreo", `/link-incidents/${id}`, { method: "PATCH", body: { carrierClaimNumber: n || null } });
    revalidateMonitoreo();
    const ticketId = str(fd, "ticketId");
    if (isUuid(ticketId)) revalidatePath(`/tickets/${ticketId}`);
    return { ok: true, message: "Número de reclamo guardado" };
  } catch (err) {
    return fail(err);
  }
}

export async function deactivateLinkMonitorAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  if (!isUuid(id)) return BAD_ID;
  try {
    await api("monitoreo", `/link-monitors/${id}`, { method: "DELETE" });
    revalidateMonitoreo();
    return { ok: true, message: "Monitor desactivado" };
  } catch (err) {
    return fail(err);
  }
}

/** The "Se factura" toggle of an agent (N15: workstations count by default, servers only when switched on here). */
export async function setAgentBillingAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  if (!isUuid(id)) return BAD_ID;
  try {
    await api("monitoreo", `/agents/${id}`, { method: "PATCH", body: { countedForBilling: str(fd, "countedForBilling") === "true" } });
    revalidateMonitoreo();
    return { ok: true, message: "Equipo guardado" };
  } catch (err) {
    return fail(err);
  }
}

const DAY_MS = 86_400_000;
const pick = <T extends string>(v: string, allowed: readonly T[], fallback: T): T => allowed.find((a) => a === v) ?? fallback;

/** Dev panel of /monitoreo (only shown when monitoreo `/status.devTools`; the endpoints refuse outside dev/test, C8). */
export async function simulateAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const kind = str(fd, "kind");
  try {
    let message = "Simulación enviada";
    switch (kind) {
      case "agents": {
        const accountId = str(fd, "accountId");
        if (!isUuid(accountId)) return { ok: false, message: "Elige un cliente arriba." };
        const hostnames = [...new Set(str(fd, "hostnames").split(/[\n,;]+/).map((h) => h.trim()).filter(Boolean))];
        if (hostnames.length === 0) return { ok: false, message: "Escribe al menos un nombre de equipo." };
        if (hostnames.length > 100) return { ok: false, message: "Máximo 100 equipos por simulación." };
        const monitoringType = pick(str(fd, "monitoringType"), ["workstation", "server"], "workstation");
        const agents = await api<AgentView[]>("monitoreo", "/dev/rmm/agents", {
          method: "POST",
          body: { accountId, agents: hostnames.map((hostname) => ({ hostname, monitoringType })) },
        });
        message = `Simulación enviada: ${agents.length} equipo(s)`;
        break;
      }
      case "alert": {
        const agentId = str(fd, "agentId");
        if (!isUuid(agentId)) return { ok: false, message: "Elige un equipo." };
        const r = await api<DevAlertResult>("monitoreo", "/dev/rmm/alerts", {
          method: "POST",
          body: {
            agentId,
            severity: pick(str(fd, "severity"), ["critical", "warning", "info"], "critical"),
            kind: pick(str(fd, "alertKind"), ["availability", "check", "task", "custom"], "check"),
            message: str(fd, "message"),
          },
        });
        message = r.ticketId ? "Simulación enviada: la alerta abrió un ticket" : "Simulación enviada";
        break;
      }
      case "resolve": {
        const alertId = str(fd, "alertId");
        if (!alertId) return { ok: false, message: "Elige una alerta abierta." };
        const r = await api<DevAlertResult>("monitoreo", `/dev/rmm/alerts/${encodeURIComponent(alertId)}/resolve`, { method: "POST" });
        message = r.duplicate ? "Simulación enviada: la alerta ya estaba resuelta" : "Simulación enviada: alerta resuelta";
        break;
      }
      case "backup": {
        const agentId = str(fd, "agentId");
        if (!isUuid(agentId)) return { ok: false, message: "Elige un equipo." };
        const ok = str(fd, "ok") === "true";
        await api("monitoreo", "/dev/rmm/backups", {
          method: "POST",
          body: {
            agentId,
            ok,
            // a failure pretends the last good backup is 3 days old (older than RMM_BACKUP_MAX_AGE_HOURS)
            lastOkAt: new Date(ok ? Date.now() : Date.now() - 3 * DAY_MS).toISOString(),
            detail: opt(str(fd, "detail")),
          },
        });
        message = ok ? "Simulación enviada: respaldo correcto" : "Simulación enviada: respaldo fallido (corre «Revisar respaldos» para abrir el ticket)";
        break;
      }
      case "link": {
        const id = str(fd, "monitorId");
        if (!isUuid(id)) return { ok: false, message: "Elige un monitor de enlace." };
        const status = pick(str(fd, "status"), ["down", "up"], "down");
        const r = await api<ProbeRunResult>("monitoreo", `/dev/links/${id}/force`, { method: "POST", body: { status } });
        // one result per synthetic probe (as many as the thresholds need, none when the link already holds that
        // state): only the step that crosses the threshold carries the transition, normally the last one
        const steps = r.results.filter((x) => x.monitorId === id);
        const transition = steps.filter((x) => x.transition !== null).at(-1)?.transition ?? null;
        const final = steps.at(-1)?.status;
        message =
          transition === "down"
            ? "Simulación enviada: enlace caído"
            : transition === "up"
              ? "Simulación enviada: enlace arriba"
              : final === undefined
                ? "Simulación enviada: el enlace ya estaba así"
                : `Simulación enviada: el enlace quedó «${LINK_STATE[final] ?? final}»`;
        break;
      }
      default:
        return { ok: false, message: "Simulación desconocida" };
    }
    revalidateMonitoreo();
    revalidatePath("/tickets");
    return { ok: true, message };
  } catch (err) {
    return fail(err);
  }
}

/**
 * monitoreo answers `skipped` instead of results when another run holds the job's lock (a manual backup check first
 * waits up to 5 s for it): nothing ran this time, so the result must not read as "0 revisados".
 */
const BACKUPS_BUSY: ActionResult = { ok: false, message: "Ya había una revisión de respaldos en curso; inténtalo de nuevo en unos segundos." };
const PROBE_BUSY: ActionResult = { ok: false, message: "Ya había un sondeo de enlaces en curso; inténtalo de nuevo en unos segundos." };

/**
 * "Sondear enlaces" (F11.2): without a monitor monitoreo probes only the active monitors whose interval elapsed (the
 * automatic pass already keeps them current, so 0 is the usual answer); with `monitorId` that one is always probed.
 */
function probeDetail(r: ProbeRunResult, monitorId: string): string {
  if (monitorId) {
    const one = r.results.find((x) => x.monitorId === monitorId);
    if (!one) return "ese monitor no se sondeó: está inactivo o su cliente ya no está activo";
    if (one.outcome === "skipped") {
      return r.controlOk ? `el resultado del sondeo no se registró${one.error ? ` (${one.error})` : ""}` : "el destino de control no respondió: el enlace no se sondeó";
    }
    const change = one.transition === "down" ? " · se marcó caído" : one.transition === "up" ? " · se marcó recuperado" : "";
    return `enlace sondeado: ${LINK_STATE[one.status] ?? one.status}${change}${one.error ? ` · ${one.error}` : ""}`;
  }
  if (r.probed === 0) return "ningún monitor pendiente: cada uno se sondea solo según su intervalo (elige uno para sondearlo ahora)";
  return `${r.probed} enlace(s) sondeado(s)${r.controlOk ? "" : " · el destino de control no respondió: no se marcó ningún enlace"}`;
}

/** Admin buttons: monitoreo jobs (device count, backup check, link probe) and mesa jobs (preventive visits, SLA sweep). */
export async function runJobAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const job = str(fd, "job");
  try {
    let detail: string;
    switch (job) {
      case "device-count": {
        const r = await api<DeviceCountRunResult>("monitoreo", "/jobs/device-count", { method: "POST", body: { period: opt(str(fd, "period")) } });
        detail = `${periodLabel(r.period)}: ${r.accounts.length} cuenta(s) contada(s), ${r.accounts.filter((a) => a.emitted).length} con cambios`;
        break;
      }
      case "backup-check": {
        const r = await api<BackupCheckResult>("monitoreo", "/jobs/backup-check", { method: "POST" });
        if (r.skipped === "busy") return BACKUPS_BUSY;
        // `already_done` belongs to the daily run only (a manual check never claims the day): never a false zero either
        if (r.skipped) return { ok: false, message: "La revisión de respaldos de hoy ya corrió; esta vez no se revisó nada." };
        detail = `${r.checked} respaldo(s) revisado(s), ${r.failing} con falla`;
        break;
      }
      case "link-probe": {
        const monitorId = str(fd, "monitorId");
        if (monitorId && !isUuid(monitorId)) return { ok: false, message: "Referencia inválida: recarga la página e intenta de nuevo." };
        const r = await api<ProbeRunResult>("monitoreo", "/jobs/link-probe", { method: "POST", body: monitorId ? { monitorId } : {} });
        if (r.skipped) return PROBE_BUSY;
        detail = probeDetail(r, monitorId);
        break;
      }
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
    revalidateMonitoreo();
    revalidatePath("/tickets");
    revalidatePath("/");
    return { ok: true, message: `Proceso ejecutado · ${detail}` };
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
