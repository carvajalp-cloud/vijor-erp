/**
 * A4 (Phase 9, ADR-0018): the 2027 services catalogue — seed data and pure versioning rules. Prices, internal costs
 * and parameters are versions; a change of any of them opens a new version (nothing is rewritten).
 */
import { Decimal } from "decimal.js";

export type ServiceUnit = "sede" | "usuario" | "local" | "enlace" | "unidad" | "servidor";
export type ChargeType = "nrc" | "mrc";
export type ServicePricing = "lista" | "costo_mas_margen";

export interface ServiceSeed {
  code: string;
  name: string;
  /** one line, Spanish of Panamá with "tú": what the customer gets (never a speed, an SLA credit or a time promise) */
  summary: string;
  unit: ServiceUnit;
  chargeType: ChargeType;
  pricing: ServicePricing;
  price: string;
  internalCost: string;
  minQty: number;
  params: Record<string, string>;
  sortOrder: number;
}

/** Owner's model of 2026-12-08: list prices, internal costs (gateway UniFi Cloud Gateway Ultra at Intcomex, installer). */
export const SERVICES_2027: readonly ServiceSeed[] = [
  {
    code: "vigilado",
    name: "Internet vigilado",
    summary: "Vigilamos tu internet, reclamamos al operador por ti y te avisamos por WhatsApp. Incluye el equipo en comodato.",
    unit: "sede",
    chargeType: "mrc",
    pricing: "lista",
    price: "25.00",
    internalCost: "1.00",
    minQty: 1,
    params: {},
    sortOrder: 10,
  },
  {
    code: "respaldo",
    name: "Siempre en línea (gestión del segundo enlace)",
    summary: "Si se cae tu internet principal, pasas al segundo enlace y nosotros lo gestionamos.",
    unit: "sede",
    chargeType: "mrc",
    pricing: "lista",
    price: "20.00",
    internalCost: "0.00",
    minQty: 1,
    params: {},
    sortOrder: 20,
  },
  {
    code: "seguridad",
    name: "Seguridad administrada",
    summary: "Protegemos tu red contra amenazas y accesos no autorizados, y revisamos sus alertas.",
    unit: "sede",
    chargeType: "mrc",
    pricing: "lista",
    price: "35.00",
    internalCost: "8.25",
    minQty: 1,
    params: {},
    sortOrder: 30,
  },
  {
    code: "asistente_365",
    name: "Asistente por WhatsApp + Microsoft 365 administrado",
    summary: "Administramos tus cuentas de Microsoft 365 y te ayudamos por WhatsApp.",
    unit: "usuario",
    chargeType: "mrc",
    pricing: "lista",
    price: "7.00",
    internalCost: "3.00",
    minQty: 1,
    params: {},
    sortOrder: 40,
  },
  {
    code: "wifi_resenas",
    name: "Wifi de clientes con reseñas",
    summary: "Wifi para tus clientes que les invita a dejar una reseña de tu negocio. Los puntos de acceso se cotizan aparte.",
    unit: "local",
    chargeType: "mrc",
    pricing: "lista",
    price: "39.00",
    internalCost: "1.00",
    minQty: 1,
    params: {},
    sortOrder: 50,
  },
  {
    code: "internet_vijor",
    name: "Internet Vijor",
    summary: "Internet a nombre de Vijor: un solo contrato y una sola factura.",
    unit: "enlace",
    chargeType: "mrc",
    pricing: "costo_mas_margen",
    price: "0.00",
    internalCost: "0.00",
    minQty: 1,
    params: { INTERNET_MIN_MARKUP: "0.35" },
    sortOrder: 60,
  },
  {
    code: "instalacion",
    name: "Instalación con equipo incluido",
    summary: "Instalamos y configuramos todo en tu local, con el equipo incluido.",
    unit: "sede",
    chargeType: "nrc",
    pricing: "lista",
    price: "125.00",
    internalCost: "171.93",
    minQty: 1,
    params: { INSTALLATION_FLOOR: "111.00", GATEWAY_COST: "121.93", INSTALLER_COST: "50.00", EARLY_CANCELLATION_FEE: "150.00" },
    sortOrder: 70,
  },
  // Phase 14 (owner 2026-12-17, docs/chat/fichas): «Servidores vigilados», per server; internal cost to confirm
  {
    code: "servidores_vigilancia",
    name: "Servidores vigilados: Vigilancia",
    summary: "Vigilamos la salud y las vulnerabilidades de tu servidor y te avisamos a tiempo. No incluye parches.",
    unit: "servidor",
    chargeType: "mrc",
    pricing: "lista",
    price: "35.00",
    internalCost: "0.00",
    minQty: 1,
    params: { VOLUME_MIN_QTY: "10", VOLUME_DISCOUNT: "0.15" },
    sortOrder: 55,
  },
  {
    code: "servidores_administrado",
    name: "Servidores vigilados: Administrado",
    summary: "Todo lo de Vigilancia, más los parches del sistema y de los programas en una ventana acordada contigo.",
    unit: "servidor",
    chargeType: "mrc",
    pricing: "lista",
    price: "65.00",
    internalCost: "0.00",
    minQty: 1,
    params: { VOLUME_MIN_QTY: "10", VOLUME_DISCOUNT: "0.15" },
    sortOrder: 56,
  },
  {
    code: "servidores_critico",
    name: "Servidores vigilados: Crítico",
    summary: "Todo lo de Administrado, más un punto de restauración antes de parchar y una revisión trimestral de configuración segura.",
    unit: "servidor",
    chargeType: "mrc",
    pricing: "lista",
    price: "95.00",
    internalCost: "0.00",
    minQty: 1,
    params: { VOLUME_MIN_QTY: "10", VOLUME_DISCOUNT: "0.15" },
    sortOrder: 57,
  },
  {
    code: "instalacion_servidor",
    name: "Instalación por servidor",
    summary: "Instalamos el agente en tu servidor y hacemos el primer escaneo completo.",
    unit: "servidor",
    chargeType: "nrc",
    pricing: "lista",
    price: "150.00",
    internalCost: "0.00",
    minQty: 1,
    params: {},
    sortOrder: 72,
  },
  // O2 (spec 2026-12-12): the three quoted services, so the web and the ERP show the same 9
  {
    code: "internet_empresarial",
    name: "Internet empresarial",
    summary: "Enlace dedicado para tu empresa, a la medida, a nombre de Vijor y en una sola factura.",
    unit: "enlace",
    chargeType: "mrc",
    pricing: "costo_mas_margen",
    price: "0.00",
    internalCost: "0.00",
    minQty: 1,
    params: { INTERNET_MIN_MARKUP: "0.35" },
    sortOrder: 65,
  },
  {
    code: "microsoft_365",
    name: "Microsoft 365",
    summary: "Licencias de Microsoft 365 para tu equipo, compradas y administradas por Vijor.",
    unit: "usuario",
    chargeType: "mrc",
    pricing: "costo_mas_margen",
    price: "0.00",
    internalCost: "0.00",
    minQty: 1,
    params: {},
    sortOrder: 45,
  },
  {
    code: "equipo",
    name: "Venta de equipos",
    summary: "Equipos del catálogo de Intcomex, cotizados con su garantía y entregados en tu local.",
    unit: "unidad",
    chargeType: "nrc",
    pricing: "costo_mas_margen",
    price: "0.00",
    internalCost: "0.00",
    minQty: 1,
    params: {},
    sortOrder: 80,
  },
];

export interface ServiceVersionValues {
  price: string;
  internalCost: string;
  params: Record<string, string>;
}

const money = (s: string) => new Decimal(s).toFixed(2);
const canonParams = (p: Record<string, string>) =>
  JSON.stringify(
    Object.keys(p)
      .sort()
      .map((k) => [k, new Decimal(p[k]!).toString()]),
  );

/** A new version is opened only when the price, the internal cost or a parameter changes. */
export function serviceVersionChanged(open: ServiceVersionValues | null, next: ServiceVersionValues): boolean {
  if (!open) return true;
  return money(open.price) !== money(next.price) || money(open.internalCost) !== money(next.internalCost) || canonParams(open.params) !== canonParams(next.params);
}

/** The listed price: null for Internet Vijor (cost + margin, typed per proposal). */
export function serviceListPrice(pricing: ServicePricing, price: string | null): string | null {
  return pricing === "costo_mas_margen" ? null : price;
}

/** Parameters must be non-negative decimals (≤ 4 dp); the markup and the floor are mandatory where they apply. */
export function checkServiceParams(code: string, params: Record<string, string>): string | null {
  for (const [k, v] of Object.entries(params)) {
    if (!/^[A-Z][A-Z0-9_]{1,40}$/.test(k)) return `parámetro inválido: ${k}`;
    if (!/^\d+(\.\d{1,4})?$/.test(v)) return `valor inválido para ${k}`;
  }
  if ((code === "internet_vijor" || code === "internet_empresarial") && params["INTERNET_MIN_MARKUP"] === undefined) return "el internet revendido necesita INTERNET_MIN_MARKUP";
  if (code === "instalacion" && params["INSTALLATION_FLOOR"] === undefined) return "la instalación necesita INSTALLATION_FLOOR";
  if (SERVER_PLAN_CODES.includes(code) && (params["VOLUME_MIN_QTY"] === undefined || params["VOLUME_DISCOUNT"] === undefined)) return "los planes de servidores necesitan VOLUME_MIN_QTY y VOLUME_DISCOUNT";
  if (params["VOLUME_DISCOUNT"] !== undefined && new Decimal(params["VOLUME_DISCOUNT"]).gte(1)) return "VOLUME_DISCOUNT debe ser menor que 1";
  return null;
}

/** Phase 14: the three monthly server plans (priced per server). */
export const SERVER_PLAN_CODES: readonly string[] = ["servidores_vigilancia", "servidores_administrado", "servidores_critico"];

/**
 * Phase 14 volume rule (datasheet: −15 % on the monthly price from 10 servers): the discount rate for `qty` units under
 * a service's parameters; 0 when the service has no volume rule or the quantity is below the threshold.
 */
export function volumeDiscountRate(params: Record<string, string>, qty: number): Decimal {
  const min = params["VOLUME_MIN_QTY"];
  const rate = params["VOLUME_DISCOUNT"];
  if (min === undefined || rate === undefined) return new Decimal(0);
  return qty >= Number(min) ? new Decimal(rate) : new Decimal(0);
}

/** Monthly total for `qty` units at `price` with the volume rule applied, rounded to cents. */
export function monthlyWithVolume(price: string, params: Record<string, string>, qty: number): string {
  const gross = new Decimal(price).times(qty);
  return gross.minus(gross.times(volumeDiscountRate(params, qty))).toFixed(2);
}
