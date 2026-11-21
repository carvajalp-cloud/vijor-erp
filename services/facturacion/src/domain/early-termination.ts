import { d, Decimal, money } from "./money.js";
import type { LineDraft } from "./recurring.js";
import { type ContractExit, type TerminationReason, fullMonthsBetween, terminationCharge } from "./termination.js";

/**
 * Early-termination recalculation (owner 2026-11-21) per the template the customer signed:
 * - «Terminación anticipada» (A1 and A2): the waived installation ÷ term × full months left (`terminationCharge`).
 * - «Plazo mínimo y terminación anticipada del enlace» (A2 only): per site with a resold link, the LESSER of (i) the
 *   link fees left until the minimum term and (ii) the penalty the carrier actually charges (entered by a person with
 *   its receipt), plus the unamortized link installation ∝ months left. Zero for a provider breach, 3+ carrier failures
 *   in 90 days, a renewed period, a non-eligible template, the SLA exit, or inside the first-month guarantee (then Vijor
 *   absorbs the carrier's penalty: `absorbed`, for contabilidad).
 * Pure; amounts are 2-dp strings; months are full months (`fullMonthsBetween`), as the installation clause.
 */

/** Templates whose text has the link clause «Plazo mínimo y terminación anticipada del enlace». */
export const TEMPLATES_WITH_LINK_TERMINATION: readonly string[] = ["2026-11-A2", "2026-11-A3"];

export const INSTALLATION_CLAUSE = "Terminación anticipada";
export const LINK_CLAUSE = "Plazo mínimo y terminación anticipada del enlace";
export const LINK_TERMINATION_CODE = "terminacion_enlace";

export type LinkZeroReason = "garantia" | "vencimiento" | "incumplimiento_proveedor" | "renovado" | "plantilla" | "salida_sla" | "fallas_operador";

export interface LinkTerminationInput {
  site: string;
  /** What the carrier actually charges Vijor for this site's early termination; null = not entered yet. */
  carrierPenalty: string | null;
  /** Receipt number or file reference of the carrier's penalty. */
  penaltyRef?: string | undefined;
  /** Installation the carrier charged Vijor for this link (for the unamortized part); null/absent = 0. */
  installationCost?: string | null | undefined;
  /** 3+ carrier failures of this link in 90 days (entered by a person with its reason). */
  carrierFailures?: boolean | undefined;
  carrierFailuresNote?: string | undefined;
}

export interface TerminationCalcInput {
  exit: ContractExit;
  templateVersion: string | null;
  renewedCount: number;
  installationWaived: boolean;
  installationValue: string | null;
  termMonths: number;
  initialEndAt: Date;
  effectiveAt: Date;
  /** The terminated component is the last one of the subscription (the installation clause applies). */
  lastComponent: boolean;
  slaExitEligible: boolean;
  /** The internet (Conecta) component is the one that ends: the link clause applies to its resold links. */
  internetEnds: boolean;
  /** Resold links of the ending internet component, in the order of the component's sites (`idx` = site index). */
  links: readonly { idx: number; site: string; price: string }[];
  linkInputs: readonly LinkTerminationInput[];
}

export type BreakdownStatus = "cobrado" | "sin_cargo" | "falta_penalidad";

export interface BreakdownLine {
  kind: "instalacion" | "enlace";
  idx?: number | undefined;
  site?: string | undefined;
  amount: string;
  status: BreakdownStatus;
  /** Why it is zero (installation: `TerminationReason`; link: `LinkZeroReason`). */
  reason?: string | undefined;
  /** The calculation in words (es-PA), shown in the ERP and printed on the invoice line. */
  basis: string;
  clause: string;
}

export interface AbsorbedCost {
  site: string;
  idx: number;
  amount: string;
  penalty: string;
  installation: string;
  reference?: string | undefined;
}

export interface TerminationCalc {
  exit: ContractExit;
  monthsLeft: number;
  total: string;
  lines: BreakdownLine[];
  /** Guarantee exit: carrier penalty + unamortized link installation Vijor bears (never charged to the customer). */
  absorbed: AbsorbedCost[];
  /** Sites whose carrier penalty must be entered before the charge can be confirmed. */
  missing: string[];
}

const usd = (x: Decimal | string) => `$${money(typeof x === "string" ? d(x) : x)}`;
const isAmount = (x: string | null | undefined): x is string => typeof x === "string" && /^\d+(\.\d{1,2})?$/.test(x);

const INSTALLATION_ZERO_TEXT: Partial<Record<TerminationReason, string>> = {
  garantia: "dentro de la garantía del primer mes",
  vencimiento: "el contrato termina al vencimiento",
  renovado: "período renovado",
  instalacion_cobrada: "la instalación se cobró al inicio",
  salida_sla: "salida por incumplimiento reiterado de los niveles de servicio",
  incumplimiento_proveedor: "incumplimiento de Vijor",
  plantilla: "la plantilla firmada no tiene esta cláusula",
};

const LINK_ZERO_TEXT: Record<LinkZeroReason, string> = {
  garantia: "dentro de la garantía del primer mes: Vijor absorbe la penalidad del operador",
  vencimiento: "el plazo mínimo ya se cumplió",
  incumplimiento_proveedor: "incumplimiento de Vijor",
  renovado: "período renovado",
  plantilla: "la plantilla firmada no tiene esta cláusula",
  salida_sla: "salida por incumplimiento reiterado de los niveles de servicio",
  fallas_operador: "3 o más fallas del operador en 90 días",
};

function linkZeroReason(x: TerminationCalcInput, monthsLeft: number, input: LinkTerminationInput | undefined): LinkZeroReason | null {
  if (x.exit === "garantia") return "garantia";
  if (x.exit === "no_renovacion") return "vencimiento";
  if (x.exit === "incumplimiento_proveedor") return "incumplimiento_proveedor";
  if (x.templateVersion === null || !TEMPLATES_WITH_LINK_TERMINATION.includes(x.templateVersion)) return "plantilla";
  if (x.renewedCount > 0) return "renovado";
  if (monthsLeft === 0) return "vencimiento";
  if (x.exit === "salida_sla" && x.slaExitEligible) return "salida_sla";
  if (input?.carrierFailures === true) return "fallas_operador";
  return null;
}

/** The unamortized part of the link installation: cost × months left ÷ term (0 when no cost was entered). */
export function unamortizedInstallation(cost: string | null | undefined, monthsLeft: number, termMonths: number): string {
  if (!isAmount(cost) || monthsLeft <= 0) return "0.00";
  return money(d(cost).mul(monthsLeft).div(termMonths));
}

/** The whole breakdown of an early termination. Throws RangeError on an invalid term or amount. */
export function terminationCalc(x: TerminationCalcInput): TerminationCalc {
  if (!Number.isInteger(x.termMonths) || x.termMonths <= 0) throw new RangeError(`invalid term ${x.termMonths}`);
  for (const i of x.linkInputs) {
    if (i.carrierPenalty !== null && !isAmount(i.carrierPenalty)) throw new RangeError(`invalid carrier penalty for ${i.site}`);
    if (i.installationCost != null && !isAmount(i.installationCost)) throw new RangeError(`invalid installation cost for ${i.site}`);
  }
  const monthsLeft = fullMonthsBetween(x.effectiveAt, x.initialEndAt);
  const lines: BreakdownLine[] = [];
  const absorbed: AbsorbedCost[] = [];
  const missing: string[] = [];

  if (x.lastComponent) {
    const c = terminationCharge({ ...x, lastComponent: true });
    const charged = d(c.amount).gt(0);
    lines.push({
      kind: "instalacion",
      amount: c.amount,
      status: charged ? "cobrado" : "sin_cargo",
      ...(charged ? {} : { reason: c.reason }),
      basis: charged
        ? `Instalación recibida sin costo de ${usd(x.installationValue ?? "0")} ÷ ${x.termMonths} × ${c.monthsLeft} meses que faltan = ${usd(c.amount)}`
        : `Sin cargo por la instalación: ${INSTALLATION_ZERO_TEXT[c.reason] ?? c.reason}`,
      clause: INSTALLATION_CLAUSE,
    });
  }

  if (x.internetEnds) {
    for (const link of x.links) {
      const input = x.linkInputs.find((i) => i.site === link.site);
      const zero = linkZeroReason(x, monthsLeft, input);
      const install = unamortizedInstallation(input?.installationCost, monthsLeft, x.termMonths);
      if (zero !== null) {
        if (zero === "garantia") {
          const penalty = input && isAmount(input.carrierPenalty) ? money(d(input.carrierPenalty)) : "0.00";
          const cost = money(d(penalty).add(install));
          if (d(cost).gt(0)) absorbed.push({ site: link.site, idx: link.idx, amount: cost, penalty, installation: install, ...(input?.penaltyRef ? { reference: input.penaltyRef } : {}) });
        }
        const note = zero === "fallas_operador" && input?.carrierFailuresNote ? ` (${input.carrierFailuresNote})` : "";
        lines.push({ kind: "enlace", idx: link.idx, site: link.site, amount: "0.00", status: "sin_cargo", reason: zero, basis: `Sin cargo por el enlace: ${LINK_ZERO_TEXT[zero]}${note}`, clause: LINK_CLAUSE });
        continue;
      }
      if (!input || !isAmount(input.carrierPenalty)) {
        missing.push(link.site);
        lines.push({ kind: "enlace", idx: link.idx, site: link.site, amount: "0.00", status: "falta_penalidad", basis: "Falta la penalidad que cobra el operador (con su comprobante) para calcular el cargo", clause: LINK_CLAUSE });
        continue;
      }
      const remaining = d(link.price).mul(monthsLeft);
      const penalty = d(input.carrierPenalty);
      const base = Decimal.min(remaining, penalty);
      const amount = money(base.add(install));
      const which = penalty.lt(remaining) ? "la penalidad del operador" : "las mensualidades que faltan";
      const ref = input.penaltyRef ? ` (comprobante ${input.penaltyRef})` : "";
      const installText = d(install).gt(0) ? ` + instalación del enlace no amortizada ${usd(input.installationCost ?? "0")} ÷ ${x.termMonths} × ${monthsLeft} = ${usd(install)}` : "";
      lines.push({
        kind: "enlace",
        idx: link.idx,
        site: link.site,
        amount,
        status: d(amount).gt(0) ? "cobrado" : "sin_cargo",
        basis: `Menor entre ${monthsLeft} mensualidades del enlace × ${usd(link.price)} = ${usd(remaining)} y la penalidad del operador ${usd(penalty)}${ref}: se toma ${which}, ${usd(base)}${installText}`,
        clause: LINK_CLAUSE,
      });
    }
  }

  const total = money(lines.reduce((acc, l) => acc.add(l.amount), d(0)));
  return { exit: x.exit, monthsLeft, total, lines, absorbed, missing };
}

/** The closing (or next monthly) invoice line of one site's link charge (ref `terminacion_enlace:{subscriptionId}:{idx}`). */
export function terminationLinkLine(x: { subscriptionId: string; componentId: string; line: BreakdownLine }): LineDraft {
  const amount = money(d(x.line.amount));
  return {
    ref: `${LINK_TERMINATION_CODE}:${x.subscriptionId}:${x.line.idx ?? 0}`,
    code: LINK_TERMINATION_CODE,
    description: `Cargo por terminación anticipada del enlace — ${x.line.site ?? ""}: ${x.line.basis}`.slice(0, 300),
    qty: "1",
    unitPrice: amount,
    amount,
    source: "terminacion",
    subscriptionId: x.subscriptionId,
    componentId: x.componentId,
    taxable: true,
  };
}

/** A2: what the customer is credited for a carrier credit on the next invoice: the recognized amount, at most the site's monthly link fee. */
export function carrierCreditAmount(recognized: string, siteMonthlyPrice: string): string {
  if (!isAmount(recognized) || !isAmount(siteMonthlyPrice)) throw new RangeError("invalid carrier credit amount");
  return money(Decimal.min(d(recognized), d(siteMonthlyPrice)));
}

/** The negative line of a carrier credit (source `conecta`: contabilidad posts it as «Otros descuentos»). */
export function carrierCreditLine(x: { creditId: string; site: string; amount: string; reference?: string | undefined; subscriptionId: string; componentId?: string | undefined }): LineDraft {
  const amount = money(d(x.amount).neg());
  return {
    ref: `credito_operador:${x.creditId}`,
    code: "credito_operador",
    description: `Crédito del operador por fallas del enlace — ${x.site}${x.reference ? ` (ref. ${x.reference})` : ""}`.slice(0, 300),
    qty: "1",
    unitPrice: amount,
    amount,
    source: "conecta",
    subscriptionId: x.subscriptionId,
    ...(x.componentId ? { componentId: x.componentId } : {}),
    taxable: true,
  };
}
