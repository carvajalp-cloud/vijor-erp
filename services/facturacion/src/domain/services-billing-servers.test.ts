import type { ServicesTerms } from "@vijor/events";
import { describe, expect, it } from "vitest";

import { servicesInstallmentLines, servicesOneTimeLines } from "./services-billing.js";

// Phase 14: a servers-only snapshot is billed like any 2027 services contract (lines by code, from the signed snapshot)
const servers = (nrcInstallments: number): ServicesTerms => ({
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
  conditions: { nrcInstallments, firstMonthFree: false, guaranteeDays: 30, noticeDays: 30, relocationFee: "0.00", equipmentReplacementFee: "130.00" },
});

describe("servers-only services contract (Phase 14)", () => {
  it("bills the server installation once, with its code and quantity", () => {
    const lines = servicesOneTimeLines(servers(1), "s1");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ code: "instalacion_servidor", qty: "2", amount: "300.00", source: "servicios" });
  });

  it("splits the server installation in the page's instalments", () => {
    const lines = servicesInstallmentLines(servers(3), "s1");
    expect(lines.map((l) => l.amount)).toEqual(["100.00", "100.00", "100.00"]);
  });
});
