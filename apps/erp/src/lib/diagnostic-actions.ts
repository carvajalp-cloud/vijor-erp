"use server";

import { ApiError, api } from "@/lib/api";
import { isUuid } from "@/lib/params";

/** Phase O3: a signed self-diagnosis link for the lead (ventas mints it; valid 14 days). */
export async function diagnosticLinkAction(leadId: string): Promise<{ ok: true; url: string } | { ok: false; message: string }> {
  if (!isUuid(leadId)) return { ok: false, message: "Lead inválido" };
  try {
    const r = await api<{ url: string; expiresAt: string }>("ventas", `/leads/${leadId}/diagnostico-enlace`, { method: "POST" });
    return { ok: true, url: r.url };
  } catch (err) {
    if (err instanceof ApiError && err.status === 503) return { ok: false, message: "El autodiagnóstico todavía no está encendido" };
    return { ok: false, message: "No se pudo crear el enlace; intenta de nuevo" };
  }
}
