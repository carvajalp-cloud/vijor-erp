import { describe, expect, it } from "vitest";

import { type AccountRow, type LeadRow, normalize, searchContacts } from "./contact-search";

const account = (o: Partial<AccountRow>): AccountRow => ({ id: "a1", company: "Ferretería Pérez, S.A.", legalRepresentative: "José Pérez", billingEmail: "pagos@ferrperez.com", whatsapp: "+507 6111-2222", status: "activo", ...o });
const lead = (o: Partial<LeadRow>): LeadRow => ({ id: "l1", company: "Clínica Sol", contactName: "María Gómez", phone: "6333-4444", email: "maria@sol.com", need: "soporte", stage: "nuevo", accountId: null, details: { users: 12 }, createdAt: "2026-11-20T10:00:00Z", ...o });

describe("normalize", () => {
  it("drops accents, case and punctuation", () => {
    expect(normalize("  Ferretería Pérez, S.A. ")).toBe("ferreteria perez s a");
  });
});

describe("searchContacts", () => {
  it("needs two characters", () => {
    expect(searchContacts("f", [account({})], [], 8)).toEqual([]);
  });

  it("finds a customer by company without accents and fills its data", () => {
    const [m] = searchContacts("ferreteria", [account({})], []);
    expect(m).toMatchObject({ kind: "cliente", id: "a1", name: "José Pérez", phone: "+507 6111-2222", email: "pagos@ferrperez.com" });
  });

  it("finds a lead by contact name, word start, and carries need and users", () => {
    const [m] = searchContacts("gomez", [], [lead({})]);
    expect(m).toMatchObject({ kind: "lead", name: "María Gómez", company: "Clínica Sol", need: "soporte", users: 12 });
  });

  it("finds by phone digits", () => {
    expect(searchContacts("63334444", [], [lead({})])).toHaveLength(1);
    expect(searchContacts("6111 2222", [account({})], [])).toHaveLength(1);
  });

  it("puts customers before leads and hides the lead that became that customer", () => {
    const r = searchContacts("perez", [account({})], [lead({ id: "l2", contactName: "José Pérez", accountId: "a1" }), lead({ id: "l3", contactName: "Ana Pérez", company: null })]);
    expect(r.map((x) => x.id)).toEqual(["a1", "l3"]);
  });

  it("offers only the newest lead of the same person", () => {
    const r = searchContacts("maria", [], [lead({ id: "old", createdAt: "2026-10-01T00:00:00Z" }), lead({ id: "new", createdAt: "2026-11-30T00:00:00Z" })]);
    expect(r.map((x) => x.id)).toEqual(["new"]);
  });

  it("ranks the start of the name first", () => {
    const r = searchContacts("sol", [], [lead({ id: "x", contactName: "Marisol Díaz", company: null, phone: null, email: null }), lead({ id: "y", contactName: "Soledad Ruiz", company: null, phone: null, email: null })]);
    expect(r.map((x) => x.id)).toEqual(["y", "x"]);
  });
});
