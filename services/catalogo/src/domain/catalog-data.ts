/**
 * The real catalogue of the brief (§2) as data, used by `src/seed.ts`. Pure: no I/O, unit-tested.
 *
 * Amendment A1 (2026-11-07): prices v2. Amendment A2 (2026-11-21): Vijor holds the ANSP/ASEP concession No. 500
 * (Servicio de Reventa de Servicios de Telecomunicaciones, Resolución AN No. 20172-Telco of 21 April 2025), so Conecta
 * is "internet gestionado por sede" in two modalities per site: the customer's own link managed by Vijor, or a link
 * resold by Vijor (`enlace_reventa`, quoted per site). The `conecta` code, price and price history are unchanged.
 */

export type PlanType = "soporte" | "internet";
export type AddonBilling = "mensual" | "unico";
export type AddonPricing = "lista" | "cotizado";

export interface PlanSeed {
  code: string;
  type: PlanType;
  name: string;
  description?: string;
  price: string;
  maxUsers: number;
  visitsIncluded: number;
  recommended: boolean;
}

export interface AddonSeed {
  code: string;
  name: string;
  /** `cotizado`: the seed price is a 0.00 placeholder; sales enters the real price per quote. */
  price: string;
  billing: AddonBilling;
  pricing: AddonPricing;
}

/** Names the `conecta` plan had before; the seed upgrades only from one of these, so an owner edit is never overwritten. */
export const LEGACY_CONECTA_NAMES: readonly string[] = ["Conecta — internet gestionado (por sede, enlace aparte)", "Conecta: gestión de enlace por sede"];

export const CONECTA_NAME = "Conecta: internet gestionado por sede";
export const CONECTA_DESCRIPTION =
  "Internet gestionado por sede: router o firewall y punto de acceso wifi en comodato, monitoreo del enlace y gestión de los reclamos ante el proveedor del enlace. El enlace de internet se cotiza aparte por sede: lo puede proveer Vijor Networks como revendedor autorizado (concesión ASEP No. 500) o puede ser el enlace propio del cliente, que Vijor Networks gestiona.";

/** A2: the resold internet link, billed monthly per site, without a list price (speed, zone and carrier vary). */
export const LINK_ADDON_CODE = "enlace_reventa";
export const LINK_ADDON_NAME = "Enlace de internet (reventa)";

export const PLANS: readonly PlanSeed[] = [
  { code: "basico", type: "soporte", name: "Básico", price: "150.00", maxUsers: 5, visitsIncluded: 1, recommended: false },
  { code: "negocio", type: "soporte", name: "Negocio", price: "375.00", maxUsers: 15, visitsIncluded: 1, recommended: true },
  { code: "empresa", type: "soporte", name: "Empresa", price: "550.00", maxUsers: 25, visitsIncluded: 2, recommended: false },
  { code: "conecta", type: "internet", name: CONECTA_NAME, description: CONECTA_DESCRIPTION, price: "79.00", maxUsers: 0, visitsIncluded: 0, recommended: false },
];

export const ADDONS: readonly AddonSeed[] = [
  { code: "usuario_adicional", name: "Usuario adicional", price: "20.00", billing: "mensual", pricing: "lista" },
  { code: "visita_adicional", name: "Visita adicional en sitio", price: "40.00", billing: "unico", pricing: "lista" },
  { code: LINK_ADDON_CODE, name: LINK_ADDON_NAME, price: "0.00", billing: "mensual", pricing: "cotizado" },
];

/** The name/description the seed writes over an existing plan row, or null when the row must be left alone. */
export function planUpgrade(p: PlanSeed, existingName: string): { name: string; description: string | null } | null {
  if (p.code !== "conecta" || !LEGACY_CONECTA_NAMES.includes(existingName)) return null;
  return { name: p.name, description: p.description ?? null };
}

/** The price an add-on view or event shows: a quoted add-on has no list price. */
export function listPriceOf(pricing: AddonPricing, price: string | null): string | null {
  return pricing === "cotizado" ? null : price;
}
