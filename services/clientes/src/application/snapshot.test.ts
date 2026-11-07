import { describe, expect, it } from "vitest";

import { type SnapshotAccountRow, accountSnapshot } from "./snapshot.js";

const A = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b2f";
const C1 = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b31";
const C2 = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b32";
const S1 = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b41";
const K1 = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b51";
const K2 = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b52";
const SALES = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b61";
const LEAD = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b71";
const t = (iso: string) => new Date(iso);

// stored rows carry credentials the snapshot must never copy
const ana = { id: K1, name: "Ana Pérez", role: "Gerente", phone: "+50761124242", email: "ana@cliente.test", portalAccess: true, keycloakUserId: "kc-ana", createdAt: t("2026-11-06T15:00:00Z") };
const luis = { id: K2, name: "Luis Gómez", role: null, phone: "", email: "no-es-un-correo", portalAccess: false, keycloakUserId: null, createdAt: t("2026-11-01T15:00:00Z") };
const soporte = {
  id: C1,
  salesContractId: SALES,
  number: "CON-2026-0042",
  kind: "soporte",
  planCode: "negocio",
  planName: "Negocio",
  users: 15,
  visitsIncluded: 2,
  slaPolicy: { responseMin: 120, onsiteNextBusinessDay: true },
  sites: [],
  startAt: t("2026-11-06T15:00:00Z"),
  endAt: t("2027-11-06T15:00:00Z"),
  status: "activo",
  effectiveEndAt: null,
  createdAt: t("2026-11-06T15:00:00Z"),
};
const internet = { ...soporte, id: C2, kind: "internet", planCode: "conecta", planName: "Conecta", users: 0, visitsIncluded: 0, sites: ["Sede principal", ""], status: "cancelado", effectiveEndAt: t("2026-11-20T00:00:00Z"), createdAt: t("2026-11-06T15:00:01Z") };
const row: SnapshotAccountRow = {
  id: A,
  company: "Cliente Demo, S.A.",
  ruc: "155700000-1-2020",
  dv: "45",
  leadId: LEAD,
  billingEmail: "facturas@cliente.test",
  whatsapp: "+50761124242",
  status: "activo",
  contacts: [ana, luis],
  sites: [{ id: S1, name: "Sede principal", address: "Calle 50, San Francisco", onsiteCoverage: true, createdAt: t("2026-11-06T15:00:00Z") }],
  contracts: [internet, soporte],
};

describe("accountSnapshot (clientes.cuenta.actualizada, F13)", () => {
  it("maps identity, sites, every contract and the reason; contacts carry no credentials", () => {
    const r = accountSnapshot(row, "republish");
    if (!r.ok) throw new Error(r.issues);
    expect(r.payload).toMatchObject({ accountId: A, company: "Cliente Demo, S.A.", ruc: "155700000-1-2020", dv: "45", leadId: LEAD, status: "activo", reason: "republish" });
    expect(r.payload.sites).toEqual([{ siteId: S1, name: "Sede principal", address: "Calle 50, San Francisco", onsiteCoverage: true }]);
    expect(r.payload.contacts.map((c) => Object.keys(c).sort())).toEqual([["contactId", "name", "portalAccess"], ["contactId", "email", "name", "phone", "portalAccess", "role"]]);
    expect(JSON.stringify(r.payload)).not.toMatch(/keycloakUserId|temporaryPassword|kc-ana/);
  });

  it("orders rows oldest first, keeps only non-empty site names and the effective end of a cancelled contract", () => {
    const r = accountSnapshot(row, "estado");
    if (!r.ok) throw new Error(r.issues);
    expect(r.payload.contacts.map((c) => c.name)).toEqual(["Luis Gómez", "Ana Pérez"]);
    expect(r.payload.contracts).toEqual([
      { contractId: C1, salesContractId: SALES, number: "CON-2026-0042", kind: "soporte", planCode: "negocio", planName: "Negocio", users: 15, visitsIncluded: 2, slaPolicy: { responseMin: 120, onsiteNextBusinessDay: true }, sites: [], startAt: "2026-11-06T15:00:00.000Z", endAt: "2027-11-06T15:00:00.000Z", status: "activo" },
      { contractId: C2, salesContractId: SALES, number: "CON-2026-0042", kind: "internet", planCode: "conecta", planName: "Conecta", users: 0, visitsIncluded: 0, slaPolicy: { responseMin: 120, onsiteNextBusinessDay: true }, sites: ["Sede principal"], startAt: "2026-11-06T15:00:00.000Z", endAt: "2027-11-06T15:00:00.000Z", status: "cancelado", effectiveEndAt: "2026-11-20T00:00:00.000Z" },
    ]);
  });

  it("omits a missing lead and drops a malformed optional e-mail instead of failing", () => {
    const r = accountSnapshot({ ...row, leadId: null }, "contrato_nuevo");
    if (!r.ok) throw new Error(r.issues);
    expect("leadId" in r.payload).toBe(false);
    expect(r.payload.contacts.find((c) => c.name === "Luis Gómez")).toEqual({ contactId: K2, name: "Luis Gómez", portalAccess: false });
  });

  it("reports a row that cannot be represented instead of throwing", () => {
    const r = accountSnapshot({ ...row, billingEmail: "sin-correo", contracts: [{ ...soporte, slaPolicy: null }] }, "republish");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues).toMatch(/billingEmail/);
  });
});
