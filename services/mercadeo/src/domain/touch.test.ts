import type { Touch } from "@vijor/events";
import { describe, expect, it } from "vitest";

import { CHANNEL_KEYS, CHANNEL_LABELS, campaignOf, classifyTouch, isOwnHost, leadTouches, normalizeTouch, type LeadSource } from "./touch.js";

const SITE = ["vijornetworks.com", "www.vijornetworks.com", "localhost:3100"];

describe("classifyTouch (T-T)", () => {
  const rows: [string, Touch | undefined, LeadSource, string][] = [
    ["T1", undefined, "web", "directo"],
    ["T2", undefined, "whatsapp", "whatsapp"],
    ["T3", undefined, "email", "correo"],
    ["T4", undefined, "manual", "manual"],
    ["T5", { source: "google", medium: "cpc" }, "web", "pagado"],
    ["T6", { clickIdKind: "gclid" }, "web", "pagado"],
    ["T7", { source: "facebook", medium: "paid_social" }, "web", "pagado"],
    ["T8", { source: "facebook", medium: "social" }, "web", "redes_sociales"],
    ["T9", { clickIdKind: "fbclid" }, "web", "redes_sociales"],
    ["T10", { source: "newsletter", medium: "email" }, "web", "correo"],
    ["T11", { source: "whatsapp", medium: "mensaje" }, "web", "whatsapp"],
    ["T12", { source: "volante", medium: "impreso" }, "web", "otro"],
    ["T13", { referrer: "https://www.google.com.pa/" }, "web", "busqueda_organica"],
    ["T14", { referrer: "https://l.facebook.com/l.php" }, "web", "redes_sociales"],
    ["T15", { referrer: "https://blog.ejemplo.com/post" }, "web", "referido"],
    ["T16", { referrer: "https://vijornetworks.com/soporte-ti" }, "web", "directo"],
    ["T17", { source: "GOOGLE", medium: "CPC" }, "web", "pagado"],
    ["T18", { source: "correo", medium: "mensaje" }, "web", "correo"],
    ["T19", { landingPath: "/contacto" }, "web", "directo"],
  ];
  it.each(rows)("%s", (_id, touch, source, expected) => {
    expect(classifyTouch(touch, source, SITE)).toBe(expected);
  });

  it("other paths of the rules", () => {
    expect(classifyTouch({ clickIdKind: "msclkid" }, "web", SITE)).toBe("pagado");
    expect(classifyTouch({ source: "instagram" }, "web", SITE)).toBe("redes_sociales");
    expect(classifyTouch({ medium: "whatsapp" }, "web", SITE)).toBe("whatsapp");
    expect(classifyTouch({ medium: "rrss" }, "web", SITE)).toBe("redes_sociales");
    expect(classifyTouch({ campaign: "Solo-Campana" }, "web", SITE)).toBe("otro");
    expect(classifyTouch({ medium: "feria", clickIdKind: "fbclid" }, "web", SITE)).toBe("otro");
    expect(classifyTouch({ referrer: "https://www.bing.com/search" }, "web", SITE)).toBe("busqueda_organica");
    expect(classifyTouch({ referrer: "https://duckduckgo.com/" }, "web", SITE)).toBe("busqueda_organica");
    expect(classifyTouch({ referrer: "https://t.co/abc" }, "web", SITE)).toBe("redes_sociales");
    expect(classifyTouch({ referrer: "https://wa.me/50761234567" }, "web", SITE)).toBe("whatsapp");
    expect(classifyTouch({ referrer: "https://web.whatsapp.com/" }, "web", SITE)).toBe("whatsapp");
    // own site with port, and www variant, are not a touch; WhatsApp lead keeps its source
    expect(classifyTouch({ referrer: "http://localhost:3100/planes" }, "whatsapp", SITE)).toBe("whatsapp");
    expect(classifyTouch({ referrer: "https://WWW.vijornetworks.com/" }, "email", SITE)).toBe("correo");
    // google lookalike is not a search engine
    expect(classifyTouch({ referrer: "https://notgoogle.com/" }, "web", SITE)).toBe("referido");
    // unparsable referrer and blank fields = no touch
    expect(classifyTouch({ referrer: "::::", source: "  " }, "manual", SITE)).toBe("manual");
    // an own-site referrer with utm still counts by utm
    expect(classifyTouch({ referrer: "https://vijornetworks.com/", source: "google", medium: "cpc" }, "web", SITE)).toBe("pagado");
  });

  it("labels exist for every channel", () => {
    for (const k of CHANNEL_KEYS) expect(CHANNEL_LABELS[k].length).toBeGreaterThan(3);
  });
});

describe("normalizeTouch", () => {
  it("lower-cases source/medium/campaign, trims, drops empties, referrer → host+path", () => {
    expect(
      normalizeTouch({
        source: " Google ",
        medium: "CPC",
        campaign: "Demo6",
        content: " Banner A ",
        term: "",
        referrer: "https://Blog.Ejemplo.com/post?x=1#y",
        landingPath: " /contacto ",
        clickIdKind: "gclid",
        at: "2026-11-09T15:00:00Z",
      }),
    ).toEqual({
      source: "google",
      medium: "cpc",
      campaign: "demo6",
      content: "Banner A",
      referrer: "blog.ejemplo.com/post",
      landingPath: "/contacto",
      clickIdKind: "gclid",
      at: "2026-11-09T15:00:00Z",
    });
  });
  it("accepts an already normalized referrer and drops what is empty", () => {
    expect(normalizeTouch({ referrer: "www.google.com/" })).toEqual({ referrer: "www.google.com/" });
    expect(normalizeTouch({ source: " " })).toBeUndefined();
    expect(normalizeTouch(undefined)).toBeUndefined();
    expect(normalizeTouch({ clickIdKind: "otro" as never })).toBeUndefined();
  });
  it("isOwnHost ignores case and www", () => {
    expect(isOwnHost("WWW.VijorNetworks.com", ["vijornetworks.com"])).toBe(true);
    expect(isOwnHost("otro.com", SITE)).toBe(false);
  });
  it("campaignOf is the lower-case utm_campaign", () => {
    expect(campaignOf({ campaign: " Demo6 " })).toBe("demo6");
    expect(campaignOf(undefined)).toBeUndefined();
  });
});

describe("leadTouches (T-A)", () => {
  it("only flat (Phase-1 lead) → first = last = flat", () => {
    const r = leadTouches({ source: "google", medium: "cpc", landingPath: "/" });
    expect(r.first).toEqual({ source: "google", medium: "cpc", landingPath: "/" });
    expect(r.last).toEqual(r.first);
  });
  it("flat + firstTouch → first = firstTouch, last = flat", () => {
    const r = leadTouches({ source: "facebook", medium: "social", at: "2026-11-09T15:00:00Z", clickIdKind: "fbclid", firstTouch: { source: "google", medium: "cpc" } });
    expect(r.first).toEqual({ source: "google", medium: "cpc" });
    expect(r.last).toEqual({ source: "facebook", medium: "social", clickIdKind: "fbclid", at: "2026-11-09T15:00:00Z" });
  });
  it("only firstTouch → both = firstTouch", () => {
    const r = leadTouches({ firstTouch: { referrer: "https://www.google.com/" } });
    expect(r.first).toEqual({ referrer: "https://www.google.com/" });
    expect(r.last).toEqual(r.first);
  });
  it("empty object, empty firstTouch or undefined → none", () => {
    expect(leadTouches({})).toEqual({});
    expect(leadTouches({ firstTouch: {} })).toEqual({});
    expect(leadTouches(undefined)).toEqual({});
  });
});
