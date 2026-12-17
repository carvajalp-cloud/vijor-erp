"use server";

import { revalidatePath } from "next/cache";

import { ApiError, apiUpload } from "@/lib/api";
import { isUuid } from "@/lib/params";

const MAX_BYTES = 4 * 1024 * 1024;

/** Phase 14: attach the free-scan report (PDF ≤ 4 MB) to the lead; ventas moves the funnel to «Escaneo gratis». */
export async function uploadScanAction(leadId: string, fd: FormData): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!isUuid(leadId)) return { ok: false, message: "Lead inválido" };
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, message: "Elige el informe en PDF." };
  if (file.type !== "application/pdf") return { ok: false, message: "El informe debe ser un PDF." };
  if (file.size > MAX_BYTES) return { ok: false, message: "El informe es demasiado grande (máximo 4 MB)." };
  try {
    await apiUpload("ventas", `/leads/${leadId}/escaneos`, file, "application/pdf");
  } catch (err) {
    return { ok: false, message: err instanceof ApiError ? err.message : "No se pudo subir; intenta de nuevo." };
  }
  revalidatePath(`/leads/${leadId}`);
  return { ok: true };
}
