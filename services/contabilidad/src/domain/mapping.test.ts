import { describe, expect, it } from "vitest";

import { assertBalanced, resolveRoles, UnbalancedError } from "./mapping.js";
import type { MappedAccount } from "./mapping.js";
import { ROLES } from "./roles.js";
import type { EntryDraft, Role } from "./roles.js";

const draft: EntryDraft = {
  memo: "Nota de crédito NC-2026-000001 (garantía del primer mes)",
  lines: [
    { role: "cxc_clientes", debit: "0.00", credit: "401.25", description: "x" },
    { role: "nc_garantia", debit: "375.00", credit: "0.00", description: "x" },
    { role: "itbms_por_pagar", debit: "26.25", credit: "0.00", description: "x" },
    { role: "comisiones_cobro", debit: "0.00", credit: "0.00", description: "x" },
  ],
};

function fullMapping(): Map<Role, MappedAccount | null> {
  return new Map(ROLES.map((r, i) => [r, { accountId: `acc-${r}`, code: String(1000 + i), active: true }]));
}

describe("T-MAP resolveRoles", () => {
  it("all mapped → ok with account id and code on every line", () => {
    const r = resolveRoles(draft, fullMapping());
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.lines).toHaveLength(4);
      expect(r.lines[0]).toMatchObject({ role: "cxc_clientes", accountId: "acc-cxc_clientes", accountCode: "1000", credit: "401.25" });
    }
  });
  it("comisiones_cobro null → missing [comisiones_cobro]", () => {
    const m = fullMapping();
    m.set("comisiones_cobro", null);
    expect(resolveRoles(draft, m)).toEqual({ ok: false, missing: ["comisiones_cobro"] });
  });
  it("inactive cxc_clientes + null nc_garantia → both, in ROLES order, unique", () => {
    const m = fullMapping();
    m.set("cxc_clientes", { accountId: "a", code: "1201", active: false });
    m.set("nc_garantia", null);
    const twice: EntryDraft = { memo: "m", lines: [...draft.lines, { role: "nc_garantia" as const, debit: "1.00", credit: "0.00", description: "y" }].reverse() };
    expect(resolveRoles(twice, m)).toEqual({ ok: false, missing: ["cxc_clientes", "nc_garantia"] });
  });
  it("a role absent from the map is missing too", () => {
    expect(resolveRoles(draft, new Map())).toEqual({ ok: false, missing: ["cxc_clientes", "nc_garantia", "itbms_por_pagar", "comisiones_cobro"] });
  });
});

describe("T-B assertBalanced", () => {
  const reason = (fn: () => void): string => {
    try {
      fn();
    } catch (e) {
      expect(e).toBeInstanceOf(UnbalancedError);
      return (e as UnbalancedError).reason;
    }
    return "none";
  };
  it("balanced → ok", () => {
    expect(() =>
      assertBalanced([
        { debit: "100.00", credit: "0.00" },
        { debit: "0.00", credit: "93.00" },
        { debit: "0", credit: "7" },
      ]),
    ).not.toThrow();
  });
  it("0.01 off → throws descuadre", () => {
    expect(
      reason(() =>
        assertBalanced([
          { debit: "100.00", credit: "0.00" },
          { debit: "0.00", credit: "99.99" },
        ]),
      ),
    ).toBe("descuadre");
  });
  it("both sides → throws", () => {
    expect(reason(() => assertBalanced([{ debit: "1.00", credit: "1.00" }]))).toBe("ambos_lados");
  });
  it("−1.00 → throws", () => {
    expect(
      reason(() =>
        assertBalanced([
          { debit: "-1.00", credit: "0.00" },
          { debit: "0.00", credit: "-1.00" },
        ]),
      ),
    ).toBe("negativo");
  });
  it("1.005 → throws", () => {
    expect(
      reason(() =>
        assertBalanced([
          { debit: "1.005", credit: "0.00" },
          { debit: "0.00", credit: "1.005" },
        ]),
      ),
    ).toBe("decimales");
  });
  it("no lines, a 0/0 line or a malformed amount → throws", () => {
    expect(reason(() => assertBalanced([]))).toBe("sin_lineas");
    expect(reason(() => assertBalanced([{ debit: "0.00", credit: "0.00" }]))).toBe("sin_importe");
    expect(reason(() => assertBalanced([{ debit: "1e2", credit: "0.00" }]))).toBe("formato");
    expect(new UnbalancedError("descuadre", "x").message).toContain("descuadre");
  });
});
