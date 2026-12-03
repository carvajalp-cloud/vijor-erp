import { describe, expect, it } from "vitest";

import { isRole, ROLE_LABELS, roleOrder, ROLES } from "./roles.js";

describe("roles", () => {
  it("has the 22 roles of §9 + A2, A3 and Gastos, unique, starting with cxc, §9 ending with reembolsos_por_pagar", () => {
    expect(ROLES).toHaveLength(39);
    expect(new Set(ROLES).size).toBe(39);
    expect(ROLES[0]).toBe("cxc_clientes");
    expect(ROLES[21]).toBe("reembolsos_por_pagar");
    expect(ROLES.slice(22, 25)).toEqual(["gasto_penalidad_operador", "cxp_operadores", "ingreso_productos"]);
    expect(ROLES.slice(25)).toContain("itbms_compras");
  });
  it("every role has a non-empty Spanish label (§9 Concepto)", () => {
    expect(Object.keys(ROLE_LABELS).sort()).toEqual([...ROLES].sort());
    for (const r of ROLES) expect(ROLE_LABELS[r].length).toBeGreaterThan(3);
    expect(ROLE_LABELS.banco_principal).toBe("Cobros registrados a mano");
    expect(ROLE_LABELS.reembolsos_por_pagar).toBe("Reembolsos pendientes de pago manual");
    expect(ROLE_LABELS.itbms_por_pagar).toBe("ITBMS de ventas");
  });
  it("isRole and roleOrder", () => {
    expect(isRole("nc_garantia")).toBe(true);
    expect(isRole("1201")).toBe(false);
    expect(roleOrder("cxc_clientes")).toBe(0);
    expect(roleOrder("comisiones_cobro")).toBe(20);
    expect(roleOrder("reembolsos_por_pagar")).toBe(21);
  });
  it("roles never contain account numbers (D3)", () => {
    for (const r of ROLES) expect(r).not.toMatch(/\d/);
  });
});
