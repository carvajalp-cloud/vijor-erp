import type { ServicesTerms } from "@vijor/events";
import { describe, expect, it } from "vitest";

import { SERVICES_TEMPLATE_VERSION_A5, SERVICES_TEMPLATE_VERSION_A6, templateFor } from "../../domain/contract.js";

import { type ContractView, annexC, annexCHtml, clauses } from "./contract.html.js";

const base: ServicesTerms = {
  sites: 1,
  users: 0,
  usesOwnInternet: true,
  lines: [
    { code: "servidores_administrado", description: "Servidor administrado (2 servidores)", chargeType: "mrc", unit: "servidor", qty: 2, unitPrice: "65.00", lineTotal: "130.00" },
    { code: "instalacion_servidor", description: "Instalación por servidor", chargeType: "nrc", unit: "servidor", qty: 2, unitPrice: "150.00", lineTotal: "300.00" },
  ],
  nrc: { subtotal: "300.00", discount: "0.00", taxable: "300.00", itbms: "21.00", total: "321.00" },
  mrc: { subtotal: "130.00", discount: "0.00", taxable: "130.00", itbms: "9.10", total: "139.10" },
  firstPayment: "460.10",
  contractValue: "1990.20",
  termMonths: 12,
  earlyCancellationFee: "0.00",
  conditions: { nrcInstallments: 3, firstMonthFree: false, guaranteeDays: 30, noticeDays: 30, relocationFee: "0.00", equipmentReplacementFee: "130.00" },
};
const view = (s: ServicesTerms) => ({ quoteNumber: "PS-2027-0002", priceTerms: { pricedAt: "2027-02-15T15:00:00.000Z", currency: "USD", itbmsRate: "0.07", services: s } }) as unknown as ContractView;

describe("contract template 2027-01-A6 (Anexo C, servers)", () => {
  it("is chosen only when the snapshot has a server plan line", () => {
    expect(templateFor({ services: base })).toBe(SERVICES_TEMPLATE_VERSION_A6);
    const noServers = { ...base, lines: [{ code: "vigilado", description: "Internet vigilado", chargeType: "mrc" as const, unit: "sede", qty: 1, unitPrice: "25.00", lineTotal: "25.00" }] };
    expect(templateFor({ services: noServers })).toBe(SERVICES_TEMPLATE_VERSION_A5);
  });

  it("refers to Anexo C from the clauses", () => {
    const t = clauses(view(base)).map((c) => c.text).join("\n");
    expect(t).toContain("Anexo C (Servidores)");
  });

  it("prints no response times while the flag was off", () => {
    const items = annexC(false);
    expect(items.map((x) => x.key)).not.toContain("tiempos");
    const html = annexCHtml(items);
    expect(html).toContain("Anexo C — Servidores");
    expect(html).toContain("Ventana de mantenimiento");
    expect(html).not.toContain("15 minutos");
    expect(html).not.toMatch(/24\/7|SLA/);
    expect(items.every((x) => x.review === "pendiente revisión de abogado")).toBe(true);
  });

  it("prints the response times only when the snapshot says the flag was on", () => {
    expect(annexCHtml(annexC(true))).toContain("Servidor caído o señal de ataque");
    expect(annexCHtml([])).toBe("");
  });
});
