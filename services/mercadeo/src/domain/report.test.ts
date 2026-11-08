import { describe, expect, it } from "vitest";

import {
  ATTRIBUTION_CSV_HEADERS,
  attributionCsvFilename,
  attributionCsvRows,
  attributionReport,
  funnelByLead,
  revenueEffect,
  type LeadFacts,
  type RevenueInput,
} from "./report.js";
import type { ChannelKey } from "./touch.js";

const effects = (accountId: string, rs: RevenueInput[]) => rs.map((r) => ({ accountId, ...revenueEffect(r) }));

/** T-AR fixture: A, B, C, D (+ E for the second contract of A's account). */
function fixture(withE: boolean) {
  const revenue = [
    ...effects("acc-A", [
      { kind: "factura", subtotal: "375.00", discount: "0.00" },
      { kind: "pago", amount: "401.25", paymentKind: "automatico" },
      { kind: "pago", amount: "26.25", paymentKind: "retencion" },
    ]),
    ...effects("acc-D", [
      { kind: "factura", subtotal: "400.00", discount: "25.00" },
      { kind: "nota_credito", subtotal: "375.00" },
      { kind: "pago", amount: "401.25", paymentKind: "pagina" },
      { kind: "reembolso", amount: "401.25", status: "aprobado" },
      { kind: "reembolso", amount: "10.00", status: "rechazado" },
    ]),
    ...effects("acc-unknown", [{ kind: "factura", subtotal: "999.00", discount: "0.00" }]),
    ...(withE ? effects("acc-A", [{ kind: "factura", subtotal: "85.00", discount: "0.00" }]) : []),
  ];
  const money = funnelByLead({
    contracts: [{ leadId: "A", monthlyTotal: "401.25" }, { leadId: "D", monthlyTotal: "401.25" }, ...(withE ? [{ leadId: "E", monthlyTotal: "90.95" }] : [])],
    accounts: [
      { accountId: "acc-A", leadId: "A" },
      { accountId: "acc-D", leadId: "D" },
      { accountId: "acc-unknown", leadId: null },
    ],
    revenue,
  });
  const lead = (leadId: string, firstChannel: ChannelKey, lastChannel: ChannelKey, over: Partial<LeadFacts>): LeadFacts => ({
    leadId,
    stage: "nuevo",
    need: "soporte",
    source: "web",
    createdAt: new Date("2026-11-09T15:00:00Z"),
    firstChannel,
    lastChannel,
    visitRequested: false,
    quoteSent: false,
    ...(money.get(leadId) ?? { contracts: 0, signedMonthly: "0.00", invoicedNet: "0.00", collected: "0.00" }),
    ...over,
  });
  const leads = [
    lead("A", "pagado", "redes_sociales", {
      first: { source: "google", medium: "cpc", campaign: "demo6" },
      last: { source: "facebook", medium: "social" },
      firstCampaign: "demo6",
      visitRequested: true,
      quoteSent: true,
    }),
    lead("B", "busqueda_organica", "busqueda_organica", { first: { referrer: "https://www.google.com/" }, last: { referrer: "https://www.google.com/" }, quoteSent: true }),
    lead("C", "whatsapp", "whatsapp", { source: "whatsapp", visitRequested: true }),
    lead("D", "directo", "directo", { visitRequested: true, quoteSent: true }),
    ...(withE ? [lead("E", "directo", "directo", { lastCampaign: "DEMO6" })] : []),
  ];
  return { leads, money };
}

const NAMES = new Map([["demo6", "Demo fase 6"]]);
const brief = (r: ReturnType<typeof attributionReport>) => r.rows.map((x) => [x.key, x.leads, x.contracts, x.signedMonthly, x.invoicedNet, x.collected]);

describe("revenueEffect (D32)", () => {
  it("invoice net = subtotal − discount, credit note negative, cash per kind and status", () => {
    expect(revenueEffect({ kind: "factura", subtotal: "400.00", discount: "25.00" })).toEqual({ net: "375.00", collected: "0.00" });
    expect(revenueEffect({ kind: "nota_credito", subtotal: "375.00" })).toEqual({ net: "-375.00", collected: "0.00" });
    expect(revenueEffect({ kind: "pago", amount: "401.25", paymentKind: "manual" })).toEqual({ net: "0.00", collected: "401.25" });
    expect(revenueEffect({ kind: "pago", amount: "26.25", paymentKind: "retencion" })).toEqual({ net: "0.00", collected: "0.00" });
    expect(revenueEffect({ kind: "reembolso", amount: "50.00", status: "manual" })).toEqual({ net: "0.00", collected: "-50.00" });
    expect(revenueEffect({ kind: "reembolso", amount: "50.00", status: "rechazado" })).toEqual({ net: "0.00", collected: "0.00" });
  });
});

describe("attributionReport (T-AR)", () => {
  it("funnel per lead: A keeps 375.00 / 401.25 despite the retention; D nets to 0.00", () => {
    const { money } = fixture(false);
    expect(money.get("A")).toEqual({ contracts: 1, signedMonthly: "401.25", invoicedNet: "375.00", collected: "401.25" });
    expect(money.get("D")).toEqual({ contracts: 1, signedMonthly: "401.25", invoicedNet: "0.00", collected: "0.00" });
    expect(money.has("B")).toBe(false);
  });
  it("primer / canal", () => {
    const r = attributionReport(fixture(false).leads, "primer", "canal", NAMES);
    expect(brief(r)).toEqual([
      ["directo", 1, 1, "401.25", "0.00", "0.00"],
      ["pagado", 1, 1, "401.25", "375.00", "401.25"],
      ["busqueda_organica", 1, 0, "0.00", "0.00", "0.00"],
      ["whatsapp", 1, 0, "0.00", "0.00", "0.00"],
    ]);
    expect(r.rows[1]?.label).toBe("Publicidad pagada");
    expect(r.totals).toEqual({ leads: 4, visits: 3, quotes: 3, contracts: 2, signedMonthly: "802.50", invoicedNet: "375.00", collected: "401.25" });
  });
  it("ultimo / canal", () => {
    const r = attributionReport(fixture(false).leads, "ultimo", "canal", NAMES);
    expect(r.rows.map((x) => x.key)).toEqual(["directo", "redes_sociales", "busqueda_organica", "whatsapp"]);
    expect(r.rows[1]).toMatchObject({ label: "Redes sociales", visits: 1, quotes: 1, invoicedNet: "375.00" });
  });
  it("primer / campana", () => {
    const r = attributionReport(fixture(false).leads, "primer", "campana", NAMES);
    expect(r.rows.map((x) => [x.key, x.label, x.leads, x.contracts])).toEqual([
      ["(sin campaña)", "(sin campaña)", 3, 1],
      ["demo6", "Demo fase 6", 1, 1],
    ]);
  });
  it("fuente = source / medium, '(directo)' when none", () => {
    const r = attributionReport(fixture(false).leads, "primer", "fuente", NAMES);
    expect(r.rows.map((x) => [x.key, x.leads])).toEqual([
      ["(directo)", 3],
      ["google / cpc", 1],
    ]);
    const u = attributionReport(fixture(false).leads, "ultimo", "fuente", NAMES);
    expect(u.rows.map((x) => x.key)).toContain("facebook / social");
    const partial = attributionReport([{ ...fixture(false).leads[1]!, first: { source: "Volante" } }], "primer", "fuente", NAMES);
    expect(partial.rows[0]?.key).toBe("volante / (sin medio)");
    const mediumOnly = attributionReport([{ ...fixture(false).leads[1]!, first: { medium: "impreso" } }], "primer", "fuente", NAMES);
    expect(mediumOnly.rows[0]?.key).toBe("(sin fuente) / impreso");
  });
  it("a second contract of A's account signed through lead E counts for E; invoiced and collected stay with A", () => {
    const { money, leads } = fixture(true);
    expect(money.get("E")).toEqual({ contracts: 1, signedMonthly: "90.95", invoicedNet: "0.00", collected: "0.00" });
    expect(money.get("A")).toEqual({ contracts: 1, signedMonthly: "401.25", invoicedNet: "460.00", collected: "401.25" });
    const r = attributionReport(leads, "ultimo", "campana", NAMES);
    // E's last campaign is matched case-insensitively and named
    expect(r.rows.find((x) => x.key === "demo6")).toMatchObject({ label: "Demo fase 6", leads: 1, contracts: 1, signedMonthly: "90.95" });
    expect(r.totals).toMatchObject({ leads: 5, contracts: 3, signedMonthly: "893.45", invoicedNet: "460.00", collected: "401.25" });
  });
  it("an unnamed campaign code is reported with the code as label", () => {
    const r = attributionReport(fixture(false).leads, "primer", "campana", new Map());
    expect(r.rows.find((x) => x.key === "demo6")?.label).toBe("demo6");
  });
  it("CSV rows, headers and file name (§10.8)", () => {
    const r = attributionReport(fixture(false).leads, "primer", "canal", NAMES);
    const rows = attributionCsvRows(r);
    expect(ATTRIBUTION_CSV_HEADERS.join(",")).toBe("Grupo,Leads,Visitas solicitadas,Cotizaciones,Contratos firmados,Mensualidad firmada,Facturado sin ITBMS,Cobrado");
    expect(rows[0]).toEqual(["Directo", "1", "1", "1", "1", "401.25", "0.00", "0.00"]);
    expect(rows.at(-1)).toEqual(["TOTAL", "4", "3", "3", "2", "802.50", "375.00", "401.25"]);
    expect(attributionCsvFilename("primer", "canal", "2026-11-01", "2026-11-30")).toBe("vijor-atribucion-primer-canal-2026-11-01_2026-11-30.csv");
  });
  it("empty input → no rows, zero totals", () => {
    expect(attributionReport([], "primer", "canal", NAMES)).toEqual({
      rows: [],
      totals: { leads: 0, visits: 0, quotes: 0, contracts: 0, signedMonthly: "0.00", invoicedNet: "0.00", collected: "0.00" },
    });
  });
});
