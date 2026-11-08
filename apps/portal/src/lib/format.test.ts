import { describe, expect, it } from "vitest";

import { mergeEquipment } from "./equipment";
import { aliasValid, formatDate, formatDateTime, formatMoney, isPositive, panamaDay, sumMoney, upnPreview } from "./format";
import type { EquipmentItem } from "./schemas";
import { fill, m365ErrorText, t, tOr } from "./t";

describe("Panamá days and dates (UTC-5 all year)", () => {
  it("splits days at 05:00 UTC", () => {
    expect(panamaDay("2026-11-09T04:59:59.000Z")).toBe("2026-11-08");
    expect(panamaDay("2026-11-09T05:00:00.000Z")).toBe("2026-11-09");
    expect(panamaDay("x")).toBe("");
  });

  it("formats instants in Panamá time and bare days as written", () => {
    expect(formatDate("2026-12-01T04:30:00.000Z")).toMatch(/30/); // still 30 Nov in Panamá
    expect(formatDate("2026-11-15")).toBe("15 nov 2026");
    expect(formatDate(null)).toBe("—");
    expect(formatDateTime("2026-11-09T14:00:00.000Z")).toMatch(/9:00/);
    expect(formatDateTime(undefined)).toBe("—");
  });
});

describe("money (display only, no floating point)", () => {
  it.each([
    [{ amount: "1234.5", currency: "USD" }, "$1,234.50"],
    ["0", "$0.00"],
    ["1000000.01", "$1,000,000.01"],
    ["-12.3", "-$12.30"],
    ["abc", "—"],
    [null, "—"],
  ] as const)("%j → %s", (value, expected) => {
    expect(formatMoney(value)).toBe(expected);
  });

  it("adds amounts in whole cents", () => {
    expect(sumMoney(["0.10", "0.20"])).toBe("0.30");
    expect(sumMoney(["12.5", "0.5", "x"])).toBe("13.00");
    expect(sumMoney([])).toBe("0.00");
    expect(sumMoney(["-1.25"])).toBe("-1.25");
    expect(isPositive("0.00")).toBe(false);
    expect(isPositive("0.01")).toBe(true);
  });
});

describe("Microsoft 365 alias (CONTRACT §5.1)", () => {
  it("previews the UPN", () => {
    expect(upnPreview(" Ana.Perez ", "empresa.com")).toBe("ana.perez@empresa.com");
    expect(upnPreview("", "empresa.com")).toBe("");
    expect(upnPreview("ana", null)).toBe("");
  });

  it("accepts 64 chars and refuses 65, '..' and edge symbols", () => {
    expect(aliasValid("a".repeat(64))).toBe(true);
    expect(aliasValid("a".repeat(65))).toBe(false);
    expect(aliasValid("ana..perez")).toBe(false);
    expect(aliasValid(".ana")).toBe(false);
    expect(aliasValid("ana-")).toBe(false);
    expect(aliasValid("ana_perez.2")).toBe(true);
  });
});

describe("messages", () => {
  it("fills {{placeholders}} and keeps unknown ones", () => {
    expect(fill("Hola, {{company}} {{x}}", { company: "TEST" })).toBe("Hola, TEST {{x}}");
    expect(t("home.greeting", { company: "Ferretería" })).toBe("Hola, Ferretería");
    expect(tOr("no.such.key", "fallback")).toBe("fallback");
  });

  it("maps every M365 error code of the contract, unknown → the generic line", () => {
    expect(m365ErrorText("m365_en_proceso")).toBe("Estamos aplicando el cambio. Revisa la lista en unos segundos.");
    expect(m365ErrorText("m365_usuario_protegido")).toBe("Ese usuario lo administra nuestro equipo. Escríbenos por WhatsApp.");
    expect(m365ErrorText("otra_cosa")).toBe("Microsoft no aceptó el cambio. Abrimos un ticket para revisarlo.");
    expect(m365ErrorText(null)).toBe("Microsoft no aceptó el cambio. Abrimos un ticket para revisarlo.");
  });
});

describe("equipment merge (D8)", () => {
  const item = (over: Partial<EquipmentItem>): EquipmentItem => ({
    id: "e1",
    type: "laptop",
    typeLabel: "Laptop",
    hostname: "PC-01",
    os: null,
    serial: null,
    siteName: null,
    source: "manual",
    status: "activo",
    lastSeenAt: null,
    assetId: null,
    ...over,
  });

  it("joins by assetId, then by hostname (case-insensitive), appends unknown agents", () => {
    const rows = mergeEquipment(
      [item({ id: "a", assetId: "agent-1", hostname: "X" }), item({ id: "b", hostname: "pc-02" }), item({ id: "c", hostname: "LAP" })],
      {
        simulated: true,
        agents: [
          { rmmAgentId: "agent-1", hostname: "SRV", online: true, lastSeenAt: null, backup: { ok: true, lastOkAt: "2026-11-01T00:00:00Z" } },
          { rmmAgentId: "agent-2", hostname: "PC-02", online: false, lastSeenAt: null, backup: null },
          { rmmAgentId: "agent-3", hostname: "NEW", online: true, lastSeenAt: null, backup: { ok: false, lastOkAt: null } },
        ],
        links: [],
      },
    );
    expect(rows.map((r) => [r.key, r.state, r.backup?.ok ?? null])).toEqual([
      ["a", "online", true],
      ["b", "offline", null],
      ["c", "none", null],
      ["rmm:agent-3", "online", false],
    ]);
  });

  it("without monitoring every item is 'none'", () => {
    expect(mergeEquipment([item({})], null)[0]?.state).toBe("none");
  });
});
