import { describe, expect, it } from "vitest";

import { REPEATED_RESOLUTION_NOTE, claimNote, fmtDuration, resolutionNote, ticketRequestDecision, ticketUpdateDecision } from "./tickets.js";

describe("ticketRequestDecision (CONTRACT §6.3)", () => {
  it.each([
    ["no account", null, undefined, false, "pendiente"],
    ["activo, no site", { status: "activo" as const }, undefined, false, "crear"],
    ["activo, own site", { status: "activo" as const }, "s", true, "crear"],
    ["activo, foreign site", { status: "activo" as const }, "s", false, "descartar_sede_ajena"],
    ["suspendido", { status: "suspendido" as const }, undefined, false, "descartar_cuenta_no_activa"],
    ["cancelado", { status: "cancelado" as const }, undefined, false, "descartar_cuenta_no_activa"],
  ])("%s → %s", (_n, account, siteId, siteKnown, expected) => {
    expect(ticketRequestDecision({ account, siteId, siteKnown })).toBe(expected);
  });
});

describe("ticketUpdateDecision (§6.3)", () => {
  it.each([
    ["unknown ticket", null, "ticket.updated" as const, undefined, "pendiente"],
    ["unknown ticket resolved", null, "incident.resolved" as const, undefined, "pendiente"],
    ["note", { status: "abierto" as const }, "ticket.updated" as const, "acknowledged" as const, "nota"],
    ["note without status", { status: "abierto" as const }, "ticket.updated" as const, undefined, "nota"],
    ["updated resolved", { status: "abierto" as const }, "ticket.updated" as const, "resolved" as const, "resuelto"],
    ["incident resolved", { status: "abierto" as const }, "incident.resolved" as const, undefined, "resuelto"],
    ["resolved again", { status: "resuelto" as const }, "incident.resolved" as const, undefined, "nota"],
    ["updated resolved again", { status: "resuelto" as const }, "ticket.updated" as const, "resolved" as const, "nota"],
    ["note after resolution", { status: "resuelto" as const }, "ticket.updated" as const, "open" as const, "nota"],
  ])("%s → %s", (_n, known, type, status, expected) => {
    expect(ticketUpdateDecision({ known, type, status })).toBe(expected);
  });

  it("the repeated-resolution note text", () => {
    expect(REPEATED_RESOLUTION_NOTE).toBe("NetOps volvió a reportar la resolución.");
  });
});

describe("fmtDuration / notes (§6.3)", () => {
  it.each([
    [0, "menos de 1 min"],
    [-5, "menos de 1 min"],
    [1, "1 min"],
    [59, "59 min"],
    [60, "1 h"],
    [61, "1 h 1 min"],
    [1440, "24 h"],
  ])("%i → %s", (min, text) => {
    expect(fmtDuration(min)).toBe(text);
  });

  it("resolutionNote for links, other tickets and with a cause", () => {
    expect(resolutionNote({ durationMin: 42, link: true })).toBe("Resuelto en Vijor NetOps tras 42 min sin servicio.");
    expect(resolutionNote({ durationMin: 42, link: false })).toBe("Resuelto en Vijor NetOps.");
    expect(resolutionNote({ durationMin: 61, link: true, cause: " Corte de fibra " })).toBe(
      "Resuelto en Vijor NetOps tras 1 h 1 min sin servicio. Causa: Corte de fibra",
    );
    expect(resolutionNote({ durationMin: 5, link: false, cause: "  " })).toBe("Resuelto en Vijor NetOps.");
  });

  it("claimNote with and without the credit request", () => {
    expect(claimNote({ claimNumber: "R-1", creditRequested: false })).toBe("Reclamo al operador registrado en Vijor NetOps: número R-1.");
    expect(claimNote({ claimNumber: "R-1", creditRequested: true })).toBe(
      "Reclamo al operador registrado en Vijor NetOps: número R-1. Se pidió al operador el crédito por el tiempo sin servicio.",
    );
  });
});
