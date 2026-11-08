import { describe, expect, it } from "vitest";

import { matchesAccount, matchesLead, type AccountFacts, type LeadSegmentFacts } from "./segment.js";

const lead = (over: Partial<LeadSegmentFacts> = {}): LeadSegmentFacts => ({
  stage: "nuevo",
  need: "soporte",
  source: "web",
  company: "TEST DEMO6 A",
  // 2026-11-09 23:30 Panamá (still the 9th in Panamá, the 10th in UTC)
  createdAt: new Date("2026-11-10T04:30:00Z"),
  firstChannel: "pagado",
  firstCampaign: "demo6",
  lastCampaign: null,
  ...over,
});

const account = (over: Partial<AccountFacts> = {}): AccountFacts => ({
  status: "activo",
  company: "TEST DEMO6 Cuenta",
  contracts: [{ kind: "soporte", planCode: "negocio", status: "activo" }],
  ...over,
});

describe("segments (T-S)", () => {
  it("S1 stage filter", () => {
    expect(matchesLead({ kind: "leads", stages: ["nuevo", "visita"] }, lead())).toBe(true);
    expect(matchesLead({ kind: "leads", stages: ["ganado"] }, lead())).toBe(false);
  });
  it("S2 need filter", () => {
    expect(matchesLead({ kind: "leads", needs: ["soporte"] }, lead())).toBe(true);
    expect(matchesLead({ kind: "leads", needs: ["internet"] }, lead())).toBe(false);
  });
  it("S3 source filter", () => {
    expect(matchesLead({ kind: "leads", sources: ["web"] }, lead())).toBe(true);
    expect(matchesLead({ kind: "leads", sources: ["whatsapp", "email"] }, lead())).toBe(false);
  });
  it("S4 createdFrom/To bounds are inclusive Panamá dates", () => {
    expect(matchesLead({ kind: "leads", createdFrom: "2026-11-09", createdTo: "2026-11-09" }, lead())).toBe(true);
    expect(matchesLead({ kind: "leads", createdFrom: "2026-11-10" }, lead())).toBe(false);
    expect(matchesLead({ kind: "leads", createdTo: "2026-11-08" }, lead())).toBe(false);
  });
  it("S5 firstChannels", () => {
    expect(matchesLead({ kind: "leads", firstChannels: ["pagado", "correo"] }, lead())).toBe(true);
    expect(matchesLead({ kind: "leads", firstChannels: ["directo"] }, lead())).toBe(false);
  });
  it("S6 campaignCodes (first or last campaign, any case)", () => {
    expect(matchesLead({ kind: "leads", campaignCodes: ["DEMO6"] }, lead())).toBe(true);
    expect(matchesLead({ kind: "leads", campaignCodes: ["otra"] }, lead({ firstCampaign: null, lastCampaign: "otra" }))).toBe(true);
    expect(matchesLead({ kind: "leads", campaignCodes: ["otra"] }, lead())).toBe(false);
    expect(matchesLead({ kind: "leads", campaignCodes: [] }, lead())).toBe(true);
  });
  it("S7 companyPrefix is case-insensitive", () => {
    expect(matchesLead({ kind: "leads", companyPrefix: "test demo6 " }, lead())).toBe(true);
    expect(matchesLead({ kind: "leads", companyPrefix: "test demo5 " }, lead())).toBe(false);
    expect(matchesLead({ kind: "leads", companyPrefix: "test" }, lead({ company: null }))).toBe(false);
    expect(matchesAccount({ kind: "cuentas", companyPrefix: "TEST demo6" }, account())).toBe(true);
    expect(matchesAccount({ kind: "cuentas", companyPrefix: "otra" }, account())).toBe(false);
  });
  it("S8 accounts: withConecta false selects support-only accounts; cancelled excluded", () => {
    const supportOnly = account();
    const withInternet = account({ contracts: [{ kind: "soporte", status: "activo" }, { kind: "internet", status: "activo" }] });
    const internetCancelled = account({ contracts: [{ kind: "soporte", status: "activo" }, { kind: "internet", status: "cancelado" }] });
    expect(matchesAccount({ kind: "cuentas", withConecta: false }, supportOnly)).toBe(true);
    expect(matchesAccount({ kind: "cuentas", withConecta: false }, withInternet)).toBe(false);
    expect(matchesAccount({ kind: "cuentas", withConecta: false }, internetCancelled)).toBe(true);
    expect(matchesAccount({ kind: "cuentas", withConecta: true }, withInternet)).toBe(true);
    expect(matchesAccount({ kind: "cuentas", withSupport: true }, supportOnly)).toBe(true);
    expect(matchesAccount({ kind: "cuentas", withSupport: false }, supportOnly)).toBe(false);
    expect(matchesAccount({ kind: "cuentas", statuses: ["activo", "suspendido"] }, account({ status: "cancelado" }))).toBe(false);
  });
  it("account statuses default to activo; plan codes", () => {
    expect(matchesAccount({ kind: "cuentas" }, account({ status: "suspendido" }))).toBe(false);
    expect(matchesAccount({ kind: "cuentas", statuses: ["suspendido"] }, account({ status: "suspendido" }))).toBe(true);
    expect(matchesAccount({ kind: "cuentas", planCodes: ["negocio"] }, account())).toBe(true);
    expect(matchesAccount({ kind: "cuentas", planCodes: ["empresa"] }, account())).toBe(false);
    expect(matchesAccount({ kind: "cuentas", planCodes: ["negocio"] }, account({ contracts: [{ kind: "soporte", planCode: "negocio", status: "cancelado" }] }))).toBe(false);
  });
  it("an empty lead segment matches every lead", () => {
    expect(matchesLead({ kind: "leads" }, lead())).toBe(true);
  });
});
