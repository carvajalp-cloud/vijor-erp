import { describe, expect, it } from "vitest";

import { channelFor, cleanAttribution, defaultNeed, isValidEmail, looksLikeSpam, normalizePhone, sanitizeReferrer } from "./lead.js";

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
    expect(cleanAttribution({ source: " google ", medium: "cpc", foo: "bar", referrer: "" })).toEqual({ source: "google", medium: "cpc" });
    expect(cleanAttribution({})).toBeUndefined();
    expect(cleanAttribution(undefined)).toBeUndefined();
  });
});

describe("attribution, Phase 6 (T-V)", () => {
  it("V1 Phase-1 input is unchanged", () => {
    const phase1 = { source: "google", medium: "cpc", campaign: "negocio", content: "a", term: "soporte ti", landingPath: "/planes" };
    expect(cleanAttribution(phase1)).toEqual(phase1);
    expect(cleanAttribution({ referrer: "https://www.google.com/" })).toEqual({ referrer: "https://www.google.com/" });
  });

  it("V2 keeps firstTouch, trimmed, with clickIdKind and at", () => {
    expect(
      cleanAttribution({
        source: "facebook",
        clickIdKind: "fbclid",
        at: "2026-11-07T10:00:00Z",
        firstTouch: { source: " google ", medium: " cpc ", landingPath: " / ", clickIdKind: "gclid", at: "2026-10-01T09:30:00-05:00", foo: "x" },
      }),
    ).toEqual({
      source: "facebook",
      clickIdKind: "fbclid",
      at: "2026-11-07T10:00:00.000Z",
      firstTouch: { source: "google", medium: "cpc", landingPath: "/", clickIdKind: "gclid", at: "2026-10-01T14:30:00.000Z" },
    });
    // only a first touch (the last one was direct)
    expect(cleanAttribution({ firstTouch: { source: "google" } })).toEqual({ firstTouch: { source: "google" } });
    // an empty first touch is omitted
    expect(cleanAttribution({ source: "bing", firstTouch: { source: "  ", foo: "bar" } })).toEqual({ source: "bing" });
    expect(cleanAttribution({ firstTouch: "google" })).toBeUndefined();
  });

  it("V3 strips query, fragment and credentials from referrers at both levels", () => {
    expect(
      cleanAttribution({ referrer: "https://l.facebook.com/l.php?u=https%3A%2F%2Fvijor.com#x", firstTouch: { referrer: "https://user:pw@www.google.com/search?q=soporte+ti" } }),
    ).toEqual({ referrer: "https://l.facebook.com/l.php", firstTouch: { referrer: "https://www.google.com/search" } });
    expect(sanitizeReferrer("not a url")).toBeUndefined();
    expect(sanitizeReferrer("android-app://com.google.android.gm/")).toBeUndefined();
    expect(sanitizeReferrer("")).toBeUndefined();
    expect(sanitizeReferrer(undefined)).toBeUndefined();
    expect(cleanAttribution({ source: "x", referrer: "javascript:alert(1)" })).toEqual({ source: "x" });
  });

  it("V4 drops an unknown click id kind and an invalid at", () => {
    expect(cleanAttribution({ source: "x", clickIdKind: "otro", at: "ayer" })).toEqual({ source: "x" });
    expect(cleanAttribution({ source: "x", at: "2026-11-07" })).toEqual({ source: "x" }); // no time, no zone
    expect(cleanAttribution({ source: "x", at: "2026-13-45T99:00:00Z" })).toEqual({ source: "x" });
    expect(cleanAttribution({ firstTouch: { clickIdKind: "otro", at: 5 } })).toBeUndefined();
  });

  it("V5 drops a firstTouch nested inside firstTouch", () => {
    const out = cleanAttribution({ firstTouch: { source: "google", firstTouch: { source: "bing" } } });
    expect(out).toEqual({ firstTouch: { source: "google" } });
    expect(out?.firstTouch).not.toHaveProperty("firstTouch");
  });

  it("V6 cuts values longer than 200 characters (existing rule) at both levels", () => {
    const long = "a".repeat(250);
    const out = cleanAttribution({ campaign: long, landingPath: `/${long}`, firstTouch: { term: long } });
    expect(out?.campaign).toHaveLength(200);
    expect(out?.landingPath).toHaveLength(200);
    expect(out?.firstTouch?.term).toHaveLength(200);
    expect(cleanAttribution({ referrer: `https://example.com/${long}` })?.referrer).toHaveLength(200);
  });
});
