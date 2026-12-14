"use server";

import { revalidatePath } from "next/cache";

import { ApiError, api } from "@/lib/api";
import { isUuid } from "@/lib/params";

type Fail = { ok: false; message: string };
type Done = { ok: true } | Fail;

const CODES: Record<string, string> = {
  email_taken: "Ese correo ya es de otro técnico.",
  technician_unknown: "Ese técnico ya no existe: recarga la página.",
};

function failOf(err: unknown): Fail {
  if (err instanceof ApiError) {
    const first = err.errors[0];
    if (err.status === 401) return { ok: false, message: "Tu sesión venció. Sal y vuelve a entrar." };
    if (first?.code && CODES[first.code]) return { ok: false, message: CODES[first.code]! };
    if (first) return { ok: false, message: first.message };
  }
  return { ok: false, message: "No se pudo guardar. Intenta de nuevo." };
}

function done(): Done {
  revalidatePath("/equipo");
  return { ok: true };
}

/** The técnico app lets in a person whose login e-mail matches an active technician. */
export async function createTechnicianAction(name: string, email: string): Promise<Done> {
  try {
    await api("mesa", "/technicians", { method: "POST", body: { name: name.trim(), email: email.trim().toLowerCase() } });
    return done();
  } catch (err) {
    return failOf(err);
  }
}

export async function updateTechnicianAction(id: string, body: { name?: string; email?: string | null; active?: boolean }): Promise<Done> {
  if (!isUuid(id)) return { ok: false, message: "Referencia inválida: recarga la página." };
  try {
    await api("mesa", `/technicians/${id}`, { method: "PUT", body });
    return done();
  } catch (err) {
    return failOf(err);
  }
}

export type SellerProfile = "vendedora" | "supervisora" | "direccion" | null;

/** A salesperson appears here the first time they use the ERP; the admin sets the profile, commission and phone. */
export async function updateSellerAction(
  ownerId: string,
  body: { profile: SellerProfile; active: boolean; commissionEligible: boolean; phone: string | null },
): Promise<Done> {
  try {
    const id = encodeURIComponent(ownerId);
    await api("ventas", `/sales-team/${id}`, { method: "PUT", body: { profile: body.profile, active: body.active } });
    await api("ventas", `/admin/sales-team/${id}/profile`, { method: "PUT", body: { commissionEligible: body.commissionEligible, phone: body.phone } });
    return done();
  } catch (err) {
    return failOf(err);
  }
}
