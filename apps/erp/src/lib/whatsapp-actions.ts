"use server";

import { revalidatePath } from "next/cache";

import { api } from "@/lib/api";
import { isUuid } from "@/lib/params";

/** Pablo's rule: an admin authorizes (it leaves) or discards (it never leaves) a held WhatsApp first contact. */
export async function heldWhatsappAction(id: string, decision: "autorizar" | "descartar"): Promise<{ ok: boolean; message?: string }> {
  if (!isUuid(id)) return { ok: false, message: "Mensaje inválido" };
  try {
    await api("notificaciones", `/whatsapp/retenidos/${id}/${decision}`, { method: "POST" });
    revalidatePath("/mensajes");
    return { ok: true };
  } catch {
    return { ok: false, message: "No se pudo; quizá ya se decidió. Recarga la página" };
  }
}
