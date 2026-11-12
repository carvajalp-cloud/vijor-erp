import { describe, expect, it } from "vitest";

import messages from "../../messages/es-PA.json";

import {
  checkinBody,
  equipmentCreateBody,
  equipmentPatchBody,
  isId,
  isTicketOp,
  isVisitOp,
  photoQuery,
  ticketOps,
  ticketUpstream,
  visitOps,
} from "./ops";
import { errorText, fill, needsLoginText, pendingLabel, t } from "./t";

const ID = "0193f0c2-7a10-7c3e-9b61-3f2a5d8e9c01";
const AT = "2026-11-09T14:00:00.000Z";
const SENT = "2026-11-09T14:05:00.000Z";

describe("route ids and ops (CONTRACT §10.3)", () => {
  it("accepts lowercase uuids only", () => {
    expect(isId(ID)).toBe(true);
    expect(isId(ID.toUpperCase())).toBe(false);
    expect(isId("x")).toBe(false);
    expect(isId(`${ID}0`)).toBe(false);
  });

  it.each(["checkin", "checkout", "no-show", "notes"])("forwards visit op %s", (op) => {
    expect(isVisitOp(op)).toBe(true);
  });

  it.each(["photos", "no_show", "cancel", "constructor", "toString", "__proto__"])("refuses visit op %s", (op) => {
    expect(isVisitOp(op)).toBe(false);
  });

  it.each(["status", "resolve", "notes"])("forwards ticket op %s", (op) => {
    expect(isTicketOp(op)).toBe(true);
  });

  it.each(["assign", "close", "events", "hasOwnProperty"])("refuses ticket op %s", (op) => {
    expect(isTicketOp(op)).toBe(false);
  });
});

describe("queued bodies against mesa's strict DTOs (CONTRACT §4.2)", () => {
  it("check-in keeps clientEventId, at, sentAt and geo", () => {
    const body = { clientEventId: ID, at: AT, sentAt: SENT, geo: { lat: 8.98, lng: -79.52, accuracyM: 12 } };
    expect(checkinBody.parse(body)).toEqual(body);
  });

  it("check-in without a clientEventId or with a device time without offset is refused", () => {
    expect(checkinBody.safeParse({ at: AT }).success).toBe(false);
    expect(checkinBody.safeParse({ clientEventId: ID, at: "2026-11-09 09:00" }).success).toBe(false);
  });

  it("visit notes and ticket ops drop the queue's at/sentAt", () => {
    expect(visitOps.notes.parse({ clientEventId: ID, body: " cable cambiado ", at: AT, sentAt: SENT })).toEqual({ clientEventId: ID, body: "cable cambiado" });
    expect(ticketOps.status.parse({ clientEventId: ID, status: "en_proceso", at: AT, sentAt: SENT })).toEqual({ clientEventId: ID, status: "en_proceso" });
    expect(ticketOps.notes.parse({ clientEventId: ID, body: "revisado", at: AT })).toEqual({ clientEventId: ID, body: "revisado" });
    expect(ticketOps.resolve.parse({ clientEventId: ID, resolutionCode: "resuelto_en_sitio", sentAt: SENT })).toEqual({
      clientEventId: ID,
      resolutionCode: "resuelto_en_sitio",
    });
  });

  it("the PWA only moves a ticket to en_proceso", () => {
    expect(ticketOps.status.safeParse({ clientEventId: ID, status: "esperando_cliente" }).success).toBe(false);
  });

  it("a ticket note goes to /events as an internal nota", () => {
    expect(ticketUpstream(ID, "notes", { clientEventId: ID, body: "x" })).toEqual({ path: `/tickets/${ID}/events`, body: { kind: "nota", clientEventId: ID, body: "x" } });
    expect(ticketUpstream(ID, "resolve", { clientEventId: ID })).toEqual({ path: `/tickets/${ID}/resolve`, body: { clientEventId: ID } });
  });

  it("equipment: create needs type and name; a patch needs a field besides the clientEventId", () => {
    expect(equipmentCreateBody.safeParse({ clientEventId: ID, type: "router", hostname: "TEST router", at: AT }).success).toBe(true);
    expect(equipmentCreateBody.safeParse({ clientEventId: ID, type: "nevera", hostname: "x" }).success).toBe(false);
    expect(equipmentPatchBody.safeParse({ clientEventId: ID }).success).toBe(false);
    expect(equipmentPatchBody.parse({ clientEventId: ID, status: "retirado", at: AT })).toEqual({ clientEventId: ID, status: "retirado" });
  });

  it("a photo needs its clientEventId in the query", () => {
    expect(photoQuery.safeParse({ at: AT }).success).toBe(false);
    expect(photoQuery.parse({ clientEventId: ID, at: AT })).toEqual({ clientEventId: ID, at: AT });
  });
});

describe("copy (CONTRACT §10.6, §4.0)", () => {
  const CODES = [
    "already_done",
    "checkin_required",
    "dependency_pending",
    "visit_closed",
    "ticket_closed",
    "invalid_transition",
    "idempotency_key_reused",
    "no_customer_channel",
    "sin_cupo",
    "slot_not_free",
    "fuera_de_cobertura",
    "sin_contrato_activo",
    "sin_cuenta",
    "account_not_synced",
    "duplicate_serial",
    "email_taken",
    "holiday_exists",
    "site_not_in_account",
    "technician_unknown",
    "account_unknown",
    "not_your_visit",
    "not_technician",
    "forbidden_field",
    "dev_only",
    "payload_too_large",
    "unsupported_media_type",
    "storage_unavailable",
    "session_expired",
  ];

  it("has one Spanish line per §4.0 error code", () => {
    const lines: Record<string, string> = t.errors;
    expect(CODES).toHaveLength(28); // Phase 8: rmm_client_taken, monitor_exists, invalid_target removed with monitoreo
    for (const code of CODES) expect(lines[code], code).toMatch(/\S/);
    expect(errorText("checkin_required")).toBe("Primero marca la llegada a la visita.");
    expect(errorText("nope", "detalle del servidor")).toBe("detalle del servidor");
    expect(errorText(undefined)).toBe(t.errors.unknown);
  });

  it("keeps the contract's texts", () => {
    expect(t.app.name).toBe("Vijor Técnico");
    expect([t.nav.today, t.nav.tickets, t.nav.pending, t.nav.account]).toEqual(["Hoy", "Tickets", "Pendientes", "Cuenta"]);
    expect([t.visit.checkin, t.visit.checkout, t.visit.noShow, t.visit.note, t.visit.photo, t.visit.equipment]).toEqual([
      "Marcar llegada",
      "Terminar visita",
      "Cliente ausente",
      "Agregar nota",
      "Tomar foto",
      "Agregar equipo",
    ]);
    expect(t.visit.summary).toBe("¿Qué hiciste en la visita?");
    expect(t.offline.title).toBe("Sin conexión");
    expect(fill(t.account.logoutPending, { n: 2 })).toBe("Tienes 2 cambios sin enviar. Conéctate para enviarlos antes de salir.");
  });

  it("labels the badge count", () => {
    expect(pendingLabel(0)).toBe("Todo enviado");
    expect(pendingLabel(1)).toBe("1 cambio pendiente");
    expect(pendingLabel(3)).toBe("3 cambios pendientes");
  });

  it("asks to sign in again with the count only when changes wait", () => {
    expect(needsLoginText(2)).toBe("Tu sesión venció. Inicia sesión para enviar 2 cambio(s) pendiente(s).");
    expect(needsLoginText(0)).toBe("Tu sesión venció. Inicia sesión de nuevo.");
    expect(needsLoginText(0)).not.toMatch(/\d/);
  });

  it("promises nothing the ticket may not do and says why Salir waits for the signal", () => {
    // ticket_resuelto reaches the customer only when the ticket notifies them (N16): the hint is conditional
    expect(t.tickets.customerSummaryHint).toMatch(/^Si este ticket avisa al cliente/);
    expect(t.account.logoutOffline).toMatch(/Conéctate/);
    expect(t.account.logoutFailed).toMatch(/Salir/);
  });

  it("speaks to the technician with tú, never usted", () => {
    expect(JSON.stringify(messages)).not.toMatch(/\busted(es)?\b/i);
  });

  it("fills known placeholders and leaves unknown ones visible", () => {
    expect(fill("{n} de {total}", { n: 1 })).toBe("1 de {total}");
  });
});
