import { describe, expect, it } from "vitest";

import { marketingEmailHeaders, normalizeKeywordText, oneClickUrl, optOutKeyword, suppressionAddress, waTemplateOf } from "./optout.js";

describe("optOutKeyword (CONTRACT §8.4, T-K)", () => {
  it.each([
    ["BAJA", "baja"],
    [" baja. ", "baja"],
    ["Bája!", "baja"],
    ["STOP", "stop"],
    ["Stop 🙏", "stop"],
    ["  ¡¡Baja!!  ", "baja"],
    ["stop\n", "stop"],
  ] as const)("%j → %s", (text, expected) => {
    expect(optOutKeyword(text)).toBe(expected);
  });

  it.each(["dar de baja a Juan", "baja por favor", "no", "", "   ", "bajas", "stopp", "baja stop", "🙏"])("%j → null", (text) => {
    expect(optOutKeyword(text)).toBeNull();
  });

  it("undefined → null (media messages have no text)", () => {
    expect(optOutKeyword(undefined)).toBeNull();
  });

  it("normalizes accents, punctuation, case and spaces", () => {
    expect(normalizeKeywordText("  Dár   de BAJA, a Juan. ")).toBe("dar de baja a juan");
    expect(normalizeKeywordText("Señor")).toBe("senor");
  });
});

describe("suppressionAddress", () => {
  it("WhatsApp as waId (507 added to a Panamá number typed without it), e-mail lower case", () => {
    expect(suppressionAddress("whatsapp", "+507 6123-4567")).toBe("50761234567");
    expect(suppressionAddress("whatsapp", "6123-4567")).toBe("50761234567");
    expect(suppressionAddress("whatsapp", "13055550123")).toBe("13055550123");
    expect(suppressionAddress("email", "  Ana.Prueba@Cliente.TEST ")).toBe("ana.prueba@cliente.test");
  });
});

describe("marketing e-mail headers (CONTRACT §6, D25, M5)", () => {
  const token = "a".repeat(48);
  it("one-click URL points at the portal route handler", () => {
    expect(oneClickUrl(`http://localhost:3102/preferencias/${token}`)).toBe(`http://localhost:3102/api/preferencias/${token}`);
    expect(oneClickUrl(`https://portal.vijor.test/api/preferencias/${token}`)).toBe(`https://portal.vijor.test/api/preferencias/${token}`);
    expect(oneClickUrl("https://portal.vijor.test/otra")).toBe("https://portal.vijor.test/otra");
    expect(oneClickUrl("no es una url")).toBe("no es una url");
  });

  it("List-Unsubscribe + List-Unsubscribe-Post with a link, Reply-To when configured", () => {
    expect(marketingEmailHeaders(`http://localhost:3102/preferencias/${token}`, "ventas@vijor.test")).toEqual({
      "List-Unsubscribe": `<http://localhost:3102/api/preferencias/${token}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      "Reply-To": "ventas@vijor.test",
    });
    expect(marketingEmailHeaders(undefined, "ventas@vijor.test")).toEqual({ "Reply-To": "ventas@vijor.test" });
    expect(marketingEmailHeaders(undefined, undefined)).toEqual({});
  });
});

describe("waTemplateOf", () => {
  it("reads a well-formed template and ignores anything else", () => {
    expect(waTemplateOf({ waTemplate: { name: "vijor_seguimiento_1", language: "es", params: ["Ana", 3] } })).toEqual({ name: "vijor_seguimiento_1", language: "es", params: ["Ana"] });
    expect(waTemplateOf({ waTemplate: { name: "vijor_x", language: "es" } })).toEqual({ name: "vijor_x", language: "es", params: [] });
    expect(waTemplateOf({})).toBeUndefined();
    expect(waTemplateOf({ waTemplate: null })).toBeUndefined();
    expect(waTemplateOf({ waTemplate: "vijor_x" })).toBeUndefined();
    expect(waTemplateOf({ waTemplate: { name: "", language: "es" } })).toBeUndefined();
    expect(waTemplateOf({ waTemplate: { name: "vijor_x", language: 1 } })).toBeUndefined();
  });
});