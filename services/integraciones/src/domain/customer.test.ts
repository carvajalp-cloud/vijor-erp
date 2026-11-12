import { describe, expect, it } from "vitest";

import {
  type AccountRmView,
  type RmContract,
  WHATSAPP_CONTACT_ROLE,
  conectaSiteIds,
  customerSnapshot,
  inForceAt,
  netopsStatusOf,
  nextRecomputeAt,
  noticeContacts,
  snapshotHash,
  toRmContact,
} from "./customer.js";

const d = (iso: string) => new Date(iso);
const AT = d("2026-11-10T15:00:00Z");
const DAY = 86_400_000;
const plusDays = (n: number) => new Date(AT.getTime() + n * DAY).toISOString();

const contract = (over: Partial<RmContract> = {}): RmContract => ({
  contractId: "c-sup",
  kind: "soporte",
  status: "activo",
  sites: [],
  startAt: "2026-01-01T05:00:00.000Z",
  endAt: "2027-01-01T05:00:00.000Z",
  effectiveEndAt: null,
  withinGuarantee: null,
  lastEventAt: "2026-01-01T05:00:00.000Z",
  ...over,
});
const account = (over: Partial<AccountRmView> = {}): AccountRmView => ({
  accountId: "0192f000-0000-7000-8000-000000000001",
  company: "Ferretería Demo, S.A.",
  ruc: "155555555-2-2026",
  dv: "33",
  status: "activo",
  whatsapp: "+50760000000",
  contacts: [{ name: "Ana Pérez", role: "Gerente", phone: "+50760000001", email: "ana@cliente.test" }],
  sites: [
    { siteId: "s-1", name: "Sede principal", address: "Calle 50" },
    { siteId: "s-2", name: "Bodega", address: "Tocumen" },
  ],
  contracts: [contract()],
  ...over,
});

describe("(0) inForceAt — verbatim port of clientes (critique B2)", () => {
  const start = d("2026-11-07T15:00:00Z");
  const end = d("2027-11-06T15:00:00Z");
  it.each([
    ["activo far in the future", { status: "activo", effectiveEndAt: null, withinGuarantee: null }, d("2030-01-01T00:00:00Z"), true],
    ["por_vencer", { status: "por_vencer", effectiveEndAt: null, withinGuarantee: null }, start, true],
    ["renovado", { status: "renovado", effectiveEndAt: null, withinGuarantee: null }, start, true],
    ["cancelado inside the guarantee", { status: "cancelado", effectiveEndAt: end, withinGuarantee: true }, start, false],
    ["cancelado outside, before the end", { status: "cancelado", effectiveEndAt: end, withinGuarantee: false }, d("2027-11-06T14:59:59Z"), true],
    ["cancelado outside, at the end", { status: "cancelado", effectiveEndAt: end, withinGuarantee: false }, end, false],
    ["cancelado without effective end", { status: "cancelado", effectiveEndAt: null, withinGuarantee: false }, start, false],
    ["unknown status", { status: "borrador", effectiveEndAt: null, withinGuarantee: null }, start, false],
  ])("%s → %s", (_n, term, at, expected) => {
    expect(inForceAt(term, at)).toBe(expected);
  });
});

describe("customerSnapshot (CONTRACT §6.4)", () => {
  it("(1) activo + soporte in force → activo, support true, conecta false", () => {
    const c = customerSnapshot(account(), AT);
    expect(c).toMatchObject({
      externalId: "0192f000-0000-7000-8000-000000000001",
      name: "Ferretería Demo, S.A.",
      taxId: "155555555-2-2026 DV 33",
      status: "activo",
      services: { support: true, conecta: false },
      updatedAt: AT.toISOString(),
    });
    expect(c.sites).toEqual([
      { externalId: "s-1", name: "Sede principal", address: "Calle 50", conecta: false },
      { externalId: "s-2", name: "Bodega", address: "Tocumen", conecta: false },
    ]);
  });

  it("(2) an internet contract with sites [Sede principal] → only that site conecta", () => {
    const rm = account({ contracts: [contract(), contract({ contractId: "c-net", kind: "internet", sites: ["Sede principal"] })] });
    const c = customerSnapshot(rm, AT);
    expect(c.services).toEqual({ support: true, conecta: true });
    expect(c.sites.map((s) => [s.externalId, s.conecta])).toEqual([
      ["s-1", true],
      ["s-2", false],
    ]);
    expect(conectaSiteIds(rm, AT)).toEqual(["s-1"]);
  });

  it("(3) activo whose contracts all ended (past effective end or inside the guarantee) → cancelado", () => {
    const rm = account({
      contracts: [
        contract({ status: "cancelado", withinGuarantee: false, effectiveEndAt: plusDays(-1) }),
        contract({ contractId: "c-net", kind: "internet", status: "cancelado", withinGuarantee: true, effectiveEndAt: plusDays(5) }),
      ],
    });
    expect(customerSnapshot(rm, AT)).toMatchObject({ status: "cancelado", services: { support: false, conecta: false } });
    expect(netopsStatusOf(account({ contracts: [] }), AT)).toBe("activo");
  });

  it("(4) suspendido → suspendido; (5) cancelado → cancelado", () => {
    expect(customerSnapshot(account({ status: "suspendido" }), AT).status).toBe("suspendido");
    expect(customerSnapshot(account({ status: "cancelado" }), AT).status).toBe("cancelado");
  });

  it("(8) por_vencer counts as in force; renovado with a past endAt is still in force", () => {
    expect(customerSnapshot(account({ contracts: [contract({ status: "por_vencer" })] }), AT).services.support).toBe(true);
    const renewed = account({ contracts: [contract({ status: "renovado", endAt: plusDays(-30) })] });
    expect(customerSnapshot(renewed, AT)).toMatchObject({ status: "activo", services: { support: true } });
  });

  it("(9) internet cancelled outside the guarantee: conecta until effectiveEndAt, then off with support still active", () => {
    const end = plusDays(10);
    const rm = account({
      contracts: [
        contract(),
        contract({ contractId: "c-net", kind: "internet", sites: ["Bodega"], status: "cancelado", withinGuarantee: false, effectiveEndAt: end }),
      ],
    });
    expect(customerSnapshot(rm, AT).services.conecta).toBe(true);
    expect(conectaSiteIds(rm, AT)).toEqual(["s-2"]);
    expect(nextRecomputeAt(rm, AT)).toEqual(new Date(end));
    const later = new Date(AT.getTime() + 11 * DAY);
    expect(customerSnapshot(rm, later)).toMatchObject({ status: "activo", services: { support: true, conecta: false } });
    expect(nextRecomputeAt(rm, later)).toBeNull();
  });

  it("(10) internet cancelled inside the guarantee → conecta off at once, nothing to recompute", () => {
    const rm = account({
      contracts: [contract(), contract({ contractId: "c-net", kind: "internet", sites: ["Bodega"], status: "cancelado", withinGuarantee: true, effectiveEndAt: plusDays(10) })],
    });
    expect(customerSnapshot(rm, AT).services.conecta).toBe(false);
    expect(nextRecomputeAt(rm, AT)).toBeNull();
  });

  it("nextRecomputeAt picks the earliest future end and ignores open or undated contracts", () => {
    const rm = account({
      contracts: [
        contract({ contractId: "a", status: "cancelado", withinGuarantee: null, effectiveEndAt: plusDays(20) }),
        contract({ contractId: "b", status: "cancelado", withinGuarantee: false, effectiveEndAt: plusDays(3) }),
        contract({ contractId: "c", status: "cancelado", withinGuarantee: false, effectiveEndAt: null }),
        contract({ contractId: "e", status: "cancelado", withinGuarantee: false, effectiveEndAt: plusDays(-3) }),
        contract({ contractId: "f", status: "activo" }),
      ],
    });
    expect(nextRecomputeAt(rm, AT)).toEqual(new Date(plusDays(3)));
  });

  it("updatedAt can be the clientes event instant while in-force is evaluated now", () => {
    const ev = d("2026-11-09T10:00:00Z");
    expect(customerSnapshot(account(), AT, ev).updatedAt).toBe(ev.toISOString());
  });
});

describe("(6) notice contacts — allow-list and data minimization (critique m2, m10)", () => {
  it("WhatsApp first; role + phone/e-mail required; portalAccess and credentials never copied", () => {
    const rm = account({
      contacts: [
        { name: "Con acceso", role: "Gerente", phone: "+5076", ...({ portalAccess: true } as object) },
        { name: "Sin rol", phone: "+5077" },
        { name: "Sin medio", role: "Contador" },
        { name: "Rol vacío", role: "   ", email: "x@cliente.test" },
      ],
    });
    expect(noticeContacts(rm)).toEqual([
      { name: "Ferretería Demo, S.A.", role: WHATSAPP_CONTACT_ROLE, phone: "+50760000000" },
      { name: "Con acceso", role: "Gerente", phone: "+5076" },
    ]);
  });

  it("12 qualifying contacts → 10 (WhatsApp first); no WhatsApp → contacts only", () => {
    const contacts = Array.from({ length: 12 }, (_, i) => ({ name: `C${i}`, role: "Soporte", email: `c${i}@cliente.test` }));
    const out = noticeContacts(account({ contacts }));
    expect(out).toHaveLength(10);
    expect(out[0]?.role).toBe(WHATSAPP_CONTACT_ROLE);
    expect(noticeContacts(account({ contacts, whatsapp: null }))[0]?.name).toBe("C0");
  });

  it("a contact carrying temporaryPassword/keycloakUserId → only the 4 allowed keys", () => {
    const raw = {
      name: " Ana ",
      role: "Gerente",
      phone: "+5076",
      email: "ana@cliente.test",
      portalAccess: true,
      temporaryPassword: "S3cret!",
      keycloakUserId: "kc-1",
      contactId: "x",
    };
    const c = toRmContact(raw);
    expect(Object.keys(c).sort()).toEqual(["email", "name", "phone", "role"]);
    expect(c.name).toBe("Ana");
    expect(Object.keys(toRmContact({ name: "B", role: "", phone: undefined })).sort()).toEqual(["name"]);
  });
});

describe("(7) snapshotHash", () => {
  it("equal when only updatedAt differs; different when a site name changes", () => {
    const a = customerSnapshot(account(), AT);
    const b = customerSnapshot(account(), AT, d("2020-01-01T00:00:00Z"));
    expect(snapshotHash(a)).toBe(snapshotHash(b));
    expect(snapshotHash(a)).toMatch(/^[0-9a-f]{64}$/);
    const renamed = customerSnapshot(account({ sites: [{ siteId: "s-1", name: "Sede central", address: "Calle 50" }] }), AT);
    expect(snapshotHash(renamed)).not.toBe(snapshotHash(a));
  });

  it("does not depend on key order", () => {
    const a = customerSnapshot(account(), AT);
    const reordered = { updatedAt: a.updatedAt, noticeContacts: a.noticeContacts, sites: a.sites, services: { conecta: a.services.conecta, support: a.services.support }, status: a.status, taxId: a.taxId, name: a.name, externalId: a.externalId };
    expect(snapshotHash(reordered)).toBe(snapshotHash(a));
  });
});
