import { describe, expect, it } from "vitest";

import { SERVER_PLAN_CODES, SERVICES_2027, checkServiceParams, monthlyWithVolume, volumeDiscountRate } from "./services-data.js";

describe("Phase 14: Servidores vigilados pricing", () => {
  const plan = (code: string) => SERVICES_2027.find((s) => s.code === code)!;

  it("the datasheet prices: 35 / 65 / 95 per server a month, 150 installation per server", () => {
    expect(SERVER_PLAN_CODES.map((c) => [c, plan(c).price, plan(c).unit, plan(c).chargeType])).toEqual([
      ["servidores_vigilancia", "35.00", "servidor", "mrc"],
      ["servidores_administrado", "65.00", "servidor", "mrc"],
      ["servidores_critico", "95.00", "servidor", "mrc"],
    ]);
    expect([plan("instalacion_servidor").price, plan("instalacion_servidor").chargeType]).toEqual(["150.00", "nrc"]);
    for (const c of SERVER_PLAN_CODES) expect(checkServiceParams(c, plan(c).params)).toBeNull();
  });

  it("−15 % on the monthly price from 10 servers, nothing below", () => {
    const p = plan("servidores_administrado").params;
    expect(volumeDiscountRate(p, 9).toNumber()).toBe(0);
    expect(volumeDiscountRate(p, 10).toNumber()).toBe(0.15);
    expect(monthlyWithVolume("65.00", p, 9)).toBe("585.00");
    expect(monthlyWithVolume("65.00", p, 10)).toBe("552.50");
    expect(monthlyWithVolume("35.00", {}, 12)).toBe("420.00");
  });

  it("a server plan without its volume parameters, or a discount of 100 %, is refused", () => {
    expect(checkServiceParams("servidores_critico", {})).toMatch(/VOLUME_MIN_QTY/);
    expect(checkServiceParams("servidores_critico", { VOLUME_MIN_QTY: "10", VOLUME_DISCOUNT: "1" })).toMatch(/menor que 1/);
  });

  it("no summary promises a time, a speed or round-the-clock attention", () => {
    for (const s of SERVICES_2027) expect(s.summary, s.code).not.toMatch(/24\/7|minutos|\bhoras?\b|Mbps/i);
  });
});
