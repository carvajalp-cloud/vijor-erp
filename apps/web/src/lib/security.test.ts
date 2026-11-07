import { describe, expect, it } from "vitest";

import { SECURITY_ITEM_KEYS, securityItems } from "./security";

describe("securityItems", () => {
  it("returns nothing when no security promise is implemented (the title is hidden too)", () => {
    expect(securityItems(new Set())).toEqual([]);
    expect(securityItems(new Set(["precios_planes", "combo_10"]))).toEqual([]);
  });
  it("returns the implemented keys in the fixed order, whatever the order of the flags", () => {
    expect(securityItems(new Set(["mfa_cuentas", "respuesta_remota_2h"]))).toEqual(["respuesta_remota_2h", "mfa_cuentas"]);
    expect(securityItems(new Set(["aviso_incidentes_seguridad"]))).toEqual(["aviso_incidentes_seguridad"]);
  });
  it("returns all five when every flag is on", () => {
    expect(securityItems(new Set([...SECURITY_ITEM_KEYS].reverse()))).toEqual([...SECURITY_ITEM_KEYS]);
  });
});
