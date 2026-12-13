import { priceTermsSchema } from "@vijor/events";
import { describe, expect, it } from "vitest";

import { commissionAction, commissionOf, commissionStatusAfter } from "./commission.js";
import {
  type ServiceCatalogue,
  type ServiceCatalogueEntry,
  type ServiceProposalInput,
  ServiceProposalError,
  assertChargeType,
  carrierInForce,
  computeServiceProposal,
  contractFormula,
  firstPaymentFormula,
  formatServiceProposalNumber,
  internetMinPrice,
  once,
  perMonth,
  publicLines,
  servicePriceTerms,
  servicesOf,
  submittedStatus,
} from "./serviceProposal.js";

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

const NAMES: Record<string, string> = {
  vigilado: "Internet vigilado",
  respaldo: "Siempre en línea (gestión del segundo enlace)",
  seguridad: "Seguridad administrada",
  asistente_365: "Asistente por WhatsApp + Microsoft 365 administrado",
  wifi_resenas: "Wifi de clientes con reseñas",
  internet_vijor: "Internet Vijor",
  internet_empresarial: "Internet empresarial",
  microsoft_365: "Microsoft 365",
  instalacion: "Instalación con equipo incluido",
};

const CAT: ServiceCatalogue = {
  itbmsRate: "0.07",
  today: "2027-01-15",
  services: [
    svc("vigilado", "sede", "25.00", "1.00"),
    svc("respaldo", "sede", "20.00", "0.00"),
    svc("seguridad", "sede", "35.00", "8.25"),
    svc("asistente_365", "usuario", "7.00", "3.00"),
    svc("wifi_resenas", "local", "39.00", "1.00"),
    svc("internet_vijor", "enlace", "0.00", "0.00", { pricing: "costo_mas_margen", params: { INTERNET_MIN_MARKUP: "0.35" } }),
    svc("internet_empresarial", "enlace", "0.00", "0.00", { pricing: "costo_mas_margen", params: { INTERNET_MIN_MARKUP: "0.40" } }),
    svc("microsoft_365", "usuario", "0.00", "0.00", { pricing: "costo_mas_margen" }),
    svc("instalacion", "sede", "125.00", "171.93", {
      chargeType: "nrc",
      params: { INSTALLATION_FLOOR: "111.00", GATEWAY_COST: "121.93", INSTALLER_COST: "50.00", EARLY_CANCELLATION_FEE: "150.00" },
    }),
  ].map((s) => ({ ...s, name: NAMES[s.code] ?? s.code })),
  carriers: [
    { code: "op_a", name: "Operador A", resaleAgreementInForce: true, expiresOn: null, active: true },
    { code: "op_b", name: "Operador B", resaleAgreementInForce: false, expiresOn: null, active: true },
    { code: "op_c", name: "Operador C", resaleAgreementInForce: true, expiresOn: "2026-12-31", active: true },
    { code: "op_d", name: "Operador D", resaleAgreementInForce: true, expiresOn: "2027-01-15", active: false },
  ],
};

const base: ServiceProposalInput = { sites: 1, users: 0, usesOwnInternet: true, isAdmin: false };
const run = (x: Partial<ServiceProposalInput>, cat: ServiceCatalogue = CAT) => computeServiceProposal({ ...base, ...x }, cat);
const codeOf = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    if (e instanceof ServiceProposalError) return e.code;
    throw e;
  }
  return "no_error";
};

describe("required cases (ITBMS 7 %, half-up)", () => {
  it("Vigilado: 1 site, own internet → 25.00 + 1.75 = 26.75 a month; installation 133.75 once", () => {
    const r = run({ preset: "vigilado" });
    expect(r.mrc).toEqual({ subtotal: "25.00", discount: "0.00", taxable: "25.00", itbms: "1.75", total: "26.75" });
    expect(r.nrc.total).toBe("133.75");
    expect(r.needsApproval).toBe(false);
  });

  it("Negocio seguro: 1 site, 8 users → MRC 116.00 + 8.12 = 124.12; NRC 125.00 + 8.75 = 133.75; first payment 257.87; 12 months 1623.19", () => {
    const r = run({ preset: "negocio_seguro", users: 8 });
    expect(r.mrc).toEqual({ subtotal: "116.00", discount: "0.00", taxable: "116.00", itbms: "8.12", total: "124.12" });
    expect(r.nrc).toEqual({ subtotal: "125.00", discount: "0.00", taxable: "125.00", itbms: "8.75", total: "133.75" });
    expect(r.firstPayment).toEqual({ nrc: "133.75", mrc: "124.12", total: "257.87" });
    expect(r.contractValue12m).toEqual({ nrc: "133.75", mrcMonthly: "124.12", months: 12, total: "1623.19" });
    expect(firstPaymentFormula(r)).toBe("US$133.75 + US$124.12 = US$257.87");
    expect(contractFormula(r)).toBe("US$133.75 + 12 × US$124.12 = US$1623.19");
    expect(perMonth(r.mrc.total)).toBe("US$124.12 al mes");
    expect(once(r.nrc.total)).toBe("US$133.75 una sola vez");
    expect(r.services).toEqual(["vigilado", "seguridad", "asistente_365"]);
  });

  it("Siempre abierto: own main link, second link at cost 35.00 → 222.25 + 15.56 = 237.81", () => {
    const r = run({ preset: "siempre_abierto", users: 8, internetLinks: [{ site: 1, role: "segundo", carrierCode: "op_a", carrierCost: "35.00" }] });
    expect(r.mrc).toEqual({ subtotal: "222.25", discount: "0.00", taxable: "222.25", itbms: "15.56", total: "237.81" });
    expect(r.nrc.total).toBe("133.75");
    const link = r.lines.find((l) => l.code === "internet_vijor");
    expect(link).toMatchObject({ unitPrice: "47.25", chargeType: "mrc", link: { role: "segundo", carrier: "Operador A" }, lineCost: "35.00", carrierCode: "op_a" });
    expect(link?.description).toBe("Internet Vijor — sede 1 (segundo enlace)");
  });

  it("Internet Vijor: main link at cost 35.00 + Vigilado → 72.25 + 5.06 = 77.31", () => {
    const r = run({ preset: "vigilado", usesOwnInternet: false, internetLinks: [{ site: 1, role: "principal", carrierCode: "op_a", carrierCost: "35.00" }] });
    expect(r.mrc).toEqual({ subtotal: "72.25", discount: "0.00", taxable: "72.25", itbms: "5.06", total: "77.31" });
    expect(r.nrc.total).toBe("133.75");
  });

  it("refuses internet at cost 35.00 priced 45.00 (margen_internet_minimo) and an installation at 100.00 (instalacion_bajo_piso)", () => {
    expect(codeOf(() => run({ usesOwnInternet: false, internetLinks: [{ site: 1, role: "principal", carrierCode: "op_a", carrierCost: "35.00", price: "45.00" }] }))).toBe("margen_internet_minimo");
    expect(codeOf(() => run({ installationPrice: "100.00", isAdmin: true }))).toBe("instalacion_bajo_piso");
  });

  it("two access points at 189.00 go into the NRC only; the MRC does not change and the owner must approve", () => {
    const plain = run({ preset: "negocio_seguro", users: 8 });
    const r = run({ preset: "negocio_seguro", users: 8, equipment: [{ description: "Punto de acceso wifi 6", qty: 2, unitCost: "120.00", unitPrice: "189.00" }] });
    expect(r.mrc).toEqual(plain.mrc);
    expect(r.nrc).toEqual({ subtotal: "503.00", discount: "0.00", taxable: "503.00", itbms: "35.21", total: "538.21" });
    expect(r.lines.at(-1)).toMatchObject({ code: "equipo", chargeType: "nrc", unit: "unidad", qty: 2, lineTotal: "378.00", lineCost: "240.00" });
    expect(r.needsApproval).toBe(true);
    expect(r.approvalReasons).toEqual(["equipos"]);
    expect(submittedStatus(r.needsApproval)).toBe("por_aprobar");
    expect(submittedStatus(plain.needsApproval)).toBe("aprobada");
  });

  it("a line without its charge type is refused (tipo_cargo_requerido), in the catalogue and in a stored line", () => {
    const cat = { ...CAT, services: CAT.services.map((s) => (s.code === "seguridad" ? { ...s, chargeType: undefined } : s)) };
    expect(codeOf(() => run({ preset: "negocio_seguro", users: 1 }, cat))).toBe("tipo_cargo_requerido");
    expect(codeOf(() => assertChargeType({ code: "vigilado" }))).toBe("tipo_cargo_requerido");
    expect(codeOf(() => assertChargeType({ code: "vigilado", chargeType: "mrc" }))).toBe("no_error");
  });
});

describe("content rules", () => {
  it("vigilado and the installation are always there, one per site", () => {
    const r = run({ services: ["seguridad"], sites: 3 });
    expect(r.services).toEqual(["vigilado", "seguridad"]);
    expect(r.lines.map((l) => [l.code, l.qty, l.chargeType])).toEqual([
      ["vigilado", 3, "mrc"],
      ["seguridad", 3, "mrc"],
      ["instalacion", 3, "nrc"],
    ]);
    expect(r.lines[0]?.description).toBe("Internet vigilado (3 sedes)");
    expect(r.lines[2]?.description).toBe("Instalación con equipo incluido (3 sedes)");
    expect(r.nrc.subtotal).toBe("375.00");
    expect(servicesOf({})).toEqual(["vigilado"]);
  });

  it("per-user and per-local units, plural texts", () => {
    const r = run({ preset: "siempre_abierto", users: 1, ownSecondLink: { description: "Fibra propia del cliente" }, sites: 2 });
    expect(r.lines.find((l) => l.code === "asistente_365")?.description).toBe("Asistente por WhatsApp + Microsoft 365 administrado (1 usuario)");
    expect(r.lines.find((l) => l.code === "wifi_resenas")?.description).toBe("Wifi de clientes con reseñas (2 locales)");
  });

  it("respaldo needs a second link on every site, or the customer's own second link", () => {
    expect(codeOf(() => run({ services: ["respaldo"] }))).toBe("respaldo_sin_segundo_enlace");
    expect(codeOf(() => run({ services: ["respaldo"], ownSecondLink: { description: "  " } }))).toBe("respaldo_sin_segundo_enlace");
    expect(codeOf(() => run({ services: ["respaldo"], ownSecondLink: { description: "Cable del cliente" } }))).toBe("no_error");
    expect(codeOf(() => run({ services: ["respaldo"], sites: 2, internetLinks: [{ site: 1, role: "segundo", carrierCode: "op_a", carrierCost: "30.00" }] }))).toBe("respaldo_sin_segundo_enlace");
  });

  it("asistente_365 needs at least one user", () => {
    expect(codeOf(() => run({ preset: "negocio_seguro", users: 0 }))).toBe("usuarios_requeridos");
    expect(codeOf(() => run({ users: -1 }))).toBe("usuarios_requeridos");
    expect(codeOf(() => run({ users: 1.5 }))).toBe("usuarios_requeridos");
  });

  it("sites from 1 to 50", () => {
    expect(codeOf(() => run({ sites: 0 }))).toBe("sedes_invalidas");
    expect(codeOf(() => run({ sites: 51 }))).toBe("sedes_invalidas");
    expect(codeOf(() => run({ sites: 1.5 }))).toBe("sedes_invalidas");
  });

  it("only the pickable services are picked by hand; an inactive or missing service is refused", () => {
    expect(codeOf(() => run({ services: ["internet_vijor"] }))).toBe("servicio_invalido");
    expect(codeOf(() => run({ services: ["instalacion"] }))).toBe("servicio_invalido");
    const off = { ...CAT, services: CAT.services.map((s) => (s.code === "seguridad" ? { ...s, active: false } : s)) };
    expect(codeOf(() => run({ services: ["seguridad"] }, off))).toBe("servicio_no_disponible");
    const missing = { ...CAT, services: CAT.services.filter((s) => s.code !== "vigilado") };
    expect(codeOf(() => run({}, missing))).toBe("servicio_no_disponible");
  });
});

describe("Internet Vijor", () => {
  const link = (x: Record<string, unknown> = {}) => ({ site: 1, role: "principal" as const, carrierCode: "op_a", carrierCost: "35.00", ...x });

  it("price = cost × 1.35 half-up; a higher price is kept", () => {
    expect(internetMinPrice("35.00", "0.35")).toBe("47.25");
    expect(internetMinPrice("33.33", "0.35")).toBe("45.00");
    const r = run({ usesOwnInternet: false, internetLinks: [link({ price: "50.00" })] });
    expect(r.lines.find((l) => l.code === "internet_vijor")?.unitPrice).toBe("50.00");
    expect(r.margin.internetCost).toBe("35.00");
  });

  it("the markup comes from the catalogue version (default 0.35 when absent)", () => {
    const cat = { ...CAT, services: CAT.services.map((s) => (s.code === "internet_vijor" ? { ...s, params: { INTERNET_MIN_MARKUP: "0.40" } } : s)) };
    expect(run({ usesOwnInternet: false, internetLinks: [link()] }, cat).mrc.subtotal).toBe("74.00");
    const none = { ...CAT, services: CAT.services.map((s) => (s.code === "internet_vijor" ? { ...s, params: {} } : s)) };
    expect(run({ usesOwnInternet: false, internetLinks: [link()] }, none).mrc.subtotal).toBe("72.25");
  });

  it("a carrier without an agreement in force (unchecked, expired, inactive, unknown) is refused", () => {
    for (const carrierCode of ["op_b", "op_c", "op_d", "op_z"]) expect(codeOf(() => run({ usesOwnInternet: false, internetLinks: [link({ carrierCode })] }))).toBe("operador_sin_convenio");
    expect(carrierInForce({ code: "x", name: "X", resaleAgreementInForce: true, expiresOn: "2027-01-15", active: true }, "2027-01-15")).toBe(true);
    expect(carrierInForce(undefined, "2027-01-15")).toBe(false);
  });

  it("refuses a bad cost, a typed price that is not money, a foreign site and two links of the same role", () => {
    expect(codeOf(() => run({ usesOwnInternet: false, internetLinks: [link({ carrierCost: "0" })] }))).toBe("enlace_invalido");
    expect(codeOf(() => run({ usesOwnInternet: false, internetLinks: [link({ carrierCost: "35" + "." + "123" })] }))).toBe("enlace_invalido");
    expect(codeOf(() => run({ usesOwnInternet: false, internetLinks: [link({ price: "cincuenta" })] }))).toBe("margen_internet_minimo");
    expect(codeOf(() => run({ usesOwnInternet: false, internetLinks: [link({ site: 2 })] }))).toBe("sede_invalida");
    expect(codeOf(() => run({ usesOwnInternet: false, internetLinks: [link(), link()] }))).toBe("enlace_duplicado");
  });

  it("without own internet every site needs its main link; with own internet a main link does not apply", () => {
    expect(codeOf(() => run({ usesOwnInternet: false }))).toBe("enlace_principal_requerido");
    expect(codeOf(() => run({ usesOwnInternet: true, internetLinks: [link()] }))).toBe("enlace_principal_no_aplica");
  });
});

describe("installation", () => {
  it("only an admin lowers it, never below 111.00; above the list price is fine; a lower price needs approval", () => {
    expect(codeOf(() => run({ installationPrice: "115.00" }))).toBe("instalacion_solo_admin");
    expect(codeOf(() => run({ installationPrice: "110.99", isAdmin: true }))).toBe("instalacion_bajo_piso");
    expect(codeOf(() => run({ installationPrice: "12x" }))).toBe("instalacion_bajo_piso");
    const r = run({ installationPrice: "111.00", isAdmin: true });
    expect(r.nrc.subtotal).toBe("111.00");
    expect(r.approvalReasons).toEqual(["instalacion_rebajada"]);
    expect(run({ installationPrice: "140.00" }).needsApproval).toBe(false);
  });

  it("the floor and the early-cancellation fee come from the catalogue (defaults 111.00 / 150.00)", () => {
    const cat = { ...CAT, services: CAT.services.map((s) => (s.code === "instalacion" ? { ...s, params: {} } : s)) };
    expect(codeOf(() => run({ installationPrice: "110.00", isAdmin: true }, cat))).toBe("instalacion_bajo_piso");
    expect(run({}, cat).earlyCancellationFee).toBe("150.00");
    expect(run({}).earlyCancellationFee).toBe("150.00");
  });
});

describe("equipment", () => {
  const eq = (x: Record<string, unknown> = {}) => ({ description: "Punto de acceso", qty: 1, unitCost: "100.00", unitPrice: "150.00", ...x });
  it("validates description, quantity, cost and price, and caps the lines", () => {
    expect(codeOf(() => run({ equipment: [eq({ description: " " })] }))).toBe("equipo_invalido");
    expect(codeOf(() => run({ equipment: [eq({ description: "x".repeat(201) })] }))).toBe("equipo_invalido");
    expect(codeOf(() => run({ equipment: [eq({ qty: 0 })] }))).toBe("equipo_invalido");
    expect(codeOf(() => run({ equipment: [eq({ unitPrice: "0.00" })] }))).toBe("equipo_invalido");
    expect(codeOf(() => run({ equipment: [eq({ unitCost: "-1" })] }))).toBe("equipo_invalido");
    expect(codeOf(() => run({ equipment: Array.from({ length: 31 }, () => eq()) }))).toBe("equipo_invalido");
  });
});

describe("O2: Internet empresarial and Microsoft 365 licences", () => {
  const link = (x: Record<string, unknown> = {}) => ({ site: 1, role: "principal" as const, carrierCode: "op_a", carrierCost: "100.00", ...x });
  const lic = (x: Record<string, unknown> = {}) => ({ description: "Business Standard", qty: 5, unitCost: "12.50", unitPrice: "14.00", ...x });

  it("a dedicated link is Internet empresarial, with its own markup, carrier rule and the main-link check", () => {
    const r = run({ usesOwnInternet: false, internetLinks: [link({ dedicated: true })] });
    const l = r.lines.find((x) => x.code === "internet_empresarial");
    expect(l).toMatchObject({ unitPrice: "140.00", lineCost: "100.00", carrierCode: "op_a", description: "Internet empresarial — sede 1", chargeType: "mrc" });
    expect(r.lines.some((x) => x.code === "internet_vijor")).toBe(false);
    expect(codeOf(() => run({ usesOwnInternet: false, internetLinks: [link({ dedicated: true, price: "139.99" })] }))).toBe("margen_internet_minimo");
    expect(codeOf(() => run({ usesOwnInternet: false, internetLinks: [link({ dedicated: true, carrierCode: "op_b" })] }))).toBe("operador_sin_convenio");
    const off = { ...CAT, services: CAT.services.filter((s) => s.code !== "internet_empresarial") };
    expect(codeOf(() => run({ usesOwnInternet: false, internetLinks: [link({ dedicated: true })] }, off))).toBe("servicio_no_disponible");
  });

  it("the monthly discount never touches a resold link", () => {
    expect(codeOf(() => run({ usesOwnInternet: false, internetLinks: [link({ dedicated: true })], discounts: [{ block: "mrc", amount: "26.00", reason: "cliente grande" }] }))).toBe("descuento_excede");
  });

  it("licences are monthly lines, never below their cost, capped at 10 lines", () => {
    const r = run({ licenses: [lic()] });
    expect(r.lines.find((x) => x.code === "microsoft_365")).toMatchObject({ chargeType: "mrc", unit: "usuario", qty: 5, unitPrice: "14.00", lineTotal: "70.00", lineCost: "62.50", description: "Microsoft 365 — Business Standard (5 usuarios)" });
    expect(r.mrc.subtotal).toBe("95.00");
    expect(r.needsApproval).toBe(false);
    expect(codeOf(() => run({ licenses: [lic({ unitPrice: "12.49" })] }))).toBe("licencia_invalida");
    expect(codeOf(() => run({ licenses: [lic({ qty: 0 })] }))).toBe("licencia_invalida");
    expect(codeOf(() => run({ licenses: [lic({ description: " " })] }))).toBe("licencia_invalida");
    expect(codeOf(() => run({ licenses: Array.from({ length: 11 }, () => lic()) }))).toBe("licencia_invalida");
    const off = { ...CAT, services: CAT.services.filter((s) => s.code !== "microsoft_365") };
    expect(codeOf(() => run({ licenses: [lic()] }, off))).toBe("servicio_no_disponible");
  });
});

describe("discounts (one block, never the total; approved by the owner)", () => {  it("an MRC discount lowers only the MRC and needs approval", () => {
    const r = run({ preset: "negocio_seguro", users: 8, discounts: [{ block: "mrc", amount: "16.00", reason: "Cliente referido" }] });
    expect(r.mrc).toEqual({ subtotal: "116.00", discount: "16.00", taxable: "100.00", itbms: "7.00", total: "107.00" });
    expect(r.nrc.total).toBe("133.75");
    expect(r.approvalReasons).toEqual(["descuento"]);
  });

  it("an NRC discount never takes the installation below 111.00 per site", () => {
    expect(run({ sites: 2, discounts: [{ block: "nrc", amount: "28.00", reason: "Dos sedes" }] }).nrc.taxable).toBe("222.00");
    expect(codeOf(() => run({ sites: 2, discounts: [{ block: "nrc", amount: "28.01", reason: "Dos sedes" }] }))).toBe("descuento_bajo_piso");
  });

  it("an MRC discount never eats the internet's minimum price", () => {
    const links = [{ site: 1, role: "principal" as const, carrierCode: "op_a", carrierCost: "35.00" }];
    expect(codeOf(() => run({ usesOwnInternet: false, internetLinks: links, discounts: [{ block: "mrc", amount: "25.01", reason: "x" }] }))).toBe("descuento_excede");
  });

  it("refuses a second discount on a block, a block that is not NRC or MRC, a zero amount and an empty reason", () => {
    const two = [
      { block: "mrc" as const, amount: "1.00", reason: "a" },
      { block: "mrc" as const, amount: "1.00", reason: "b" },
    ];
    expect(codeOf(() => run({ discounts: two }))).toBe("descuento_invalido");
    expect(codeOf(() => run({ discounts: [{ block: "total" as never, amount: "1.00", reason: "a" }] }))).toBe("descuento_invalido");
    expect(codeOf(() => run({ discounts: [{ block: "mrc", amount: "0", reason: "a" }] }))).toBe("descuento_invalido");
    expect(codeOf(() => run({ discounts: [{ block: "mrc", amount: "1.00", reason: " " }] }))).toBe("descuento_invalido");
  });
});

describe("margin, snapshot and texts", () => {
  it("internal margin per block (admin only)", () => {
    const r = run({ preset: "negocio_seguro", users: 8 });
    // MRC cost: 1.00 + 8.25 + 8 × 3.00 = 33.25; NRC cost: 121.93 + 50.00
    expect(r.margin).toEqual({ mrcMonthly: "82.75", nrc: "-46.93", mrcCost: "33.25", nrcCost: "171.93", internetCost: "0.00" });
  });

  it("the snapshot parses as PriceTerms, keeps NRC/MRC per line and carries no internal cost; public lines drop the carrier", () => {
    const input = { ...base, preset: "siempre_abierto" as const, users: 8, internetLinks: [{ site: 1, role: "segundo" as const, carrierCode: "op_a", carrierCost: "35.00" }] };
    const r = computeServiceProposal(input, CAT);
    const terms = servicePriceTerms(input, r, new Date("2027-01-15T15:00:00Z"), "0.07");
    expect(priceTermsSchema.safeParse(terms).success).toBe(true);
    const s = terms.services;
    expect(s?.lines.every((l) => l.chargeType === "nrc" || l.chargeType === "mrc")).toBe(true);
    expect(JSON.stringify(terms)).not.toMatch(/lineCost|carrierCode|171\.93/);
    expect(s).toMatchObject({ firstPayment: "371.56", contractValue: "2987.47", termMonths: 12, earlyCancellationFee: "150.00", usesOwnInternet: true });
    expect(JSON.stringify(publicLines(s ?? { lines: [] }))).not.toContain("Operador A");
    expect(JSON.stringify(s)).toContain("Operador A");
  });

  it("number format", () => {
    expect(formatServiceProposalNumber(2027, 7)).toBe("PS-2027-0007");
  });
});

describe("commission", () => {
  it("Negocio seguro: one month of MRC (116.00); the installation margin is negative, so no NRC part", () => {
    const r = run({ preset: "negocio_seguro", users: 8 });
    expect(commissionOf({ eligible: true, mrcTaxable: r.mrc.taxable, internetCost: r.margin.internetCost, nrcTaxable: r.nrc.taxable, nrcCost: r.margin.nrcCost })).toEqual({ mrcPart: "116.00", nrcPart: "0.00", total: "116.00" });
  });

  it("Siempre abierto with a resold second link: 175.00 + the link's margin 12.25 = 187.25", () => {
    const r = run({ preset: "siempre_abierto", users: 8, internetLinks: [{ site: 1, role: "segundo", carrierCode: "op_a", carrierCost: "35.00" }] });
    expect(commissionOf({ eligible: true, mrcTaxable: r.mrc.taxable, internetCost: r.margin.internetCost, nrcTaxable: r.nrc.taxable, nrcCost: r.margin.nrcCost }).total).toBe("187.25");
  });

  it("10 % of the NRC margin when equipment has margin; the partner earns nothing", () => {
    expect(commissionOf({ eligible: true, mrcTaxable: "25.00", internetCost: "0.00", nrcTaxable: "503.00", nrcCost: "411.93" })).toEqual({ mrcPart: "25.00", nrcPart: "9.11", total: "34.11" });
    expect(commissionOf({ eligible: false, mrcTaxable: "116.00", internetCost: "0.00", nrcTaxable: "125.00", nrcCost: "0.00" }).total).toBe("0.00");
  });

  it("held until 3 paid invoices; then released, paid or void by the admin", () => {
    expect(commissionStatusAfter("por_pagar", 2)).toBe("por_pagar");
    expect(commissionStatusAfter("por_pagar", 3)).toBe("liberada");
    expect(commissionStatusAfter("pagada", 5)).toBe("pagada");
    expect(commissionAction("liberada", "pagar")).toBe("pagada");
    expect(commissionAction("por_pagar", "anular")).toBe("anulada");
    expect(() => commissionAction("por_pagar", "pagar")).toThrow(/No se puede pagar/);
    expect(() => commissionAction("pagada", "anular")).toThrow();
  });
});
