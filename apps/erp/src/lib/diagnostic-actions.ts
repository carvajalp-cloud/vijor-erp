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

/** Phase O3: mint the lead's link and send it from Vijor's WhatsApp (first contacts wait for Pablo in Mensajes). */
export async function sendDiagnosticWhatsappAction(leadId: string, phone: string, name: string): Promise<{ ok: true; held: boolean } | { ok: false; message: string }> {
  if (!isUuid(leadId)) return { ok: false, message: "Lead inválido" };
  const link = await diagnosticLinkAction(leadId);
  if (!link.ok) return link;
  try {
    const r = await api<{ messageId: string; needsApproval: boolean }>("notificaciones", "/whatsapp/enviar", {
      method: "POST",
      body: JSON.stringify({ to: phone, templateCode: "autodiagnostico_enlace", variables: { name, link: link.url }, leadId }),
    });
    return { ok: true, held: r.needsApproval };
  } catch {
    return { ok: false, message: "No se pudo enviar por WhatsApp; intenta de nuevo o copia el enlace" };
  }
}
