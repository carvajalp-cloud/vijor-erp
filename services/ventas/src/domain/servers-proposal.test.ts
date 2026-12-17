import { describe, expect, it } from "vitest";

import { type ServiceCatalogue, type ServiceCatalogueEntry, ServiceProposalError, computeServiceProposal } from "./serviceProposal.js";

const svc = (code: ServiceCatalogueEntry["code"], unit: ServiceCatalogueEntry["unit"], price: string, internalCost: string, extra: Partial<ServiceCatalogueEntry> = {}): ServiceCatalogueEntry => ({
  code,
  name: code,
  summary: code,
  unit,
  chargeType: "mrc",
  pricing: "lista",
  price,
  internalCost,
  minQty: 1,
  params: {},
  active: true,
  ...extra,
});
const VOL = { VOLUME_MIN_QTY: "10", VOLUME_DISCOUNT: "0.15" };
const CAT: ServiceCatalogue = {
  itbmsRate: "0.07",
  today: "2027-01-15",
  services: [
    svc("vigilado", "sede", "25.00", "1.00", { name: "Internet vigilado" }),
    svc("instalacion", "sede", "125.00", "171.93", { chargeType: "nrc", params: { INSTALLATION_FLOOR: "111.00", EARLY_CANCELLATION_FEE: "150.00" } }),
    svc("servidores_vigilancia", "servidor", "35.00", "5.00", { name: "Servidores vigilados: Vigilancia", params: VOL }),
    svc("servidores_administrado", "servidor", "65.00", "10.00", { name: "Servidores vigilados: Administrado", params: VOL }),
    svc("servidores_critico", "servidor", "95.00", "20.00", { name: "Servidores vigilados: Crítico", params: VOL }),
    svc("instalacion_servidor", "servidor", "150.00", "40.00", { chargeType: "nrc", name: "Instalación por servidor" }),
  ],
  carriers: [],
};
const base = { sites: 1, users: 0, usesOwnInternet: true, isAdmin: false };
const err = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return e instanceof ServiceProposalError ? e.code : String(e);
  }
  return "no error";
};

describe("server proposals (phase 14)", () => {
  it("servers only: one line per plan + installation per server, no site services or site installation", () => {
    const r = computeServiceProposal({ ...base, servers: [{ plan: "servidores_administrado", qty: 3 }] }, CAT);
    expect(r.services).toEqual([]);
    expect(r.lines.map((l) => [l.code, l.chargeType, l.qty, l.unitPrice, l.lineTotal])).toEqual([
      ["servidores_administrado", "mrc", 3, "65.00", "195.00"],
      ["instalacion_servidor", "nrc", 3, "150.00", "450.00"],
    ]);
    expect(r.lines[0]!.description).toBe("Servidores vigilados: Administrado (3 servidores)");
    expect(r.mrc.total).toBe("208.65");
    expect(r.nrc.total).toBe("481.50");
    expect(r.margin.mrcCost).toBe("30.00");
  });

  it("from 10 servers across plans the monthly price drops 15 % on every plan", () => {
    const r = computeServiceProposal({ ...base, servers: [{ plan: "servidores_vigilancia", qty: 6 }, { plan: "servidores_critico", qty: 4 }] }, CAT);
    const [a, b] = r.lines;
    expect([a!.unitPrice, a!.lineTotal, b!.unitPrice, b!.lineTotal]).toEqual(["29.75", "178.50", "80.75", "323.00"]);
    expect(a!.description).toBe("Servidores vigilados: Vigilancia (6 servidores, −15 % por volumen)");
    expect(r.lines.find((l) => l.code === "instalacion_servidor")?.qty).toBe(10);
    expect(r.needsApproval).toBe(false);
  });

  it("servers on top of a package keep the package and its site installation", () => {
    const r = computeServiceProposal({ ...base, preset: "vigilado", servers: [{ plan: "servidores_vigilancia", qty: 1 }] }, CAT);
    expect(r.services).toEqual(["vigilado"]);
    expect(r.lines.map((l) => l.code)).toEqual(["vigilado", "servidores_vigilancia", "instalacion", "instalacion_servidor"]);
  });

  it("refuses a repeated plan, a non-plan code, a zero quantity and internet links on a servers-only proposal", () => {
    expect(err(() => computeServiceProposal({ ...base, servers: [{ plan: "servidores_critico", qty: 1 }, { plan: "servidores_critico", qty: 2 }] }, CAT))).toBe("servidores_invalidos");
    expect(err(() => computeServiceProposal({ ...base, servers: [{ plan: "vigilado" as never, qty: 1 }] }, CAT))).toBe("servidores_invalidos");
    expect(err(() => computeServiceProposal({ ...base, servers: [{ plan: "servidores_critico", qty: 0 }] }, CAT))).toBe("servidores_invalidos");
    expect(err(() => computeServiceProposal({ ...base, usesOwnInternet: false, servers: [{ plan: "servidores_critico", qty: 1 }] }, CAT))).toBe("servidores_invalidos");
  });

  it("a servers-only proposal takes no one-time discount (there is no installation room)", () => {
    expect(err(() => computeServiceProposal({ ...base, servers: [{ plan: "servidores_critico", qty: 2 }], discounts: [{ block: "nrc", amount: "10.00", reason: "cliente" }] }, CAT))).toBe("descuento_bajo_piso");
    const r = computeServiceProposal({ ...base, servers: [{ plan: "servidores_critico", qty: 2 }], discounts: [{ block: "mrc", amount: "10.00", reason: "cliente" }] }, CAT);
    expect(r.needsApproval).toBe(true);
    expect(r.mrc.discount).toBe("10.00");
  });
});
