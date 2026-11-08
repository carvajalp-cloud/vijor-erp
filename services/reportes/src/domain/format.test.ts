import { describe, expect, it } from "vitest";

import { equipmentTypeLabel, fmtDate, fmtMinutes, fmtMoney, fmtPercent, fmtShortDate, periodLabel, statusLabel } from "./format.js";

describe("format (es-PA, §8.1)", () => {
  it("fmtMoney", () => {
    expect(fmtMoney("1234.5")).toBe("$1,234.50");
    expect(fmtMoney("0")).toBe("$0.00");
    expect(fmtMoney("-45.25")).toBe("-$45.25");
    expect(fmtMoney("-0.001")).toBe("$0.00");
    expect(fmtMoney("1000000")).toBe("$1,000,000.00");
  });
  it("fmtPercent", () => {
    expect(fmtPercent(66.7)).toBe("66.7 %");
    expect(fmtPercent(100)).toBe("100 %");
    expect(fmtPercent(0)).toBe("0 %");
  });
  it("periodLabel", () => {
    expect(periodLabel("2026-11")).toBe("noviembre de 2026");
    expect(periodLabel("2027-01")).toBe("enero de 2027");
  });
  it("fmtDate / fmtShortDate from a Date (Panamá date), a PA day or an ISO instant", () => {
    expect(fmtDate(new Date("2026-12-01T13:00:00Z"))).toBe("1 de diciembre de 2026");
    expect(fmtDate(new Date("2026-12-01T04:00:00Z"))).toBe("30 de noviembre de 2026");
    expect(fmtDate("2026-12-01")).toBe("1 de diciembre de 2026");
    expect(fmtShortDate(new Date("2026-12-01T13:00:00Z"))).toBe("01/12/2026");
    expect(fmtShortDate("2026-12-01T04:00:00.000Z")).toBe("30/11/2026");
    expect(fmtShortDate("2026-12-01")).toBe("01/12/2026");
    expect(() => fmtDate("mañana")).toThrow(RangeError);
  });
  it("fmtMinutes", () => {
    expect(fmtMinutes(80)).toBe("1 h 20 min");
    expect(fmtMinutes(45)).toBe("45 min");
    expect(fmtMinutes(0)).toBe("0 min");
    expect(fmtMinutes(120)).toBe("2 h");
    expect(fmtMinutes(-3)).toBe("0 min");
  });
  it("statusLabel", () => {
    expect(statusLabel("factura", "pendiente")).toBe("Pendiente");
    expect(statusLabel("factura", "emitida")).toBe("Pendiente");
    expect(statusLabel("factura", "vencida")).toBe("Vencida");
    expect(statusLabel("factura", "pagada")).toBe("Pagada");
    expect(statusLabel("factura", "acreditada")).toBe("Acreditada");
    expect(statusLabel("ticket", "nuevo")).toBe("Nuevo");
    expect(statusLabel("ticket", "asignado")).toBe("Asignado");
    expect(statusLabel("ticket", "en_proceso")).toBe("En proceso");
    expect(statusLabel("ticket", "esperando_cliente")).toBe("Esperando tu respuesta");
    expect(statusLabel("ticket", "en_sitio")).toBe("En sitio");
    expect(statusLabel("ticket", "resuelto")).toBe("Resuelto");
    expect(statusLabel("ticket", "cerrado")).toBe("Cerrado");
    expect(statusLabel("ticket", "raro")).toBe("raro");
  });
  it("equipmentTypeLabel", () => {
    const expected: Record<string, string> = {
      computadora: "Computadoras",
      laptop: "Laptops",
      servidor: "Servidores",
      router: "Routers",
      switch: "Switches",
      ap: "Puntos de acceso",
      impresora: "Impresoras",
      ups: "UPS",
      camara: "Cámaras",
      otro: "Otros",
    };
    for (const [k, v] of Object.entries(expected)) expect(equipmentTypeLabel(k)).toBe(v);
    expect(equipmentTypeLabel("tostadora")).toBe("Otros");
  });
});
