import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { DB, ENV, LOGGER, type Logger } from "@vijor/service-kit";
import { count, eq, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { ROLES, type Role } from "../domain/index.js";
import * as schema from "../infrastructure/db/index.js";
import type { AccountKind } from "../infrastructure/db/index.js";

import type { ContaDb, ContaEnv, ContaTx } from "./support.js";

/**
 * Default chart `pyme_pa_v1` (CONTRACT §9) — seed DATA, "pendiente revisión del contador" (owner item O1, accountant
 * item C1). Rules never name these codes: they speak roles, and the role → account mapping below is editable data.
 */
export const CHART_VERSION = "pyme_pa_v1";

export interface SeedAccount {
  code: string;
  name: string;
  kind: AccountKind;
  normalSide: "debito" | "credito";
  role?: Role | undefined;
}

export const DEFAULT_CHART: readonly SeedAccount[] = [
  { code: "1101", name: "Banco principal", kind: "activo", normalSide: "debito", role: "banco_principal" },
  { code: "1111", name: "Fondos por liquidar — tarjeta", kind: "activo", normalSide: "debito", role: "por_liquidar_tarjeta" },
  { code: "1112", name: "Fondos por liquidar — ACH", kind: "activo", normalSide: "debito", role: "por_liquidar_ach" },
  { code: "1113", name: "Fondos por liquidar — Yappy", kind: "activo", normalSide: "debito", role: "por_liquidar_yappy" },
  { code: "1201", name: "Cuentas por cobrar — clientes", kind: "activo", normalSide: "debito", role: "cxc_clientes" },
  { code: "1301", name: "ITBMS retenido por el adquirente de tarjetas", kind: "activo", normalSide: "debito", role: "itbms_retenido_tarjeta" },
  { code: "1302", name: "ITBMS retenido por clientes", kind: "activo", normalSide: "debito", role: "itbms_retenido_clientes" },
  { code: "2101", name: "ITBMS por pagar", kind: "pasivo", normalSide: "credito", role: "itbms_por_pagar" },
  { code: "2102", name: "Reembolsos por pagar a clientes", kind: "pasivo", normalSide: "credito", role: "reembolsos_por_pagar" },
  { code: "2103", name: "Cuentas por pagar — operadores de telecomunicaciones", kind: "pasivo", normalSide: "credito", role: "cxp_operadores" },
  { code: "3101", name: "Capital", kind: "patrimonio", normalSide: "credito" },
  { code: "3201", name: "Utilidades retenidas", kind: "patrimonio", normalSide: "credito" },
  { code: "4101", name: "Ingresos — soporte de TI administrado", kind: "ingreso", normalSide: "credito", role: "ingreso_soporte" },
  { code: "4102", name: "Ingresos — gestión de enlace (Conecta)", kind: "ingreso", normalSide: "credito", role: "ingreso_conecta" },
  { code: "4103", name: "Ingresos — instalación", kind: "ingreso", normalSide: "credito", role: "ingreso_instalacion" },
  { code: "4104", name: "Ingresos — visitas adicionales", kind: "ingreso", normalSide: "credito", role: "ingreso_visitas" },
  { code: "4105", name: "Ingresos — cargos por terminación anticipada", kind: "ingreso", normalSide: "credito", role: "ingreso_terminacion" },
  // A3 (owner 2026-11-21): the next free code of the income range
  { code: "4106", name: "Venta de equipos, licencias y proyectos", kind: "ingreso", normalSide: "credito", role: "ingreso_productos" },
  // A4 (Phase 9): the next free code of the income range
  { code: "4107", name: "Ingresos — servicios administrados (Servicios 2027)", kind: "ingreso", normalSide: "credito", role: "ingreso_servicios" },
  { code: "4901", name: "Descuento combo (internet y soporte)", kind: "ingreso", normalSide: "debito", role: "descuento_combo" },
  { code: "4902", name: "Créditos por incumplimiento de SLA", kind: "ingreso", normalSide: "debito", role: "credito_sla" },
  { code: "4903", name: "Otros descuentos", kind: "ingreso", normalSide: "debito", role: "descuento_otros" },
  { code: "4911", name: "Notas de crédito — garantía del primer mes", kind: "ingreso", normalSide: "debito", role: "nc_garantia" },
  { code: "4912", name: "Notas de crédito — terminación", kind: "ingreso", normalSide: "debito", role: "nc_terminacion" },
  { code: "4913", name: "Notas de crédito — ajustes", kind: "ingreso", normalSide: "debito", role: "nc_ajuste" },
  { code: "4914", name: "Notas de crédito — créditos por SLA", kind: "ingreso", normalSide: "debito", role: "nc_credito_sla" },
  { code: "6101", name: "Comisiones de cobro (estimadas)", kind: "gasto", normalSide: "debito", role: "comisiones_cobro" },
  { code: "6201", name: "Penalidades de operadores absorbidas (garantía del primer mes)", kind: "gasto", normalSide: "debito", role: "gasto_penalidad_operador" },
  // Gastos (owner 2026-12-03): next free codes of each range; "pendiente revisión del contador" like the rest
  { code: "1102", name: "Caja (efectivo)", kind: "activo", normalSide: "debito", role: "caja_efectivo" },
  { code: "1303", name: "ITBMS pagado en compras (crédito fiscal)", kind: "activo", normalSide: "debito", role: "itbms_compras" },
  { code: "2104", name: "Tarjeta de crédito de la empresa por pagar", kind: "pasivo", normalSide: "credito", role: "tarjeta_por_pagar" },
  { code: "2105", name: "Cuentas por pagar — proveedores", kind: "pasivo", normalSide: "credito", role: "cxp_proveedores" },
  { code: "5101", name: "Costo de equipos vendidos", kind: "gasto", normalSide: "debito", role: "gasto_costo_equipos" },
  { code: "5102", name: "Costo de licencias y suscripciones revendidas", kind: "gasto", normalSide: "debito", role: "gasto_costo_licencias" },
  { code: "6301", name: "Alquiler", kind: "gasto", normalSide: "debito", role: "gasto_alquiler" },
  { code: "6302", name: "Servicios básicos (luz, agua, internet, teléfono)", kind: "gasto", normalSide: "debito", role: "gasto_servicios" },
  { code: "6303", name: "Transporte, combustible y viáticos", kind: "gasto", normalSide: "debito", role: "gasto_transporte" },
  { code: "6304", name: "Software y herramientas", kind: "gasto", normalSide: "debito", role: "gasto_software" },
  { code: "6305", name: "Publicidad y mercadeo", kind: "gasto", normalSide: "debito", role: "gasto_publicidad" },
  { code: "6306", name: "Honorarios profesionales", kind: "gasto", normalSide: "debito", role: "gasto_honorarios" },
  { code: "6307", name: "Cargos bancarios", kind: "gasto", normalSide: "debito", role: "gasto_bancarios" },
  { code: "6399", name: "Otros gastos", kind: "gasto", normalSide: "debito", role: "gasto_otros" },
];

/**
 * Loads the default chart once, when `chart_accounts` is empty (one transaction): 27 accounts + 25 role rows. A chart
 * seeded before A2 or A3 gets only what it lacks (`upgrade`): the A2 and A3 role rows, mapped to the default account when that code
 * is free; a role the accountant already mapped and every existing account are left untouched.
 */
@Injectable()
export class ChartSeed implements OnModuleInit {
  constructor(
    @Inject(DB) private readonly db: ContaDb,
    @Inject(ENV) private readonly env: ContaEnv,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  async onModuleInit(): Promise<void> {
    const seeded = await this.seed();
    if (seeded) this.log.info({ chart: CHART_VERSION, accounts: DEFAULT_CHART.length, roles: ROLES.length }, "default chart of accounts seeded");
  }

  /** True when it seeded; false when the chart already had accounts. Safe to call twice (advisory lock + emptiness check). */
  async seed(): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(727017)`);
      const [row] = await tx.select({ n: count() }).from(schema.chartAccounts).where(eq(schema.chartAccounts.tenantId, this.env.TENANT_ID));
      if ((row?.n ?? 0) > 0) {
        await this.upgrade(tx);
        return false;
      }
      await this.insertDefault(tx);
      return true;
    });
  }

  /** Roles without an `account_roles` row (added after the chart was seeded) → default account (if its code is free) + role row. */
  private async upgrade(tx: ContaTx): Promise<void> {
    const have = new Set((await tx.select({ role: schema.accountRoles.role }).from(schema.accountRoles).where(eq(schema.accountRoles.tenantId, this.env.TENANT_ID))).map((r) => r.role));
    const missing = ROLES.filter((r) => !have.has(r));
    for (const role of missing) {
      const seed = DEFAULT_CHART.find((a) => a.role === role);
      let accountId: string | null = null;
      if (seed) {
        const id = uuidv7();
        const [ins] = await tx
          .insert(schema.chartAccounts)
          .values({ id, code: seed.code, name: seed.name, kind: seed.kind, normalSide: seed.normalSide, seeded: true, tenantId: this.env.TENANT_ID, createdBy: "system", updatedBy: "system" })
          .onConflictDoNothing()
          .returning({ id: schema.chartAccounts.id });
        accountId = ins?.id ?? null; // a code already used by the accountant is never taken over: the role stays unmapped
      }
      await tx.insert(schema.accountRoles).values({ role, accountId, tenantId: this.env.TENANT_ID, createdBy: "system", updatedBy: "system" }).onConflictDoNothing();
    }
    if (missing.length > 0) this.log.info({ roles: missing }, "chart upgraded with the roles added after it was seeded");
  }

  private async insertDefault(tx: ContaTx): Promise<void> {
    const byRole = new Map<Role, string>();
    const accounts = DEFAULT_CHART.map((a) => {
      const id = uuidv7();
      if (a.role) byRole.set(a.role, id);
      return { id, code: a.code, name: a.name, kind: a.kind, normalSide: a.normalSide, seeded: true, tenantId: this.env.TENANT_ID, createdBy: "system", updatedBy: "system" };
    });
    await tx.insert(schema.chartAccounts).values(accounts);
    await tx
      .insert(schema.accountRoles)
      .values(ROLES.map((role) => ({ role, accountId: byRole.get(role) ?? null, tenantId: this.env.TENANT_ID, createdBy: "system", updatedBy: "system" })))
      .onConflictDoNothing();
  }
}
