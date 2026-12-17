import { describe, expect, it } from "vitest";

import { SERVICES_2027, checkServiceParams, serviceListPrice, serviceVersionChanged } from "./services-data.js";

describe("A4 services 2027 catalogue", () => {
  it("has the owner's prices, units, charge types and internal costs", () => {
    const by = Object.fromEntries(SERVICES_2027.map((s) => [s.code, s]));
    expect(Object.keys(by).filter((c) => !c.includes("servidor"))).toEqual(["vigilado", "respaldo", "seguridad", "asistente_365", "wifi_resenas", "internet_vijor", "instalacion", "internet_empresarial", "microsoft_365", "equipo"]);
    expect(by.internet_empresarial).toMatchObject({ pricing: "costo_mas_margen", chargeType: "mrc", params: { INTERNET_MIN_MARKUP: "0.35" } });
    expect(by.microsoft_365).toMatchObject({ pricing: "costo_mas_margen", chargeType: "mrc", unit: "usuario" });
    expect(by.equipo).toMatchObject({ pricing: "costo_mas_margen", chargeType: "nrc", unit: "unidad" });
    expect([by.vigilado?.price, by.respaldo?.price, by.seguridad?.price, by.asistente_365?.price, by.wifi_resenas?.price, by.instalacion?.price]).toEqual(["25.00", "20.00", "35.00", "7.00", "39.00", "125.00"]);
    expect([by.vigilado?.internalCost, by.respaldo?.internalCost, by.seguridad?.internalCost, by.asistente_365?.internalCost, by.wifi_resenas?.internalCost]).toEqual(["1.00", "0.00", "8.25", "3.00", "1.00"]);
    expect(by.instalacion).toMatchObject({ chargeType: "nrc", internalCost: "171.93", params: { INSTALLATION_FLOOR: "111.00", GATEWAY_COST: "121.93", INSTALLER_COST: "50.00", EARLY_CANCELLATION_FEE: "150.00" } });
    expect(by.internet_vijor).toMatchObject({ pricing: "costo_mas_margen", params: { INTERNET_MIN_MARKUP: "0.35" } });
    expect(by.asistente_365?.unit).toBe("usuario");
    expect(SERVICES_2027.filter((s) => s.code !== "instalacion" && s.code !== "instalacion_servidor" && s.code !== "equipo").every((s) => s.chargeType === "mrc")).toBe(true);
    for (const s of SERVICES_2027) expect(checkServiceParams(s.code, s.params)).toBeNull();
  });

  it("no customer text promises speeds, SLA credits or 24/7", () => {
    for (const s of SERVICES_2027) expect(`${s.name} ${s.summary}`).not.toMatch(/mbps|velocidad|crédito|credito|sla|24\/7|24 horas/i);
  });

  it("a version opens only when price, internal cost or a parameter changes", () => {
    const v = { price: "25.00", internalCost: "1.00", params: { A: "0.35" } };
    expect(serviceVersionChanged(null, v)).toBe(true);
    expect(serviceVersionChanged(v, { price: "25", internalCost: "1.0", params: { A: "0.350" } })).toBe(false);
    expect(serviceVersionChanged(v, { ...v, price: "26.00" })).toBe(true);
    expect(serviceVersionChanged(v, { ...v, internalCost: "2.00" })).toBe(true);
    expect(serviceVersionChanged(v, { ...v, params: { A: "0.40" } })).toBe(true);
    expect(serviceVersionChanged(v, { ...v, params: { A: "0.35", B: "1" } })).toBe(true);
  });

  it("list price is null for cost + margin; parameter checks", () => {
    expect(serviceListPrice("costo_mas_margen", "0.00")).toBeNull();
    expect(serviceListPrice("lista", "25.00")).toBe("25.00");
    expect(checkServiceParams("x", { bad_key: "1" })).toMatch(/parámetro/);
    expect(checkServiceParams("x", { OK: "-1" })).toMatch(/valor/);
    expect(checkServiceParams("internet_vijor", {})).toMatch(/INTERNET_MIN_MARKUP/);
    expect(checkServiceParams("internet_empresarial", {})).toMatch(/INTERNET_MIN_MARKUP/);
    expect(checkServiceParams("instalacion", {})).toMatch(/INSTALLATION_FLOOR/);
  });
});
