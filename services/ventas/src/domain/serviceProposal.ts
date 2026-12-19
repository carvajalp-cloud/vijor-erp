/**
 * Phase 9 (A4, ADR-0018) — proposals of the 2027 monthly services. The only place their money is computed; kept apart
 * from the project proposals of `proposal.ts` (it shares only their statuses and transitions).
 *
 * Pure: the catalogue (prices, internal costs, parameters, carriers) comes in as a snapshot; nothing here reads a clock
 * or a table. Money = decimal strings, 2 dp, half-up. Every line is either `nrc` (paid once: installation, equipment)
 * or `mrc` (paid every month: services, Internet Vijor); the two blocks are computed and taxed apart.
 */
import {
  type ChargeType,
  type LinkRole,
  type PriceTerms,
  type ServiceCode,
  type ServiceLineTerms,
  type ServiceUnit,
  type ServicesTerms,
  SERVICE_EQUIPMENT_CODE,
  SERVICE_LICENSE_CODE,
  SERVICES_TERM_MONTHS,
  isResoldInternet,
} from "@vijor/events";
import { Decimal } from "decimal.js";

import { type ProposalStatus, nextStatus } from "./proposal.js";
import { MAX_PROPOSAL_SERVERS, SERVER_PLAN_CODES, type ServerPlanCode, volumeRate } from "./servers.js";

export const SERVICE_PRESETS = ["vigilado", "negocio_seguro", "siempre_abierto"] as const;
export type ServicePreset = (typeof SERVICE_PRESETS)[number];

/** Packages are presets, not prices (ADR-0018 §3). */
export const PRESET_SERVICES: Readonly<Record<ServicePreset, readonly ServiceCode[]>> = {
  vigilado: ["vigilado"],
  negocio_seguro: ["vigilado", "seguridad", "asistente_365"],
  siempre_abierto: ["vigilado", "respaldo", "seguridad", "asistente_365", "wifi_resenas"],
};

/** Services a salesperson picks (Internet Vijor comes from the links, the installation is always added). */
export const PICKABLE_SERVICES: readonly ServiceCode[] = ["vigilado", "respaldo", "seguridad", "asistente_365", "wifi_resenas"];

/** Catalogue parameters (decimal strings in `params` of the service that owns them). */
export const PARAM_INTERNET_MIN_MARKUP = "INTERNET_MIN_MARKUP";
export const PARAM_INSTALLATION_FLOOR = "INSTALLATION_FLOOR";
export const PARAM_EARLY_CANCELLATION_FEE = "EARLY_CANCELLATION_FEE";
export const MAX_SITES = 50;
/**
 * A5 (Phase 10, web 2027; the page's texts were approved by the owner 2026-12-08). Same values as apps/web `lib/home.ts`.
 * The launch bonus applies to proposals priced before 2027-02-01 00:00 Panamá.
 */
export const A5_INSTALLMENTS = 3;
export const A5_GUARANTEE_DAYS = 30;
export const A5_NOTICE_DAYS = 30;
export const A5_EQUIPMENT_REPLACEMENT_FEE = "130.00";
export const A5_BONO_ENDS_AT = new Date("2027-02-01T05:00:00Z");
export const MAX_EQUIPMENT_LINES = 30;
export const MAX_LICENSE_LINES = 10;

export interface ServiceCatalogueEntry {
  code: ServiceCode;
  name: string;
  summary: string;
  unit: ServiceUnit;
  /** from the catalogue; a line without it is refused (`tipo_cargo_requerido`) */
  chargeType: ChargeType | null | undefined;
  pricing: "lista" | "costo_mas_margen";
  price: string;
  internalCost: string;
  minQty: number;
  params: Readonly<Record<string, string>>;
  active: boolean;
}

export interface CarrierEntry {
  code: string;
  name: string;
  resaleAgreementInForce: boolean;
  /** YYYY-MM-DD last day in force, null = open-ended */
  expiresOn: string | null;
  active: boolean;
}

export interface ServiceCatalogue {
  services: readonly ServiceCatalogueEntry[];
  carriers: readonly CarrierEntry[];
  itbmsRate: string;
  /** Panamá date YYYY-MM-DD, to judge agreement expiry */
  today: string;
}

export interface InternetLinkInput {
  /** 1-based site number */
  site: number;
  role: LinkRole;
  carrierCode: string;
  /** carrier's public monthly price, pre-ITBMS, typed by sales */
  carrierCost: string;
  /** optional higher monthly price; never below cost × (1 + markup) */
  price?: string | undefined;
  /** O2: a dedicated link for a company (Internet empresarial), same carrier and markup rules */
  dedicated?: boolean | undefined;
}

export interface EquipmentInput {
  description: string;
  qty: number;
  unitCost: string;
  unitPrice: string;
}

export interface BlockDiscountInput {
  block: ChargeType;
  amount: string;
  reason: string;
}

export interface ServiceProposalInput {
  preset?: ServicePreset | undefined;
  /** "Personalizar": the services picked by hand (vigilado is added anyway) */
  services?: readonly ServiceCode[] | undefined;
  sites: number;
  users: number;
  usesOwnInternet: boolean;
  internetLinks?: readonly InternetLinkInput[] | undefined;
  /** the customer's own second link (enables `respaldo` on every site) */
  ownSecondLink?: { description: string } | undefined;
  equipment?: readonly EquipmentInput[] | undefined;
  /** O2: Microsoft 365 licences, monthly; cost = Partner Center, the price never below it */
  licenses?: readonly EquipmentInput[] | undefined;
  /** admin only below the list price; never below the floor */
  installationPrice?: string | undefined;
  /** A5: the one-time block paid once (1) or in A5_INSTALLMENTS monthly instalments (default) */
  nrcInstallments?: 1 | 3 | undefined;
  discounts?: readonly BlockDiscountInput[] | undefined;
  /** Phase 14: servers per plan; with no package and no service picked = a «solo servidores» proposal */
  servers?: readonly { plan: ServerPlanCode; qty: number }[] | undefined;
  /** Phase 14: flag `servidores_tiempos` (FEATURE_SERVIDORES_TIEMPOS); prints the response times in Anexo C */
  serverTimes?: boolean | undefined;
  isAdmin: boolean;
}

export type ServiceProposalErrorCode =
  | "sedes_invalidas"
  | "usuarios_requeridos"
  | "servicio_invalido"
  | "servicio_no_disponible"
  | "tipo_cargo_requerido"
  | "enlace_invalido"
  | "sede_invalida"
  | "enlace_duplicado"
  | "enlace_principal_requerido"
  | "enlace_principal_no_aplica"
  | "operador_sin_convenio"
  | "margen_internet_minimo"
  | "respaldo_sin_segundo_enlace"
  | "instalacion_bajo_piso"
  | "instalacion_solo_admin"
  | "equipo_invalido"
  | "licencia_invalida"
  | "descuento_invalido"
  | "descuento_excede"
  | "descuento_bajo_piso"
  | "servidores_invalidos";

export class ServiceProposalError extends Error {
  constructor(
    public readonly code: ServiceProposalErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export interface ChargeBlock {
  subtotal: string;
  discount: string;
  taxable: string;
  itbms: string;
  total: string;
}

/** A priced line plus its internal cost (never printed, never in the snapshot). */
export interface ServiceProposalLine extends ServiceLineTerms {
  /** internal: cost of the line (carrier cost for a resold link) */
  lineCost: string;
  /** internal: carrier code of a resold link */
  carrierCode?: string | undefined;
}

export interface ServiceProposalResult {
  lines: ServiceProposalLine[];
  nrc: ChargeBlock;
  mrc: ChargeBlock;
  /** NRC total + first MRC total */
  firstPayment: { nrc: string; mrc: string; total: string };
  /** NRC total + 12 × MRC total */
  contractValue12m: { nrc: string; mrcMonthly: string; months: number; total: string };
  /** internal, admins only */
  margin: { mrcMonthly: string; nrc: string; mrcCost: string; nrcCost: string; internetCost: string };
  needsApproval: boolean;
  /** why it needs approval (empty when it does not) */
  approvalReasons: ("descuento" | "equipos" | "instalacion_rebajada")[];
  services: ServiceCode[];
  earlyCancellationFee: string;
}

const d = (x: string | number) => new Decimal(x);
const money = (x: Decimal) => x.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
const fix = (x: Decimal) => money(x).toFixed(2);
const MONEY_RE = /^\d+(\.\d{1,2})?$/;

function fail(code: ServiceProposalErrorCode, message: string): never {
  throw new ServiceProposalError(code, message);
}

function plural(n: number, unit: ServiceUnit): string {
  const words: Record<ServiceUnit, [string, string]> = {
    sede: ["sede", "sedes"],
    usuario: ["usuario", "usuarios"],
    local: ["local", "locales"],
    enlace: ["enlace", "enlaces"],
    unidad: ["unidad", "unidades"],
    servidor: ["servidor", "servidores"],
  };
  const [one, many] = words[unit];
  return `${n} ${n === 1 ? one : many}`;
}

function entryOf(cat: ServiceCatalogue, code: ServiceCode): ServiceCatalogueEntry {
  const e = cat.services.find((s) => s.code === code);
  if (!e || !e.active) fail("servicio_no_disponible", `El servicio «${code}» no está disponible en el catálogo.`);
  if (e.chargeType !== "nrc" && e.chargeType !== "mrc") fail("tipo_cargo_requerido", `El servicio «${code}» no dice si es pago único (NRC) o mensual (MRC).`);
  return e;
}

function param(e: ServiceCatalogueEntry, key: string, fallback: string): Decimal {
  const v = e.params[key];
  return d(v !== undefined && MONEY_RE.test(v) ? v : fallback);
}

/** Minimum monthly price of an Internet Vijor link: carrier cost × (1 + markup), half-up. */
export function internetMinPrice(carrierCost: string, markup: string): string {
  return fix(d(carrierCost).mul(d(1).add(markup)));
}

/** A carrier can be resold only while its agreement is marked in force and not past its last day. */
export function carrierInForce(c: CarrierEntry | undefined, today: string): boolean {
  if (!c || !c.active || !c.resaleAgreementInForce) return false;
  return c.expiresOn === null || c.expiresOn >= today;
}

/** The services of the proposal: the preset's or the hand-picked ones, vigilado always, in catalogue order. */
export function servicesOf(input: Pick<ServiceProposalInput, "preset" | "services">): ServiceCode[] {
  const picked = new Set<ServiceCode>(input.preset ? PRESET_SERVICES[input.preset] : []);
  for (const s of input.services ?? []) {
    if (!PICKABLE_SERVICES.includes(s)) fail("servicio_invalido", `«${s}» no se elige a mano.`);
    picked.add(s);
  }
  picked.add("vigilado");
  return PICKABLE_SERVICES.filter((s) => picked.has(s));
}

/** Checks a stored or built line: every line says whether it is NRC or MRC. */
export function assertChargeType(line: { code: string; chargeType?: unknown }): asserts line is { code: string; chargeType: ChargeType } {
  if (line.chargeType !== "nrc" && line.chargeType !== "mrc") fail("tipo_cargo_requerido", `La línea «${line.code}» no dice si es pago único (NRC) o mensual (MRC).`);
}

function blockOf(lines: readonly ServiceProposalLine[], type: ChargeType, discount: Decimal, rate: Decimal): ChargeBlock {
  const subtotal = lines.filter((l) => l.chargeType === type).reduce((acc, l) => acc.add(l.lineTotal), d(0));
  const taxable = subtotal.sub(discount);
  const itbms = money(taxable.mul(rate));
  return { subtotal: fix(subtotal), discount: fix(discount), taxable: fix(taxable), itbms: itbms.toFixed(2), total: fix(taxable.add(itbms)) };
}

export function computeServiceProposal(input: ServiceProposalInput, cat: ServiceCatalogue): ServiceProposalResult {
  const { sites, users } = input;
  if (!Number.isInteger(sites) || sites < 1 || sites > MAX_SITES) fail("sedes_invalidas", `Las sedes van de 1 a ${MAX_SITES}.`);
  if (!Number.isInteger(users) || users < 0 || users > 10_000) fail("usuarios_requeridos", "Los usuarios deben ser un número entero.");
  const servers = input.servers ?? [];
  // Phase 14: servers with nothing else picked = servers only (no Vigilado, no site installation, no internet)
  const serversOnly = servers.length > 0 && !input.preset && (input.services ?? []).length === 0;
  if (serversOnly && (!input.usesOwnInternet || (input.internetLinks ?? []).length > 0)) fail("servidores_invalidos", "Una propuesta solo de servidores no lleva internet: elige un paquete para agregarlo.");
  const services = serversOnly ? [] : servicesOf(input);
  const rate = d(cat.itbmsRate);
  const lines: ServiceProposalLine[] = [];
  const push = (l: ServiceProposalLine) => {
    assertChargeType(l);
    lines.push(l);
  };

  // monthly services
  for (const code of services) {
    const e = entryOf(cat, code);
    const qty = e.unit === "usuario" ? users : sites;
    if (e.unit === "usuario" && qty < Math.max(1, e.minQty)) fail("usuarios_requeridos", `${e.name} necesita al menos ${Math.max(1, e.minQty)} usuario.`);
    const unit = money(d(e.price));
    push({
      code,
      description: `${e.name} (${plural(qty, e.unit)})`,
      chargeType: e.chargeType as ChargeType,
      unit: e.unit,
      qty,
      unitPrice: unit.toFixed(2),
      lineTotal: fix(unit.mul(qty)),
      lineCost: fix(d(e.internalCost).mul(qty)),
    });
  }

  // Phase 14: server plans (MRC, per server; the volume rule counts every server of the proposal)
  const seenPlans = new Set<string>();
  let serverCount = 0;
  for (const s of servers) {
    if (!(SERVER_PLAN_CODES as readonly string[]).includes(s.plan) || seenPlans.has(s.plan)) fail("servidores_invalidos", "Cada plan de servidores va una sola vez.");
    if (!Number.isInteger(s.qty) || s.qty < 1) fail("servidores_invalidos", "La cantidad de servidores es un número entero mayor que 0.");
    seenPlans.add(s.plan);
    serverCount += s.qty;
  }
  if (serverCount > MAX_PROPOSAL_SERVERS) fail("servidores_invalidos", `Hasta ${MAX_PROPOSAL_SERVERS} servidores por propuesta.`);
  for (const s of servers) {
    const e = entryOf(cat, s.plan);
    const vr = d(volumeRate(e.params, serverCount));
    const unit = money(d(e.price).mul(d(1).sub(vr)));
    const pct = vr.gt(0) ? `, −${vr.mul(100).toFixed()} % por volumen` : "";
    push({
      code: s.plan,
      description: `${e.name} (${plural(s.qty, "servidor")}${pct})`,
      chargeType: e.chargeType as ChargeType,
      unit: "servidor",
      qty: s.qty,
      unitPrice: unit.toFixed(2),
      lineTotal: fix(unit.mul(s.qty)),
      lineCost: fix(d(e.internalCost).mul(s.qty)),
    });
  }

  // Internet Vijor links
  const links = input.internetLinks ?? [];
  const seen = new Set<string>();
  let internetCost = d(0);
  if (links.length > 0) {
    for (const l of links) {
      const code = l.dedicated ? "internet_empresarial" : "internet_vijor";
      const e = entryOf(cat, code);
      const markup = param(e, PARAM_INTERNET_MIN_MARKUP, "0.35").toFixed();
      if (!Number.isInteger(l.site) || l.site < 1 || l.site > sites) fail("sede_invalida", `El enlace es de una sede que no está en la propuesta (${l.site}).`);
      const key = `${l.site}:${l.role}`;
      if (seen.has(key)) fail("enlace_duplicado", `La sede ${l.site} ya tiene un enlace ${l.role === "principal" ? "principal" : "de respaldo"}.`);
      seen.add(key);
      if (!MONEY_RE.test(l.carrierCost) || !d(l.carrierCost).gt(0)) fail("enlace_invalido", "Escribe el precio público del operador (mayor que 0).");
      const carrier = cat.carriers.find((c) => c.code === l.carrierCode);
      if (!carrierInForce(carrier, cat.today)) fail("operador_sin_convenio", "Ese operador no tiene un convenio de reventa vigente.");
      const min = internetMinPrice(l.carrierCost, markup);
      if (l.price !== undefined && (!MONEY_RE.test(l.price) || d(l.price).lt(min)))
        fail("margen_internet_minimo", `El internet no puede quedar por debajo de US$${min} (costo + ${d(markup).mul(100).toFixed()} %).`);
      const price = l.price !== undefined ? fix(d(l.price)) : min;
      internetCost = internetCost.add(d(l.carrierCost));
      push({
        code,
        description: `${e.name} — sede ${l.site}${l.role === "segundo" ? " (segundo enlace)" : ""}`,
        chargeType: e.chargeType as ChargeType,
        unit: e.unit,
        qty: 1,
        unitPrice: price,
        lineTotal: price,
        site: l.site,
        link: { role: l.role, carrier: carrier?.name ?? l.carrierCode },
        lineCost: fix(d(l.carrierCost)),
        carrierCode: l.carrierCode,
      });
    }
  }
  for (let s = 1; s <= (serversOnly ? 0 : sites); s++) {
    const hasMain = seen.has(`${s}:principal`);
    if (!input.usesOwnInternet && !hasMain) fail("enlace_principal_requerido", `La sede ${s} necesita su enlace de Internet Vijor (o enciende «Usa su internet actual»).`);
    if (input.usesOwnInternet && hasMain) fail("enlace_principal_no_aplica", `La sede ${s} usa su internet actual: quita el enlace principal.`);
    if (services.includes("respaldo") && !seen.has(`${s}:segundo`) && !input.ownSecondLink?.description.trim())
      fail("respaldo_sin_segundo_enlace", `«Siempre en línea» necesita un segundo enlace en la sede ${s}.`);
  }

  // installation (NRC), one per site
  const inst = entryOf(cat, "instalacion");
  const listPrice = money(d(inst.price));
  const floor = param(inst, PARAM_INSTALLATION_FLOOR, "111.00");
  let instPrice = listPrice;
  if (input.installationPrice !== undefined) {
    if (!MONEY_RE.test(input.installationPrice)) fail("instalacion_bajo_piso", "Precio de instalación inválido.");
    instPrice = money(d(input.installationPrice));
    if (instPrice.lt(floor)) fail("instalacion_bajo_piso", `La instalación nunca baja de US$${fix(floor)}.`);
    if (instPrice.lt(listPrice) && !input.isAdmin) fail("instalacion_solo_admin", "Solo el administrador puede bajar la instalación.");
  }
  if (!serversOnly)
    push({
      code: "instalacion",
      description: `${inst.name} (${plural(sites, "sede")})`,
      chargeType: inst.chargeType as ChargeType,
      unit: "sede",
      qty: sites,
      unitPrice: instPrice.toFixed(2),
      lineTotal: fix(instPrice.mul(sites)),
      lineCost: fix(d(inst.internalCost).mul(sites)),
    });
  // Phase 14: installation per server (NRC: agent + first full scan)
  if (serverCount > 0) {
    const si = entryOf(cat, "instalacion_servidor");
    const unit = money(d(si.price));
    push({
      code: "instalacion_servidor",
      description: `${si.name} (${plural(serverCount, "servidor")})`,
      chargeType: si.chargeType as ChargeType,
      unit: "servidor",
      qty: serverCount,
      unitPrice: unit.toFixed(2),
      lineTotal: fix(unit.mul(serverCount)),
      lineCost: fix(d(si.internalCost).mul(serverCount)),
    });
  }

  // equipment (NRC)
  const equipment = input.equipment ?? [];
  if (equipment.length > MAX_EQUIPMENT_LINES) fail("equipo_invalido", `Hasta ${MAX_EQUIPMENT_LINES} líneas de equipo.`);
  for (const [i, q] of equipment.entries()) {
    const text = q.description.trim();
    if (text.length === 0 || text.length > 200) fail("equipo_invalido", `Equipo ${i + 1}: escribe qué es.`);
    if (!Number.isInteger(q.qty) || q.qty < 1 || q.qty > 10_000) fail("equipo_invalido", `Equipo ${i + 1}: la cantidad es un número entero mayor que 0.`);
    if (!MONEY_RE.test(q.unitCost) || !MONEY_RE.test(q.unitPrice) || !d(q.unitPrice).gt(0)) fail("equipo_invalido", `Equipo ${i + 1}: costo y precio con hasta 2 decimales, precio mayor que 0.`);
    const unit = money(d(q.unitPrice));
    push({
      code: SERVICE_EQUIPMENT_CODE,
      description: text,
      chargeType: "nrc",
      unit: "unidad",
      qty: q.qty,
      unitPrice: unit.toFixed(2),
      lineTotal: fix(unit.mul(q.qty)),
      lineCost: fix(d(q.unitCost).mul(q.qty)),
    });
  }

  // Microsoft 365 licences (MRC): the catalogue gives the name; the cost and the price are typed per proposal
  const licenses = input.licenses ?? [];
  if (licenses.length > MAX_LICENSE_LINES) fail("licencia_invalida", `Hasta ${MAX_LICENSE_LINES} líneas de licencias.`);
  if (licenses.length > 0) {
    const e = entryOf(cat, SERVICE_LICENSE_CODE);
    for (const [i, q] of licenses.entries()) {
      const text = q.description.trim();
      if (text.length === 0 || text.length > 200) fail("licencia_invalida", `Licencia ${i + 1}: escribe cuál es.`);
      if (!Number.isInteger(q.qty) || q.qty < 1 || q.qty > 10_000) fail("licencia_invalida", `Licencia ${i + 1}: la cantidad es un número entero mayor que 0.`);
      if (!MONEY_RE.test(q.unitCost) || !MONEY_RE.test(q.unitPrice) || !d(q.unitPrice).gt(0)) fail("licencia_invalida", `Licencia ${i + 1}: costo y precio con hasta 2 decimales, precio mayor que 0.`);
      if (d(q.unitPrice).lt(q.unitCost)) fail("licencia_invalida", `Licencia ${i + 1}: el precio no puede quedar por debajo del costo.`);
      const unit = money(d(q.unitPrice));
      push({
        code: SERVICE_LICENSE_CODE,
        description: `${e.name} — ${text} (${plural(q.qty, "usuario")})`,
        chargeType: e.chargeType as ChargeType,
        unit: "usuario",
        qty: q.qty,
        unitPrice: unit.toFixed(2),
        lineTotal: fix(unit.mul(q.qty)),
        lineCost: fix(d(q.unitCost).mul(q.qty)),
      });
    }
  }

  // discounts: one per block, never "on the total"
  const disc: Record<ChargeType, Decimal> = { nrc: d(0), mrc: d(0) };
  const blocksSeen = new Set<ChargeType>();
  for (const x of input.discounts ?? []) {
    if (x.block !== "nrc" && x.block !== "mrc") fail("descuento_invalido", "El descuento va al pago único (NRC) o al pago mensual (MRC), nunca al total.");
    if (blocksSeen.has(x.block)) fail("descuento_invalido", "Un solo descuento por bloque.");
    blocksSeen.add(x.block);
    if (!MONEY_RE.test(x.amount) || !d(x.amount).gt(0)) fail("descuento_invalido", "El descuento es un monto mayor que 0.");
    if (x.reason.trim().length === 0) fail("descuento_invalido", "Escribe el motivo del descuento.");
    disc[x.block] = money(d(x.amount));
  }
  const mrcNonInternet = lines.filter((l) => l.chargeType === "mrc" && !isResoldInternet(l.code)).reduce((a, l) => a.add(l.lineTotal), d(0));
  if (disc.mrc.gt(mrcNonInternet)) fail("descuento_excede", "El descuento mensual no puede tocar el precio mínimo del internet.");
  const installationRoom = serversOnly ? d(0) : instPrice.sub(floor).mul(sites);
  if (disc.nrc.gt(installationRoom)) fail("descuento_bajo_piso", `Con ese descuento la instalación queda por debajo de US$${fix(floor)} por sede.`);

  const nrc = blockOf(lines, "nrc", disc.nrc, rate);
  const mrc = blockOf(lines, "mrc", disc.mrc, rate);
  const months = SERVICES_TERM_MONTHS;
  const mrcCost = lines.filter((l) => l.chargeType === "mrc").reduce((a, l) => a.add(l.lineCost), d(0));
  const nrcCost = lines.filter((l) => l.chargeType === "nrc").reduce((a, l) => a.add(l.lineCost), d(0));

  const approvalReasons: ServiceProposalResult["approvalReasons"] = [];
  if (disc.nrc.gt(0) || disc.mrc.gt(0)) approvalReasons.push("descuento");
  if (equipment.length > 0) approvalReasons.push("equipos");
  if (!serversOnly && instPrice.lt(listPrice)) approvalReasons.push("instalacion_rebajada");

  return {
    lines,
    nrc,
    mrc,
    firstPayment: { nrc: nrc.total, mrc: mrc.total, total: fix(d(nrc.total).add(mrc.total)) },
    contractValue12m: { nrc: nrc.total, mrcMonthly: mrc.total, months, total: fix(d(nrc.total).add(d(mrc.total).mul(months))) },
    margin: {
      mrcMonthly: fix(d(mrc.taxable).sub(mrcCost)),
      nrc: fix(d(nrc.taxable).sub(nrcCost)),
      mrcCost: fix(mrcCost),
      nrcCost: fix(nrcCost),
      internetCost: fix(internetCost),
    },
    needsApproval: approvalReasons.length > 0,
    approvalReasons,
    services,
    earlyCancellationFee: fix(param(inst, PARAM_EARLY_CANCELLATION_FEE, "150.00")),
  };
}

/** A5: one instalment of a one-time total (half-up; the page and the contract show this amount). */
export function installmentAmount(total: string, n: number): string {
  return fix(d(total).div(n));
}

/** Status of a new or edited proposal once submitted: approved by itself unless it needs the owner. */
export function submittedStatus(needsApproval: boolean): ProposalStatus {
  return needsApproval ? nextStatus("borrador", "enviar_a_aprobacion") : "aprobada";
}

/** The snapshot the quote, the contract and billing keep (no internal cost, carrier only inside `link`). */
export function servicePriceTerms(input: Pick<ServiceProposalInput, "sites" | "users" | "usesOwnInternet" | "nrcInstallments" | "servers" | "serverTimes">, r: ServiceProposalResult, pricedAt: Date, itbmsRate: string): PriceTerms {
  const install = r.lines.find((l) => l.code === "instalacion");
  const services: ServicesTerms = {
    sites: input.sites,
    users: input.users,
    usesOwnInternet: input.usesOwnInternet,
    lines: r.lines.map(({ lineCost: _c, carrierCode: _k, ...l }) => l),
    nrc: r.nrc,
    mrc: r.mrc,
    firstPayment: r.firstPayment.total,
    contractValue: r.contractValue12m.total,
    termMonths: r.contractValue12m.months,
    earlyCancellationFee: r.earlyCancellationFee,
    conditions: {
      nrcInstallments: input.nrcInstallments ?? A5_INSTALLMENTS,
      firstMonthFree: pricedAt.getTime() < A5_BONO_ENDS_AT.getTime(),
      guaranteeDays: A5_GUARANTEE_DAYS,
      noticeDays: A5_NOTICE_DAYS,
      relocationFee: install ? install.unitPrice : "0.00",
      equipmentReplacementFee: A5_EQUIPMENT_REPLACEMENT_FEE,
      ...(input.serverTimes === true && (input.servers?.length ?? 0) > 0 ? { serverTimes: true } : {}),
    },
  };
  return { pricedAt: pricedAt.toISOString(), currency: "USD", itbmsRate, services };
}

/** Lines of a snapshot without their carrier: what a proposal, a message, a public page or an invoice may show. */
export function publicLines(t: Pick<ServicesTerms, "lines">): Omit<ServiceLineTerms, "link">[] {
  return t.lines.map(({ link: _l, ...rest }) => rest);
}

/** Number of a service proposal: PS-YYYY-NNNN. */
export function formatServiceProposalNumber(year: number, value: number): string {
  return `PS-${year}-${String(value).padStart(4, "0")}`;
}

/** "US$124.12" — the amounts printed with their period by the PDF, the page and the message. */
export const usd = (amount: string): string => `US$${d(amount).toFixed(2)}`;
export const perMonth = (amount: string): string => `${usd(amount)} al mes`;
export const once = (amount: string): string => `${usd(amount)} una sola vez`;
/** "US$133.75 + US$124.12 = US$257.87" */
export const firstPaymentFormula = (r: Pick<ServiceProposalResult, "firstPayment">): string => `${usd(r.firstPayment.nrc)} + ${usd(r.firstPayment.mrc)} = ${usd(r.firstPayment.total)}`;
/** "US$133.75 + 12 × US$124.12 = US$1623.19" */
export const contractFormula = (r: Pick<ServiceProposalResult, "contractValue12m">): string =>
  `${usd(r.contractValue12m.nrc)} + ${r.contractValue12m.months} × ${usd(r.contractValue12m.mrcMonthly)} = ${usd(r.contractValue12m.total)}`;
