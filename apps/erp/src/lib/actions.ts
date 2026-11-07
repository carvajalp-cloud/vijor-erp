"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { ApiError, api } from "@/lib/api";

export type ActionResult = { ok: true; message?: string } | { ok: false; message: string };

function fail(err: unknown): ActionResult {
  if (err instanceof ApiError) return { ok: false, message: err.errors[0] ? `${err.errors[0].path}: ${err.errors[0].message}` : err.message };
  return { ok: false, message: err instanceof Error ? err.message : "error" };
}
const str = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v.trim() : "";
};
const opt = (s: string) => (s ? s : undefined);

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
export async function resendContractAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  try {
    await api("ventas", `/contracts/${id}/resend`, { method: "POST" });
    return { ok: true, message: "Enlace de firma reenviado" };
  } catch (err) {
    return fail(err);
  }
}

export async function cancelContractAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "id");
  const accountId = str(fd, "accountId");
  try {
    const r = await api<{ withinGuarantee: boolean }>("clientes", `/contracts/${id}/cancel`, { method: "POST", body: { reason: opt(str(fd, "reason")) } });
    revalidatePath(`/clientes/${accountId}`);
    return { ok: true, message: r.withinGuarantee ? "Cancelado dentro de la garantía: se acreditará el primer mes" : "Cancelación registrada al fin del período" };
  } catch (err) {
    return fail(err);
  }
}

// ── agenda / catalogue ──────────────────────────────────────────────────────
export async function blockAgendaAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  try {
    const r = await api<{ blocked: number }>("mesa", "/agenda/blocks", { method: "POST", body: { from: new Date(str(fd, "from")).toISOString(), to: new Date(str(fd, "to")).toISOString(), note: opt(str(fd, "note")) } });
    revalidatePath("/agenda");
    return { ok: true, message: `${r.blocked} horario(s) bloqueado(s)` };
  } catch (err) {
    return fail(err);
  }
}

export async function setFlagAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  try {
    await api("catalogo", `/flags/${str(fd, "key")}`, { method: "PUT", body: { implemented: str(fd, "implemented") === "true" } });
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

function isRedirect(err: unknown): boolean {
  return typeof err === "object" && err !== null && "digest" in err && String((err as { digest?: unknown }).digest).startsWith("NEXT_REDIRECT");
}
