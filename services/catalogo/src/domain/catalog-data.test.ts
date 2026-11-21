import { describe, expect, it } from "vitest";

import { ADDONS, CONECTA_DESCRIPTION, CONECTA_NAME, LEGACY_CONECTA_NAMES, LINK_ADDON_CODE, PLANS, listPriceOf, planUpgrade } from "./catalog-data.js";

const plan = (code: string) => PLANS.find((p) => p.code === code)!;
const addon = (code: string) => ADDONS.find((a) => a.code === code)!;

describe("catalogue seed data (A2: Conecta = internet gestionado, enlace de reventa cotizado)", () => {
  it("keeps every plan code and price of pricing v2", () => {
    expect(PLANS.map((p) => [p.code, p.type, p.price])).toEqual([
      ["basico", "soporte", "150.00"],
      ["negocio", "soporte", "375.00"],
      ["empresa", "soporte", "550.00"],
      ["conecta", "internet", "79.00"],
    ]);
  });

  it("renames conecta to internet gestionado por sede and describes both link modalities", () => {
    expect(plan("conecta").name).toBe("Conecta: internet gestionado por sede");
    expect(CONECTA_DESCRIPTION).toContain("comodato");
    expect(CONECTA_DESCRIPTION).toContain("monitoreo del enlace");
    expect(CONECTA_DESCRIPTION).toContain("concesión ASEP No. 500");
    expect(CONECTA_DESCRIPTION).toContain("enlace propio del cliente");
    expect(CONECTA_DESCRIPTION).not.toMatch(/no lo vende|no revende/);
  });

  it("keeps the add-on prices and adds the resold link as a monthly, quoted add-on", () => {
    expect(addon("usuario_adicional")).toMatchObject({ price: "20.00", billing: "mensual", pricing: "lista" });
    expect(addon("visita_adicional")).toMatchObject({ price: "40.00", billing: "unico", pricing: "lista" });
    expect(addon(LINK_ADDON_CODE)).toEqual({ code: "enlace_reventa", name: "Enlace de internet (reventa)", price: "0.00", billing: "mensual", pricing: "cotizado" });
  });

  it("upgrades the conecta name only from a known legacy name (an owner edit is never overwritten)", () => {
    for (const legacy of LEGACY_CONECTA_NAMES) expect(planUpgrade(plan("conecta"), legacy)).toEqual({ name: CONECTA_NAME, description: CONECTA_DESCRIPTION });
    expect(planUpgrade(plan("conecta"), "Conecta Plus (nombre del dueño)")).toBeNull();
    expect(planUpgrade(plan("conecta"), CONECTA_NAME)).toBeNull();
    expect(planUpgrade(plan("negocio"), "Conecta: gestión de enlace por sede")).toBeNull();
  });

  it("a quoted add-on has no list price", () => {
    expect(listPriceOf("cotizado", "0.00")).toBeNull();
    expect(listPriceOf("lista", "20.00")).toBe("20.00");
    expect(listPriceOf("lista", null)).toBeNull();
  });
});
