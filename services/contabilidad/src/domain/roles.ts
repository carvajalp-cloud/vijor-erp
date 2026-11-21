import type { CreditNoteReason, InvoiceLineSource, PaymentChannel } from "@vijor/events";

/**
 * Posting roles (CONTRACT §8.1.1, D3). Rules speak in roles, never in account numbers; the role → account
 * mapping is data (`account_roles`), the default chart is seed data of the application (§9).
 */
export const ROLES = [
  "cxc_clientes",
  "ingreso_soporte",
  "ingreso_conecta",
  "ingreso_instalacion",
  "ingreso_visitas",
  "ingreso_terminacion",
  "descuento_combo",
  "credito_sla",
  "descuento_otros",
  "nc_garantia",
  "nc_terminacion",
  "nc_ajuste",
  "nc_credito_sla",
  "itbms_por_pagar",
  "itbms_retenido_tarjeta",
  "itbms_retenido_clientes",
  "por_liquidar_tarjeta",
  "por_liquidar_ach",
  "por_liquidar_yappy",
  "banco_principal",
  "comisiones_cobro",
  "reembolsos_por_pagar",
  // A2 (2026-11-21): carrier penalty Vijor absorbs inside the first-month guarantee
  "gasto_penalidad_operador",
  "cxp_operadores",
  // A3 (2026-11-21, ADR-0017): revenue of "Otros productos y servicios" (invoice line source productos)
  "ingreso_productos",
] as const; // 25 roles

export type Role = (typeof ROLES)[number];

/** §9 column "Concepto" (shown to staff in the ERP; "pendiente revisión del contador"). */
export const ROLE_LABELS: Record<Role, string> = {
  cxc_clientes: "Cuentas por cobrar de clientes",
  ingreso_soporte: "Ingresos de soporte (plan y usuarios)",
  ingreso_conecta: "Ingresos de Conecta",
  ingreso_instalacion: "Ingresos de instalación",
  ingreso_visitas: "Ingresos de visitas adicionales",
  ingreso_terminacion: "Cargos por terminación",
  descuento_combo: "Descuento combo",
  credito_sla: "Créditos por SLA en factura",
  descuento_otros: "Otros descuentos",
  nc_garantia: "Notas de crédito por garantía",
  nc_terminacion: "Notas de crédito por terminación",
  nc_ajuste: "Notas de crédito por ajuste",
  nc_credito_sla: "Notas de crédito por SLA",
  itbms_por_pagar: "ITBMS de ventas",
  itbms_retenido_tarjeta: "ITBMS retenido en cobros con tarjeta",
  itbms_retenido_clientes: "ITBMS retenido por clientes",
  por_liquidar_tarjeta: "Cobros con tarjeta por liquidar",
  por_liquidar_ach: "Cobros por ACH por liquidar",
  por_liquidar_yappy: "Cobros por Yappy por liquidar",
  banco_principal: "Cobros registrados a mano",
  comisiones_cobro: "Comisiones de cobro",
  reembolsos_por_pagar: "Reembolsos pendientes de pago manual",
  gasto_penalidad_operador: "Penalidades de operadores absorbidas (garantía del primer mes)",
  cxp_operadores: "Cuentas por pagar a operadores de telecomunicaciones",
  ingreso_productos: "Ingresos por venta de equipos, licencias y proyectos",
};

const ROLE_INDEX: ReadonlyMap<string, number> = new Map(ROLES.map((r, i) => [r, i]));

export function isRole(x: string): x is Role {
  return ROLE_INDEX.has(x);
}

/** Position of a role in `ROLES` (the order of lines and of missing roles). */
export function roleOrder(role: Role): number {
  return ROLE_INDEX.get(role) ?? ROLES.length;
}

/** Source document normalized from a money event (§8.1.1). Amounts are 2-dp decimal strings. */
export type SourceDoc =
  | {
      kind: "factura";
      key: string;
      sourceId: string;
      number: string;
      fiscalNumber?: string | undefined;
      cufe?: string | undefined;
      accountId: string;
      customerName: string;
      at: Date;
      simulated: boolean;
      lines: { source: InvoiceLineSource; amount: string; description: string }[];
      subtotal: string;
      discount: string;
      itbms: string;
      total: string;
    }
  | {
      kind: "pago";
      key: string;
      sourceId: string;
      number: string /* invoice number */;
      accountId: string;
      at: Date;
      simulated: boolean;
      channel: PaymentChannel;
      paymentKind: "automatico" | "pagina" | "manual" | "retencion";
      amount: string;
      fee: string;
      withheld: string;
    }
  | {
      kind: "nota_credito";
      key: string;
      sourceId: string;
      number: string;
      fiscalNumber?: string | undefined;
      cufe?: string | undefined;
      invoiceNumber: string;
      accountId: string;
      at: Date;
      simulated: boolean;
      reason: CreditNoteReason;
      subtotal: string;
      itbms: string;
      total: string;
    }
  | {
      kind: "reembolso";
      key: string;
      sourceId: string;
      number: string /* credit note number */;
      accountId: string;
      at: Date;
      simulated: boolean;
      channel: PaymentChannel;
      status: "aprobado" | "rechazado" | "manual";
      amount: string;
    }
  | {
      /** A2: carrier penalty + unamortized link installation Vijor bears (facturacion.costo_operador.absorbido). */
      kind: "costo_operador";
      key: string;
      sourceId: string;
      number: string /* the site */;
      accountId: string;
      at: Date;
      simulated: boolean;
      amount: string;
      reference?: string | undefined;
    };

export type SourceKind = SourceDoc["kind"];

export interface DraftLine {
  role: Role;
  debit: string;
  credit: string;
  description: string;
}
export interface EntryDraft {
  memo: string;
  lines: DraftLine[];
}
export type DraftResult = { ok: true; draft: EntryDraft } | { ok: false; code: "datos_invalidos" | "importe_cero"; detail: string };
