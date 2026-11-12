import { describe, expect, it } from "vitest";

import { DEFAULT_CALENDAR } from "./agenda.js";
import { PANAMA_HOLIDAYS } from "./holidays-pa.js";
import type { SlaCalendar } from "./sla.js";
import {
  ACK_THROTTLE_HOURS,
  KIND_LABEL,
  OPEN_STATUSES,
  PRIORITY_LABEL,
  PRIORITY_RANK,
  RESOLUTION_CODES,
  RESOLUTION_LABEL,
  STAFF_RESOLUTION_CODES,
  THANKS_WINDOW_HOURS,
  TICKET_KINDS,
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  type TicketStatus,
  canTransition,
  countsAsFirstResponse,
  dedupeKeys,
  formatTicketNumber,
  isOpen,
  isThanksOnly,
  shouldAck,
  ticketRefs,
} from "./ticket.js";
import { fromPanama } from "./time.js";

const cal: SlaCalendar = { cfg: DEFAULT_CALENDAR, holidays: new Set(PANAMA_HOLIDAYS.map((h) => h.day)) };
const thu = (hour: number, minute = 0): Date => fromPanama(2026, 11, 12, hour, minute);

/** §6.4, the expected matrix written independently of the implementation table. */
const ALLOWED: Record<TicketStatus, readonly TicketStatus[]> = {
  nuevo: ["asignado", "en_proceso", "esperando_cliente", "en_sitio", "resuelto"],
  asignado: ["nuevo", "en_proceso", "esperando_cliente", "en_sitio", "resuelto"],
  en_proceso: ["asignado", "esperando_cliente", "en_sitio", "resuelto"],
  esperando_cliente: ["nuevo", "asignado", "en_proceso", "en_sitio", "resuelto"],
  en_sitio: ["en_proceso", "esperando_cliente", "resuelto"],
  resuelto: ["en_proceso", "cerrado"],
  cerrado: [],
};

describe("ticket statuses", () => {
  it("canTransition: the full 7×7 matrix", () => {
    let allowed = 0;
    for (const from of TICKET_STATUSES) {
      for (const to of TICKET_STATUSES) {
        const expected = ALLOWED[from].includes(to);
        expect(canTransition(from, to), `${from} → ${to}`).toBe(expected);
        if (expected) allowed++;
      }
    }
    expect(allowed).toBe(24);
  });

  it("isOpen for every status", () => {
    expect(TICKET_STATUSES.filter((s) => isOpen(s))).toEqual(["nuevo", "asignado", "en_proceso", "esperando_cliente", "en_sitio"]);
    expect(isOpen("resuelto")).toBe(false);
    expect(isOpen("cerrado")).toBe(false);
    expect(OPEN_STATUSES).toHaveLength(5);
  });

  it("countsAsFirstResponse (N7)", () => {
    expect(countsAsFirstResponse({ by: "staff", action: "mensaje" })).toBe(true);
    expect(countsAsFirstResponse({ by: "staff", action: "nota" })).toBe(false);
    expect(countsAsFirstResponse({ by: "staff", action: "estado", to: "en_proceso" })).toBe(true);
    expect(countsAsFirstResponse({ by: "staff", action: "estado", to: "esperando_cliente" })).toBe(false);
    expect(countsAsFirstResponse({ by: "staff", action: "asignacion" })).toBe(false);
    expect(countsAsFirstResponse({ by: "cliente", action: "mensaje" })).toBe(false);
    expect(countsAsFirstResponse({ by: "staff", action: "checkin" })).toBe(true);
    expect(countsAsFirstResponse({ by: "staff", action: "resolve" })).toBe(true);
    expect(countsAsFirstResponse({ by: "sistema", action: "resolve" })).toBe(true);
    expect(countsAsFirstResponse({ by: "sistema", action: "estado", to: "en_proceso" })).toBe(false);
    expect(countsAsFirstResponse({ by: "cliente", action: "checkin" })).toBe(false);
  });

  it("priorities and resolution codes", () => {
    expect([...TICKET_PRIORITIES].sort((a, b) => PRIORITY_RANK[b] - PRIORITY_RANK[a])).toEqual(["critica", "alta", "media", "baja"]);
    expect(RESOLUTION_CODES).toContain("alerta_resuelta");
    expect(RESOLUTION_CODES).toContain("recuperado");
    expect(RESOLUTION_CODES).toContain("mantenimiento_realizado");
    // Phase 5 (D12): the Microsoft 365 code exists for the system only
    expect(RESOLUTION_CODES).toContain("aplicado_automatico");
    expect(RESOLUTION_LABEL.aplicado_automatico).toBe("aplicado automáticamente");
    expect(STAFF_RESOLUTION_CODES).not.toContain("aplicado_automatico");
  });

  it("timeline labels: every code has Spanish wording without raw codes (copy rule)", () => {
    const labels = [
      ...RESOLUTION_CODES.map((c) => RESOLUTION_LABEL[c]),
      ...TICKET_KINDS.map((k) => KIND_LABEL[k]),
      ...TICKET_PRIORITIES.map((p) => PRIORITY_LABEL[p]),
    ];
    // words only (a product name such as "Vijor NetOps" keeps its capitals); never a raw code with "_"
    for (const label of labels) expect(label).toMatch(/^[a-záéíóúñA-Z ]+$/);
    expect(RESOLUTION_LABEL.resuelto_remoto).toBe("resuelto de forma remota");
    expect(RESOLUTION_LABEL.alerta_resuelta).toBe("alerta resuelta en Vijor NetOps");
    expect(KIND_LABEL.alerta_rmm).toBe("alerta técnica");
    expect(PRIORITY_LABEL.critica).toBe("crítica");
  });
});

describe("numbers, refs and dedupe keys", () => {
  it("formatTicketNumber", () => {
    expect(formatTicketNumber(2026, 42)).toBe("TK-2026-0042");
    expect(formatTicketNumber(2027, 12345)).toBe("TK-2027-12345");
  });

  it("external refs and dedupe keys", () => {
    expect(ticketRefs.conversation("c1")).toBe("conversation:c1");
    expect(ticketRefs.netops("NO-8812")).toBe("netops:NO-8812");
    expect(Object.keys(ticketRefs).sort()).toEqual(["conversation", "netops", "preventiva"]); // Phase 8: no rmm/backup/link producers
    expect(ticketRefs.preventiva("acc", "2026-11")).toBe("preventiva:acc:2026-11");
    expect(dedupeKeys.whatsapp("wamid.1")).toBe("wa:wamid.1");
    expect(dedupeKeys.pwa("e1")).toBe("pwa:e1");
    expect(dedupeKeys.escalation("t1", 60)).toBe("sla:t1:e60");
    expect(dedupeKeys.breach("t1", "sitio")).toBe("sla:t1:breach:sitio");
    expect(dedupeKeys.netops("NO-1", "nota", "2026-11-10T12:00:00.000Z")).toBe("netops:NO-1:nota:2026-11-10T12:00:00.000Z");
    expect(dedupeKeys.watch("v1")).toBe("watch:v1");
    expect(dedupeKeys.security("t1", "hint")).toBe("sec:t1:hint");
    expect(dedupeKeys.extraQuote("q1", "enviada")).toBe("xq:q1:enviada");
    expect(KIND_LABEL.incidente_seguridad).toBe("incidente de seguridad");
  });
});

describe("thanks-only messages (N18)", () => {
  it("recognises short thanks, ok and emoji", () => {
    expect(THANKS_WINDOW_HOURS).toBe(72);
    expect(isThanksOnly("¡Gracias!")).toBe(true);
    expect(isThanksOnly("ok, listo")).toBe(true);
    expect(isThanksOnly("👍")).toBe(true);
    expect(isThanksOnly("🙏🏽")).toBe(true);
    expect(isThanksOnly(String.fromCodePoint(0x2764, 0xfe0f))).toBe(true); // heart + emoji variation selector
    expect(isThanksOnly(String.fromCodePoint(0x1f468, 0x200d, 0x1f4bb, 0x20, 0x1f44d))).toBe(true); // ZWJ sequence + thumbs up
    expect(isThanksOnly(String.fromCodePoint(0x200d, 0xfe0f))).toBe(false); // joiners alone are not an emoji
    expect(isThanksOnly("Muchas gracias, ya funciona 🙌")).toBe(true);
  });

  it("anything else opens a new ticket", () => {
    expect(isThanksOnly("gracias, pero sigue sin internet")).toBe(false);
    expect(isThanksOnly("gracias, la impresora no imprime")).toBe(false);
    expect(isThanksOnly("ya no funciona")).toBe(false);
    expect(isThanksOnly("muy bien")).toBe(false);
    expect(isThanksOnly("?")).toBe(false);
    expect(isThanksOnly("   ")).toBe(false);
    expect(isThanksOnly(undefined)).toBe(false);
  });

  it("40 normalized chars at most", () => {
    const forty = "gracias gracias gracias gracias listo ok";
    const fortyOne = "gracias gracias gracias gracias listo oki";
    expect(forty).toHaveLength(40);
    expect(fortyOne).toHaveLength(41);
    expect(isThanksOnly(forty)).toBe(true);
    expect(isThanksOnly(fortyOne)).toBe(false);
  });
});

describe("follow-up acknowledgement (N17)", () => {
  it("throttles to one per 4 h and answers quiet threads or after hours", () => {
    expect(ACK_THROTTLE_HOURS).toBe(4);
    expect(shouldAck({ now: thu(10, 10), lastMessageAt: thu(10), lastAckAt: thu(10) }, cal)).toBe(false);
    expect(shouldAck({ now: thu(15), lastMessageAt: thu(10), lastAckAt: thu(10) }, cal)).toBe(true);
    expect(shouldAck({ now: thu(19), lastMessageAt: thu(17, 55), lastAckAt: thu(9) }, cal)).toBe(true);
    expect(shouldAck({ now: thu(19, 30), lastMessageAt: thu(19), lastAckAt: thu(18, 30) }, cal)).toBe(false);
    expect(shouldAck({ now: thu(11), lastMessageAt: null, lastAckAt: null }, cal)).toBe(true);
    expect(shouldAck({ now: thu(15), lastMessageAt: thu(14), lastAckAt: thu(9) }, cal)).toBe(false);
  });
});
