import { describe, expect, it } from "vitest";

import { chooseCampaignChannel, countInWindow, eligibility, personKey, type EligibilityInput } from "./eligibility.js";

const NOW = new Date("2026-11-16T15:00:00.000Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const H = 3_600_000;
const D = 24 * H;

const base = (over: Partial<EligibilityInput>): EligibilityInput => ({
  purpose: "promocional",
  status: "aceptado",
  address: "50761234567",
  initiatedByContact: true,
  enabled: true,
  history: [],
  now: NOW,
  caps: { promo7d: 1, promo30d: 4 },
  ...over,
});

describe("eligibility (T-E)", () => {
  const rows: [string, Partial<EligibilityInput>, string][] = [
    ["E1 marketing disabled", { enabled: false, status: "baja", address: "" }, "mercadeo_desactivado"],
    ["E2 no address", { address: " ", status: "baja" }, "sin_direccion"],
    ["E3 opted out", { status: "baja" }, "baja"],
    ["E4 promotional without opt-in", { status: "sin_respuesta" }, "sin_consentimiento"],
    ["E5 follow-up of a lead that did not initiate contact", { purpose: "seguimiento", status: "sin_respuesta", initiatedByContact: false }, "sin_consentimiento"],
    ["E6 promotional with opt-in, no history", {}, "ok"],
    ["E7 follow-up of an own enquiry", { purpose: "seguimiento", status: "sin_respuesta" }, "ok"],
    ["E8 a send exactly 7 days before now no longer counts", { history: [{ at: ago(7 * D), purpose: "promocional" }] }, "ok"],
    ["E9 a send 1 ms before now counts", { history: [{ at: ago(1), purpose: "promocional" }] }, "limite_frecuencia"],
    ["E10 a future logical_at (1 h after now) never counts", { history: [{ at: ago(-H), purpose: "promocional" }] }, "ok"],
    ["E11 a seguimiento 23 h ago blocks a seguimiento", { purpose: "seguimiento", history: [{ at: ago(23 * H), purpose: "seguimiento" }] }, "limite_frecuencia"],
    ["E12 a seguimiento 2 days ago does not block a promotional", { history: [{ at: ago(2 * D), purpose: "seguimiento" }] }, "ok"],
    ["E13 a promotional to the other channel 1 day ago blocks (person-level)", { history: [{ at: ago(D), purpose: "promocional" }] }, "limite_frecuencia"],
    [
      "E14 four promotionals in 30 days (none in the last 7) block",
      { caps: { promo7d: 1, promo30d: 4 }, history: [8, 15, 22, 29].map((n) => ({ at: ago(n * D), purpose: "promocional" as const })) },
      "limite_frecuencia",
    ],
    ["E15 three promotionals in 30 days pass", { history: [8, 15, 22].map((n) => ({ at: ago(n * D), purpose: "promocional" as const })) }, "ok"],
    ["E16 a promotional 2 h ago blocks a seguimiento (either purpose)", { purpose: "seguimiento", history: [{ at: ago(2 * H), purpose: "promocional" }] }, "limite_frecuencia"],
    ["E17 a seguimiento 24 h ago exactly no longer blocks", { purpose: "seguimiento", history: [{ at: ago(D), purpose: "seguimiento" }] }, "ok"],
  ];
  it.each(rows)("%s", (_id, over, expected) => {
    const r = eligibility(base(over));
    expect(r.ok ? "ok" : r.reason).toBe(expected);
  });

  it("countInWindow filters by purpose and window", () => {
    const h = [
      { at: ago(H), purpose: "seguimiento" as const },
      { at: ago(2 * D), purpose: "promocional" as const },
      { at: ago(-D), purpose: "promocional" as const },
    ];
    expect(countInWindow(h, NOW, 7 * D)).toBe(2);
    expect(countInWindow(h, NOW, 7 * D, "promocional")).toBe(1);
  });
});

describe("personKey", () => {
  const accountLead = (id: string) => (id === "acc-1" ? "lead-9" : undefined);
  it("lead of the contact point first", () => {
    expect(personKey({ channel: "email", address: "a@b.com", leadId: "lead-1", accountId: "acc-1" }, accountLead)).toBe("lead:lead-1");
  });
  it("then the account's originating lead", () => {
    expect(personKey({ channel: "whatsapp", address: "50761234567", accountId: "acc-1" }, accountLead)).toBe("lead:lead-9");
  });
  it("then the account", () => {
    expect(personKey({ channel: "whatsapp", address: "50761234567", leadId: null, accountId: "acc-2" }, accountLead)).toBe("cuenta:acc-2");
  });
  it("else the address", () => {
    expect(personKey({ channel: "email", address: "x@y.com" }, accountLead)).toBe("dir:email:x@y.com");
  });
});

describe("chooseCampaignChannel (T-CH)", () => {
  it("WhatsApp + e-mail eligible, campaign both → WhatsApp elegido, e-mail otro_canal", () => {
    const m = chooseCampaignChannel(
      [
        { contactPointId: "wa", channel: "whatsapp", eligible: true },
        { contactPointId: "em", channel: "email", eligible: true },
      ],
      ["whatsapp", "email"],
    );
    expect(Object.fromEntries(m)).toEqual({ wa: "elegido", em: "otro_canal" });
  });
  it("WhatsApp ineligible (baja) → e-mail elegido", () => {
    const m = chooseCampaignChannel(
      [
        { contactPointId: "wa", channel: "whatsapp", eligible: false },
        { contactPointId: "em", channel: "email", eligible: true },
      ],
      ["whatsapp", "email"],
    );
    expect(Object.fromEntries(m)).toEqual({ em: "elegido" });
  });
  it("campaign e-mail only → e-mail elegido", () => {
    const m = chooseCampaignChannel(
      [
        { contactPointId: "wa", channel: "whatsapp", eligible: true },
        { contactPointId: "em", channel: "email", eligible: true },
      ],
      ["email"],
    );
    expect(Object.fromEntries(m)).toEqual({ em: "elegido" });
  });
  it("several persons at once, two WhatsApp numbers of one person", () => {
    const m = chooseCampaignChannel(
      [
        { contactPointId: "a-wa1", channel: "whatsapp", eligible: true, personKey: "lead:a" },
        { contactPointId: "a-wa2", channel: "whatsapp", eligible: true, personKey: "lead:a" },
        { contactPointId: "b-em", channel: "email", eligible: true, personKey: "lead:b" },
      ],
      ["whatsapp", "email"],
    );
    expect(Object.fromEntries(m)).toEqual({ "a-wa1": "elegido", "a-wa2": "otro_canal", "b-em": "elegido" });
  });
});
