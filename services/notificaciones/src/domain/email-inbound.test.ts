import { describe, expect, it } from "vitest";

import { INBOUND_TEXT_MAX, inboundSkipReason, inboundText } from "./email-inbound.js";

const own = { mailbox: "info@vijornetworks.com", ignoreDomains: ["vijornetworks.com"] };

describe("inboundSkipReason", () => {
  it("a person writing in is a contact", () => {
    expect(inboundSkipReason({ fromAddress: "ana@empresa.com", headers: {} }, own)).toBeUndefined();
  });
  it("ignores our own mailbox and domain", () => {
    expect(inboundSkipReason({ fromAddress: "INFO@vijornetworks.com", headers: {} }, own)).toBe("propio");
    expect(inboundSkipReason({ fromAddress: "pablo@vijornetworks.com", headers: {} }, own)).toBe("dominio_interno");
  });
  it("ignores bounces, automatic replies and lists", () => {
    expect(inboundSkipReason({ fromAddress: "mailer-daemon@x.com", headers: {} }, own)).toBe("sistema");
    expect(inboundSkipReason({ fromAddress: "noreply@banco.com", headers: {} }, own)).toBe("sistema");
    expect(inboundSkipReason({ fromAddress: "ana@empresa.com", headers: { "auto-submitted": "auto-replied" } }, own)).toBe("automatico");
    expect(inboundSkipReason({ fromAddress: "ana@empresa.com", headers: { "auto-submitted": "no" } }, own)).toBeUndefined();
    expect(inboundSkipReason({ fromAddress: "ana@empresa.com", headers: { precedence: "bulk" } }, own)).toBe("automatico");
    expect(inboundSkipReason({ fromAddress: "news@tienda.com", headers: { "list-unsubscribe": "<mailto:x>" } }, own)).toBe("lista");
  });
  it("ignores a message without sender", () => {
    expect(inboundSkipReason({ fromAddress: "", headers: {} }, own)).toBe("sin_remitente");
  });
});

describe("inboundText", () => {
  it("keeps the new text and drops the quoted thread", () => {
    const text = "Hola, quiero cotizar internet para 10 usuarios.\r\n\r\n\r\nGracias\r\n\r\nDe: Info <info@vijornetworks.com>\r\nEnviado: lunes\r\nCotización anterior";
    expect(inboundText(text)).toBe("Hola, quiero cotizar internet para 10 usuarios.\n\nGracias");
  });
  it("drops > quoted lines and 'wrote:' blocks", () => {
    expect(inboundText("Sí, me interesa\n> línea citada\nOn Mon, Dec 1 Ana wrote:\nviejo")).toBe("Sí, me interesa");
    expect(inboundText("Perfecto\nEl lun, 1 dic 2026 a las 10:00, Vijor escribió:\nviejo")).toBe("Perfecto");
  });
  it("caps the length", () => {
    expect(inboundText("a".repeat(INBOUND_TEXT_MAX + 50))).toHaveLength(INBOUND_TEXT_MAX);
  });
});
