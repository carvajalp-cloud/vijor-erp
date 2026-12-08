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
  // Gastos (owner 2026-12-03): purchases Pablo records from the ERP, with the photo of the supplier's invoice
  "gasto_costo_equipos",
  "gasto_costo_licencias",
  "gasto_alquiler",
  "gasto_servicios",
  "gasto_transporte",
  "gasto_software",
  "gasto_publicidad",
  "gasto_honorarios",
  "gasto_bancarios",
  "gasto_otros",
  "itbms_compras",
  "caja_efectivo",
  "tarjeta_por_pagar",
  "cxp_proveedores",
  // A4 (Phase 9, ADR-0018): revenue of the 2027 services (invoice line source servicios; Internet Vijor → ingreso_conecta)
  "ingreso_servicios",
] as const; // 40 roles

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
  ingreso_servicios: "Ingresos de servicios administrados (Servicios 2027)",
  gasto_costo_equipos: "Costo de equipos vendidos a clientes",
  gasto_costo_licencias: "Costo de licencias y suscripciones revendidas",
  gasto_alquiler: "Alquiler de oficina o local",
  gasto_servicios: "Luz, agua, internet y teléfono",
  gasto_transporte: "Transporte, combustible y viáticos",
  gasto_software: "Software, herramientas y suscripciones propias",
  gasto_publicidad: "Publicidad y mercadeo",
  gasto_honorarios: "Honorarios profesionales (contador, abogado)",
  gasto_bancarios: "Cargos bancarios",
  gasto_otros: "Otros gastos",
  itbms_compras: "ITBMS pagado en compras (crédito fiscal)",
  caja_efectivo: "Efectivo (caja)",
  tarjeta_por_pagar: "Tarjeta de crédito de la empresa",
  cxp_proveedores: "Cuentas por pagar a proveedores",
};

/** The expense categories and the ways to pay a gasto (the ERP shows them as buttons, in this order). */
export const EXPENSE_CATEGORIES = [
  "gasto_costo_equipos",
  "gasto_costo_licencias",
  "gasto_servicios",
  "gasto_transporte",
  "gasto_software",
  "gasto_alquiler",
  "gasto_publicidad",
  "gasto_honorarios",
  "gasto_bancarios",
  "gasto_otros",
] as const satisfies readonly Role[];
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];
export const EXPENSE_PAID_WITH = ["banco_principal", "tarjeta_por_pagar", "caja_efectivo", "cxp_proveedores"] as const satisfies readonly Role[];
export type ExpensePaidWith = (typeof EXPENSE_PAID_WITH)[number];
/** Short button labels in the ERP (ROLE_LABELS are the accountant's). */
export const EXPENSE_LABELS: Record<ExpenseCategory | ExpensePaidWith, string> = {
  gasto_costo_equipos: "Equipos para clientes",
  gasto_costo_licencias: "Licencias para clientes",
  gasto_servicios: "Luz, agua, internet",
  gasto_transporte: "Transporte y combustible",
  gasto_software: "Software y herramientas",
  gasto_alquiler: "Alquiler",
  gasto_publicidad: "Publicidad",
  gasto_honorarios: "Contador o abogado",
  gasto_bancarios: "Cargos del banco",
  gasto_otros: "Otro",
  banco_principal: "Banco (transferencia o débito)",
  tarjeta_por_pagar: "Tarjeta de crédito",
  caja_efectivo: "Efectivo",
  cxp_proveedores: "Lo pago después",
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
      /** A4: `code` tells Internet Vijor apart inside the servicios lines (absent in documents stored before A4). */
      lines: { source: InvoiceLineSource; amount: string; description: string; code?: string | undefined }[];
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
    }
  | {
      /** Gastos (owner 2026-12-03): a purchase recorded by hand in the ERP; the third party is the supplier, not a customer. */
      kind: "gasto";
      key: string;
      sourceId: string;
      number: string /* the supplier's invoice number, or "S/N" */;
      accountId?: undefined;
      supplierName: string;
      supplierRuc?: string | undefined;
      supplierDv?: string | undefined;
      at: Date;
      simulated: boolean;
      category: ExpenseCategory;
      paidWith: ExpensePaidWith;
      description: string;
      subtotal: string;
      itbms: string;
      total: string;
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
