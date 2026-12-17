"use server";

import { revalidatePath } from "next/cache";

import { ApiError, api } from "@/lib/api";
import { isUuid } from "@/lib/params";

/**
 * A4 (Phase 9): server actions of the 2027 services proposal. The ERP only sends what the salesperson chose; ventas
 * prices, decides whether Pablo must approve, renders the PDF and sends the link.
 */
export interface ServicesDraft {
  /** Phase 14: servers per plan (alone = «solo servidores») */
  servers?: { plan: string; qty: number }[] | undefined;
  preset?: "vigilado" | "negocio_seguro" | "siempre_abierto" | undefined;
  services?: string[] | undefined;
  sites: number;
  users: number;
  usesOwnInternet: boolean;
  internetLinks?: { site: number; role: "principal" | "segundo"; carrierCode: string; carrierCost: string; dedicated?: boolean | undefined }[] | undefined;
  ownSecondLink?: { description: string } | undefined;
  equipment?: { description: string; qty: number; unitCost: string; unitPrice: string }[] | undefined;
  /** O2: Microsoft 365 licences, monthly */
  licenses?: { description: string; qty: number; unitCost: string; unitPrice: string }[] | undefined;
  installationPrice?: string | undefined;
  /** A5: installation paid once (1) or in 3 monthly instalments without surcharge */
  nrcInstallments?: 1 | 3 | undefined;
  discounts?: { block: "nrc" | "mrc"; amount: string; reason: string }[] | undefined;
}

interface Block {
  subtotal: string;
  discount: string;
  taxable: string;
  itbms: string;
  total: string;
}
export interface ServicesPreview {
  lines: { code: string; description: string; chargeType: "nrc" | "mrc"; qty: number; unitPrice: string; lineTotal: string }[];
  nrc: Block;
  mrc: Block;
  firstPayment: { nrc: string; mrc: string; total: string };
  contractValue12m: { nrc: string; mrcMonthly: string; months: number; total: string };
  needsApproval: boolean;
  approvalReasons: ("descuento" | "equipos" | "instalacion_rebajada")[];
  /** admin only */
  margin?: { mrcMonthly: string; nrc: string; mrcCost: string; nrcCost: string } | undefined;
}

type Fail = { ok: false; message: string };
const failOf = (err: unknown): Fail => {
  if (err instanceof ApiError) {
    const first = err.errors[0];
    // ventas' domain codes carry a Spanish message; Zod issues keep their field path
    if (first?.code) return { ok: false, message: first.message };
    if (err.status === 401) return { ok: false, message: "Tu sesión venció. Sal y vuelve a entrar." };
    if (first) return { ok: false, message: `${first.path}: ${first.message}` };
    return { ok: false, message: err.message };
  }
  return { ok: false, message: "No se pudo completar. Intenta de nuevo." };
};

const clean = (d: ServicesDraft): ServicesDraft => ({
  ...d,
  equipment: d.equipment?.filter((e) => e.description.trim()).map((e) => ({ ...e, description: e.description.trim() })),
  licenses: d.licenses?.filter((e) => e.description.trim()).map((e) => ({ ...e, description: e.description.trim() })),
  discounts: d.discounts?.filter((x) => Number(x.amount) > 0),
  installationPrice: d.installationPrice?.trim() || undefined,
  ownSecondLink: d.ownSecondLink?.description.trim() ? { description: d.ownSecondLink.description.trim() } : undefined,
});

export async function previewServicesAction(draft: ServicesDraft): Promise<{ ok: true; preview: ServicesPreview } | Fail> {
  try {
    return { ok: true, preview: await api<ServicesPreview>("ventas", "/service-proposals/preview", { method: "POST", body: clean(draft) }) };
  } catch (err) {
    return failOf(err);
  }
}

/**
 * Step 3's buttons: saves the proposal and then, by `how`, sends it by WhatsApp or e-mail, only saves it for the PDF,
 * or leaves it waiting for Pablo (ventas decides: a proposal that needs approval cannot be sent).
 */
export async function saveServicesAction(leadId: string, draft: ServicesDraft, how: "whatsapp" | "email" | "pdf" | "aprobar"): Promise<{ ok: true; id: string; status: string } | Fail> {
  if (!isUuid(leadId)) return { ok: false, message: "Referencia inválida: recarga la página." };
  try {
    const saved = await api<{ id: string; status: string }>("ventas", `/leads/${leadId}/service-proposals`, { method: "POST", body: clean(draft) });
    let status = saved.status;
    if ((how === "whatsapp" || how === "email") && saved.status === "aprobada") {
      status = (await api<{ status: string }>("ventas", `/service-proposals/${saved.id}/send`, { method: "POST", body: { channel: how }, timeoutMs: 60_000 })).status;
    }
    revalidatePath(`/leads/${leadId}`);
    return { ok: true, id: saved.id, status };
  } catch (err) {
    return failOf(err);
  }
}

export async function sendServicesAction(id: string, channel: "whatsapp" | "email"): Promise<{ ok: true } | Fail> {
  if (!isUuid(id)) return { ok: false, message: "Referencia inválida: recarga la página." };
  try {
    await api("ventas", `/service-proposals/${id}/send`, { method: "POST", body: { channel }, timeoutMs: 60_000 });
    revalidatePath(`/servicios/${id}`);
    return { ok: true };
  } catch (err) {
    return failOf(err);
  }
}

export async function actServicesAction(id: string, action: "aprobar" | "devolver" | "anular", note?: string): Promise<{ ok: true } | Fail> {
  if (!isUuid(id)) return { ok: false, message: "Referencia inválida: recarga la página." };
  if (action === "devolver" && !note?.trim()) return { ok: false, message: "Escribe el motivo." };
  try {
    await api("ventas", `/service-proposals/${id}/actions`, { method: "POST", body: { action, ...(note?.trim() ? { note: note.trim() } : {}) } });
    revalidatePath(`/servicios/${id}`);
    revalidatePath("/servicios");
    return { ok: true };
  } catch (err) {
    return failOf(err);
  }
}

// ── admin: catalogue 2027, carriers, commissions, sellers ───────────────────

export interface ServiceRow {
  code: string;
  name: string;
  summary: string;
  unit: "sede" | "usuario" | "local" | "enlace" | "unidad";
  chargeType: "nrc" | "mrc";
  pricing: "lista" | "costo_mas_margen";
  price: string;
  internalCost: string;
  minQty: number;
  params: Record<string, string>;
  sortOrder: number;
  active: boolean;
}

/** A new price version (catalogo keeps the old one for signed contracts and republishes the service). */
export async function saveServicePriceAction(code: string, row: Omit<ServiceRow, "code">): Promise<{ ok: true } | Fail> {
  const body = row;
  try {
    await api("catalogo", `/services/${encodeURIComponent(code)}`, { method: "PUT", body });
    revalidatePath("/catalogo");
    return { ok: true };
  } catch (err) {
    return failOf(err);
  }
}

export async function saveCarrierAction(code: string, body: { name: string; resaleAgreementInForce: boolean; agreementRef: string | null; expiresOn: string | null; active: boolean }): Promise<{ ok: true } | Fail> {
  try {
    await api("catalogo", `/admin/carriers/${encodeURIComponent(code)}`, { method: "PUT", body });
    revalidatePath("/catalogo");
    return { ok: true };
  } catch (err) {
    return failOf(err);
  }
}

export async function commissionAction(id: string, action: "pagar" | "anular"): Promise<{ ok: true } | Fail> {
  if (!isUuid(id)) return { ok: false, message: "Referencia inválida: recarga la página." };
  try {
    await api("ventas", `/admin/commissions/${id}/actions`, { method: "POST", body: { action } });
    revalidatePath("/servicios/comisiones");
    return { ok: true };
  } catch (err) {
    return failOf(err);
  }
}

export async function sellerProfileAction(ownerId: string, body: { commissionEligible?: boolean; phone?: string | null }): Promise<{ ok: true } | Fail> {
  try {
    await api("ventas", `/admin/sales-team/${encodeURIComponent(ownerId)}/profile`, { method: "PUT", body });
    revalidatePath("/servicios/comisiones");
    return { ok: true };
  } catch (err) {
    return failOf(err);
  }
}
