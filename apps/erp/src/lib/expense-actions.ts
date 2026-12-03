"use server";

import { revalidatePath } from "next/cache";

import { ApiError, api, apiUpload } from "@/lib/api";

export type ExpenseResult = { ok: true; id: string; status: string; detail: string | null; photoError?: string } | { ok: false; message: string };

const MONEY_RE = /^\d{1,9}(\.\d{1,2})?$/;
const PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);
const MAX_PHOTO = 4 * 1024 * 1024;

const s = (fd: FormData, k: string): string => {
  const v = fd.get(k);
  return typeof v === "string" ? v.trim() : "";
};

function message(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 401) return "Tu sesión venció. Sal y vuelve a entrar.";
    if (err.status === 403) return "Tu usuario no tiene permiso para registrar gastos.";
    // contabilidad answers in Spanish: the problem detail (or the first field message)
    return err.errors[0]?.message && err.errors[0].code !== "datos_invalidos" ? err.errors[0].message : err.message;
  }
  return "No se pudo guardar el gasto. Intenta de nuevo.";
}

/** «Nuevo gasto»: the purchase (contabilidad posts the entry) and then the photo of the invoice, if any. */
export async function createExpenseAction(fd: FormData): Promise<ExpenseResult> {
  const total = s(fd, "total").replace(",", ".");
  const itbms = (s(fd, "itbms") || "0").replace(",", ".");
  if (!MONEY_RE.test(total) || Number(total) <= 0) return { ok: false, message: "Escribe el total pagado (por ejemplo 214.00)." };
  if (!MONEY_RE.test(itbms)) return { ok: false, message: "El ITBMS no es un importe válido." };
  if (Number(itbms) > Number(total)) return { ok: false, message: "El ITBMS no puede ser mayor que el total." };
  if (s(fd, "supplierName").length < 2) return { ok: false, message: "Escribe el proveedor." };
  if (s(fd, "description").length < 2) return { ok: false, message: "Escribe qué compraste." };
  if (!s(fd, "category")) return { ok: false, message: "Elige la categoría." };
  if (!s(fd, "paidWith")) return { ok: false, message: "Elige con qué pagaste." };
  const photo = fd.get("photo");
  const file = photo instanceof File && photo.size > 0 ? photo : null;
  if (file && !PHOTO_TYPES.has(file.type)) return { ok: false, message: "La foto debe ser JPG, PNG, WebP o un PDF." };
  if (file && file.size > MAX_PHOTO) return { ok: false, message: "La foto es demasiado grande (máximo 4 MB)." };
  let created: { id: string; status: string; detail: string | null };
  try {
    created = await api("contabilidad", "/expenses", {
      method: "POST",
      body: {
        date: s(fd, "date"),
        supplierName: s(fd, "supplierName"),
        ...(s(fd, "supplierRuc") ? { supplierRuc: s(fd, "supplierRuc") } : {}),
        ...(s(fd, "supplierDv") ? { supplierDv: s(fd, "supplierDv") } : {}),
        ...(s(fd, "documentNumber") ? { documentNumber: s(fd, "documentNumber") } : {}),
        description: s(fd, "description"),
        category: s(fd, "category"),
        paidWith: s(fd, "paidWith"),
        total: Number(total).toFixed(2),
        itbms: Number(itbms).toFixed(2),
      },
    });
  } catch (err) {
    return { ok: false, message: message(err) };
  }
  let photoError: string | undefined;
  if (file) {
    try {
      await apiUpload("contabilidad", `/expenses/${created.id}/receipt`, file, file.type);
    } catch (err) {
      photoError = message(err);
    }
  }
  revalidatePath("/contabilidad/gastos");
  return { ok: true, id: created.id, status: created.status, detail: created.detail, ...(photoError ? { photoError } : {}) };
}
