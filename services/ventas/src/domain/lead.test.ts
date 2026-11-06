import { describe, expect, it } from "vitest";

import { channelFor, cleanAttribution, defaultNeed, isValidEmail, looksLikeSpam, normalizePhone } from "./lead.js";

describe("normalizePhone (Panamá)", () => {
  it("accepts mobiles, landlines, +507 and international formats", () => {
    expect(normalizePhone("6112-4242")).toBe("+50761124242");
    expect(normalizePhone("6112 4242")).toBe("+50761124242");
    expect(normalizePhone("+507 6112-4242")).toBe("+50761124242");
    expect(normalizePhone("507 6112 4242")).toBe("+50761124242");
    expect(normalizePhone("263-1234")).toBe("+5072631234");
    expect(normalizePhone("+1 305 555 0100")).toBe("+13055550100");
    expect(normalizePhone("0034 600 000 000")).toBe("+34600000000");
  });
  it("rejects garbage", () => {
    expect(normalizePhone("123")).toBeUndefined();
    expect(normalizePhone("abc")).toBeUndefined();
    expect(normalizePhone("")).toBeUndefined();
    expect(normalizePhone(undefined)).toBeUndefined();
  });
});

describe("email, need, channel", () => {
  it("validates emails loosely but sensibly", () => {
    expect(isValidEmail("ana@empresa.com.pa")).toBe(true);
    expect(isValidEmail("ana@empresa")).toBe(false);
    expect(isValidEmail(undefined)).toBe(false);
  });
  it("maps forms to the need and channel of the event contract", () => {
    expect(defaultNeed("cobertura")).toBe("internet");
    expect(defaultNeed("planes")).toBe("soporte");
    expect(defaultNeed("visita")).toBe("combo");
    expect(defaultNeed("contacto")).toBe("otros");
    expect(channelFor("planes")).toBe("formulario_planes");
    expect(channelFor("visita")).toBe("agenda_visita");
  });
});

describe("spam and attribution", () => {
  it("flags a filled honeypot or a link-stuffed message", () => {
    expect(looksLikeSpam({ honeypot: "" })).toBe(false);
    expect(looksLikeSpam({ honeypot: "http://x" })).toBe(true);
    expect(looksLikeSpam({ message: "hola http://a.com http://b.com http://c.com" })).toBe(true);
    expect(looksLikeSpam({ message: "necesito internet en mi oficina http://miempresa.com" })).toBe(false);
  });
  it("keeps only known attribution keys, trimmed", () => {
    expect(cleanAttribution({ source: " google ", medium: "cpc", foo: "bar", referrer: "" } as never)).toEqual({ source: "google", medium: "cpc" });
    expect(cleanAttribution({})).toBeUndefined();
    expect(cleanAttribution(undefined)).toBeUndefined();
  });
});
