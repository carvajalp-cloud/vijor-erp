/**
 * Phase 8 — project proposals (equipment, licences, installation). The only place their money is computed.
 * Prices are typed by the seller from the distributor quote (no catalogue): unit cost + unit price per line,
 * ITBMS on taxable lines, margin on the subtotal. Manual rule: nothing goes out without the admin's approval.
 */
import { Decimal } from "decimal.js";

export const PROPOSAL_STATUSES = ["borrador", "por_aprobar", "aprobada", "enviada", "aceptada", "rechazada", "anulada"] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

export const LINE_KINDS = ["equipo", "licencia", "servicio", "mano_obra", "otro"] as const;
export type LineKind = (typeof LINE_KINDS)[number];

/** ITBMS in Panamá (7 %); licences and equipment are taxable, a line can be marked exempt. */
export const DEFAULT_TAX_RATE = "0.07";
/** Below this margin the proposal is flagged for the approver (it can still be approved). */
export const MIN_MARGIN_PERCENT = 20;
export const DEFAULT_VALID_DAYS = 15;

export interface ProposalLineInput {
  kind: LineKind;
  description: string;
  qty: string | number;
  unitCost: string | number;
  unitPrice: string | number;
  taxable?: boolean | undefined;
  /** Distributor part number or SKU, printed small under the description. */
  sku?: string | undefined;
}

export interface ProposalLine {
  kind: LineKind;
  description: string;
  sku: string | null;
  qty: string;
  unitCost: string;
  unitPrice: string;
  taxable: boolean;
  lineCost: string;
  lineTotal: string;
}

export interface ProposalTotals {
  lines: ProposalLine[];
  subtotal: string;
  tax: string;
  total: string;
  costTotal: string;
  /** Gross margin on the subtotal, in percent (2 decimals); null when the subtotal is 0. */
  marginPercent: string | null;
  lowMargin: boolean;
}

const money = (d: Decimal) => d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

export class ProposalError extends Error {
  constructor(
    public readonly code: "lineas_requeridas" | "linea_invalida" | "transicion_invalida",
    message: string,
  ) {
    super(message);
  }
}

export function computeProposal(input: ProposalLineInput[], taxRate: string = DEFAULT_TAX_RATE): ProposalTotals {
  if (input.length === 0) throw new ProposalError("lineas_requeridas", "La propuesta necesita al menos una línea.");
  const rate = new Decimal(taxRate);
  let subtotal = new Decimal(0);
  let taxable = new Decimal(0);
  let cost = new Decimal(0);
  const lines = input.map((l, i) => {
    let qty: Decimal, unitCost: Decimal, unitPrice: Decimal;
    try {
      qty = new Decimal(l.qty);
      unitCost = new Decimal(l.unitCost);
      unitPrice = new Decimal(l.unitPrice);
    } catch {
      throw new ProposalError("linea_invalida", `Línea ${i + 1}: cantidad, costo y precio deben ser números.`);
    }
    if (!qty.isFinite() || qty.lte(0) || qty.decimalPlaces() > 2) throw new ProposalError("linea_invalida", `Línea ${i + 1}: la cantidad debe ser mayor que 0 (hasta 2 decimales).`);
    if (!unitCost.isFinite() || unitCost.isNeg() || !unitPrice.isFinite() || unitPrice.isNeg()) throw new ProposalError("linea_invalida", `Línea ${i + 1}: costo y precio no pueden ser negativos.`);
    const lineCost = money(qty.mul(unitCost));
    const lineTotal = money(qty.mul(unitPrice));
    subtotal = subtotal.add(lineTotal);
    cost = cost.add(lineCost);
    const isTaxable = l.taxable ?? true;
    if (isTaxable) taxable = taxable.add(lineTotal);
    return {
      kind: l.kind,
      description: l.description.trim(),
      sku: l.sku?.trim() || null,
      qty: qty.toString(),
      unitCost: money(unitCost).toFixed(2),
      unitPrice: money(unitPrice).toFixed(2),
      taxable: isTaxable,
      lineCost: lineCost.toFixed(2),
      lineTotal: lineTotal.toFixed(2),
    };
  });
  const tax = money(taxable.mul(rate));
  const margin = subtotal.isZero() ? null : subtotal.sub(cost).div(subtotal).mul(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  return {
    lines,
    subtotal: subtotal.toFixed(2),
    tax: tax.toFixed(2),
    total: subtotal.add(tax).toFixed(2),
    costTotal: cost.toFixed(2),
    marginPercent: margin === null ? null : margin.toFixed(2),
    lowMargin: margin === null || margin.lt(MIN_MARGIN_PERCENT),
  };
}

/** Unit price that yields `marginPercent` over `unitCost` (price = cost / (1 − m)), for the form's helper. */
export function priceForMargin(unitCost: string | number, marginPercent: string | number): string {
  const m = new Decimal(marginPercent);
  if (m.gte(100) || m.isNeg()) throw new ProposalError("linea_invalida", "El margen debe estar entre 0 y 99,99 %.");
  return money(new Decimal(unitCost).div(new Decimal(1).sub(m.div(100)))).toFixed(2);
}

export type ProposalAction = "editar" | "enviar_a_aprobacion" | "aprobar" | "devolver" | "marcar_enviada" | "aceptar" | "rechazar" | "anular";

const MOVES: Record<ProposalAction, { from: readonly ProposalStatus[]; to: ProposalStatus | null }> = {
  editar: { from: ["borrador"], to: null },
  enviar_a_aprobacion: { from: ["borrador"], to: "por_aprobar" },
  aprobar: { from: ["por_aprobar"], to: "aprobada" },
  devolver: { from: ["por_aprobar", "aprobada"], to: "borrador" },
  marcar_enviada: { from: ["aprobada"], to: "enviada" },
  aceptar: { from: ["enviada"], to: "aceptada" },
  rechazar: { from: ["enviada"], to: "rechazada" },
  anular: { from: ["borrador", "por_aprobar", "aprobada", "enviada"], to: "anulada" },
};

/** The status after `action`, or a `transicion_invalida` error. `editar` keeps the status. */
export function nextStatus(current: ProposalStatus, action: ProposalAction): ProposalStatus {
  const move = MOVES[action];
  if (!move.from.includes(current)) throw new ProposalError("transicion_invalida", `No se puede «${action.replace(/_/g, " ")}» una propuesta en estado «${current.replace(/_/g, " ")}».`);
  return move.to ?? current;
}

export function formatProposalNumber(year: number, value: number): string {
  return `PRO-${year}-${String(value).padStart(4, "0")}`;
}

/** Valid until the end of the Panamá day, `days` after `from`. */
export function validUntil(from: Date, days: number): Date {
  const offset = -5 * 3_600_000;
  const local = from.getTime() + offset;
  const dayStart = Math.floor(local / 86_400_000) * 86_400_000 - offset;
  return new Date(dayStart + (days + 1) * 86_400_000 - 1);
}
