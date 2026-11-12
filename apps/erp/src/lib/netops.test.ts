import { describe, expect, it } from "vitest";

import { isTechnicalTicket, netopsOrigin } from "./netops";
import type { TicketEventView } from "./types";

/** Phase 8 (CONTRACT §9.1): the ticket's "Origen: Vijor NetOps" panel reads only the ticket's first `sistema` event. */

function ev(kind: TicketEventView["kind"], data: Record<string, unknown>): TicketEventView {
  return { id: `e-${Math.random()}`, kind, direction: "internal", body: null, data, authorKind: "sistema", authorName: null, at: "2026-11-10T12:00:00.000Z" };
}

describe("netopsOrigin", () => {
  it("reads the first sistema event that carries a NetOps externalId", () => {
    const o = netopsOrigin({
      events: [
        ev("nota", { externalId: "not-this" }),
        ev("sistema", { note: "sin datos" }),
        ev("sistema", {
          externalId: "sim-1",
          kind: "link_down",
          kindRaw: "link.down",
          severity: "critical",
          startedAt: "2026-11-10T11:00:00.000Z",
          siteName: "Sede principal",
          links: [{ label: "Panel", url: "https://netops.example.test/i/1" }, { label: "Script", url: "javascript:alert(1)" }, "x", { url: "http://ok.test" }],
        }),
        ev("sistema", { externalId: "sim-2" }),
      ],
    });
    expect(o).toEqual({
      externalId: "sim-1",
      kind: "link_down",
      kindRaw: "link.down",
      severity: "critical",
      startedAt: "2026-11-10T11:00:00.000Z",
      siteName: "Sede principal",
      links: [{ label: "Panel", url: "https://netops.example.test/i/1" }, { label: "Enlace", url: "http://ok.test" }],
    });
  });

  it("null without NetOps data; missing fields are null; at most 10 links", () => {
    expect(netopsOrigin({ events: [] })).toBeNull();
    expect(netopsOrigin({ events: [ev("sistema", { externalId: "  " })] })).toBeNull();
    const many = Array.from({ length: 12 }, (_, i) => ({ label: `L${i}`, url: `https://x.test/${i}` }));
    const o = netopsOrigin({ events: [ev("sistema", { externalId: "n-9", links: many, severity: 3 })] });
    expect(o?.links).toHaveLength(10);
    expect(o?.severity).toBeNull();
    expect(o?.kind).toBeNull();
    expect(netopsOrigin({ events: [ev("sistema", { externalId: "n-9", links: "nope" })] })?.links).toEqual([]);
  });
});

describe("isTechnicalTicket", () => {
  it("NetOps tickets and the retired monitoring's tickets only", () => {
    expect(isTechnicalTicket({ channel: "monitor", externalRef: "netops:sim-1" })).toBe(true);
    expect(isTechnicalTicket({ channel: "rmm", externalRef: null })).toBe(true);
    expect(isTechnicalTicket({ channel: "manual", externalRef: "backup:abc" })).toBe(true);
    expect(isTechnicalTicket({ channel: "whatsapp", externalRef: "link:abc" })).toBe(true);
    expect(isTechnicalTicket({ channel: "whatsapp", externalRef: null })).toBe(false);
    expect(isTechnicalTicket({ channel: "portal", externalRef: "portal:1" })).toBe(false);
  });
});
