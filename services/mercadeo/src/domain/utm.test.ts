import { describe, expect, it } from "vitest";

import { classifyTouch } from "./touch.js";
import { utmFor, withUtm } from "./utm.js";

const SITE = ["vijornetworks.com", "www.vijornetworks.com", "localhost:3100"];
const WA = { source: "whatsapp", medium: "mensaje", campaign: "demo6" };

describe("withUtm (T-U)", () => {
  it("adds the three parameters to an own-site link", () => {
    expect(withUtm("Mira https://vijornetworks.com/soporte-ti hoy", WA, SITE)).toBe(
      "Mira https://vijornetworks.com/soporte-ti?utm_source=whatsapp&utm_medium=mensaje&utm_campaign=demo6 hoy",
    );
  });
  it("appends with & when there is a query", () => {
    expect(withUtm("https://vijornetworks.com/planes?plan=negocio", WA, SITE)).toBe(
      "https://vijornetworks.com/planes?plan=negocio&utm_source=whatsapp&utm_medium=mensaje&utm_campaign=demo6",
    );
  });
  it("keeps an existing utm value", () => {
    expect(withUtm("https://vijornetworks.com/a?utm_campaign=x", WA, SITE)).toBe("https://vijornetworks.com/a?utm_campaign=x&utm_source=whatsapp&utm_medium=mensaje");
    expect(withUtm("https://vijornetworks.com/a?utm_source=a&utm_medium=b&utm_campaign=c", WA, SITE)).toBe("https://vijornetworks.com/a?utm_source=a&utm_medium=b&utm_campaign=c");
  });
  it("leaves other hosts untouched", () => {
    expect(withUtm("https://otro.com/a", WA, SITE)).toBe("https://otro.com/a");
  });
  it("keeps trailing punctuation outside the URL", () => {
    expect(withUtm("Entra a https://vijornetworks.com/a.", WA, SITE)).toBe("Entra a https://vijornetworks.com/a?utm_source=whatsapp&utm_medium=mensaje&utm_campaign=demo6.");
    expect(withUtm("(https://www.vijornetworks.com/b)!", WA, SITE)).toBe("(https://www.vijornetworks.com/b?utm_source=whatsapp&utm_medium=mensaje&utm_campaign=demo6)!");
  });
  it("keeps the fragment after the query", () => {
    expect(withUtm("https://vijornetworks.com/soporte-ti#faq", WA, SITE)).toBe(
      "https://vijornetworks.com/soporte-ti?utm_source=whatsapp&utm_medium=mensaje&utm_campaign=demo6#faq",
    );
    expect(withUtm("https://vijornetworks.com/x?#faq", WA, SITE)).toBe("https://vijornetworks.com/x?utm_source=whatsapp&utm_medium=mensaje&utm_campaign=demo6#faq");
  });
  it("handles several links and an unparsable one", () => {
    expect(withUtm("https://vijornetworks.com/a y http://localhost:3100/b", WA, SITE)).toBe(
      "https://vijornetworks.com/a?utm_source=whatsapp&utm_medium=mensaje&utm_campaign=demo6 y http://localhost:3100/b?utm_source=whatsapp&utm_medium=mensaje&utm_campaign=demo6",
    );
    expect(withUtm("http://[bad", WA, SITE)).toBe("http://[bad");
  });
  it("our own e-mail links are classified as correo (M7)", () => {
    const utm = utmFor("email", "Demo6");
    expect(utm).toEqual({ source: "correo", medium: "mensaje", campaign: "demo6" });
    const tagged = withUtm("https://vijornetworks.com/", utm, SITE);
    const q = new URL(tagged).searchParams;
    expect(classifyTouch({ source: q.get("utm_source") ?? "", medium: q.get("utm_medium") ?? "", campaign: q.get("utm_campaign") ?? "" }, "web", SITE)).toBe("correo");
    expect(utmFor("whatsapp", "x").source).toBe("whatsapp");
  });
});
