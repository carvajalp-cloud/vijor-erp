import { describe, expect, it } from "vitest";

import { EQUIPMENT_TYPES } from "./equipment.js";
import {
  EQUIPMENT_TYPE_LABEL,
  PORTAL_COMMAND_OPS,
  PORTAL_TICKET_FILTERS,
  TICKET_STATUS_LABEL,
  type TimelineRow,
  customerTimeline,
  portalStatusFilter,
  statusChangeText,
} from "./portal.js";
import { OPEN_STATUSES, RESOLUTION_CODES, STAFF_RESOLUTION_CODES, TICKET_STATUSES } from "./ticket.js";

const at = (min: number): Date => new Date(Date.UTC(2026, 10, 12, 15, min));
let n = 0;
const row = (kind: string, extra: Partial<TimelineRow> = {}): TimelineRow => ({
  id: `e${++n}`,
  kind,
  direction: "internal",
  body: `${kind} body`,
  data: {},
  authorName: "TEST Autor",
  at: at(n),
  ...extra,
});

describe("customer timeline (CONTRACT §8.3)", () => {
  it("T-P1 keeps mensaje in/out and estado; drops nota, sistema, escalado", () => {
    const rows = [
      row("mensaje", { direction: "in", body: "Hola, no imprime", authorName: "TEST Ana" }),
      row("nota", { body: "nota interna" }),
      row("sistema", { body: "Ticket creado" }),
      row("estado", { body: "Estado interno", data: { from: "nuevo", to: "en_proceso" } }),
      row("mensaje", { direction: "out", body: "Ya lo revisamos", authorName: "TEST Técnico" }),
      row("escalado", { body: "Escalado nivel 1" }),
    ];
    const out = customerTimeline(rows);
    expect(out).toHaveLength(3);
    expect(out.map((e) => [e.kind, e.direction, e.body])).toEqual([
      ["mensaje", "in", "Hola, no imprime"],
      ["estado", null, "Estado: Nuevo → En proceso"],
      ["mensaje", "out", "Ya lo revisamos"],
    ]);
    expect(out[0]).toMatchObject({ id: rows[0]!.id, authorName: "TEST Ana", at: rows[0]!.at.toISOString() });
    expect(JSON.stringify(out)).not.toContain("interna");
  });

  it("T-P2 estado without data.from shows only the target status", () => {
    expect(customerTimeline([row("estado", { data: { to: "en_proceso" } })])[0]?.body).toBe("Estado: En proceso");
    expect(statusChangeText({ from: "resuelto", to: "resuelto" })).toBe("Estado: Resuelto");
    expect(statusChangeText({ from: "resuelto", to: "cerrado" })).toBe("Estado: Resuelto → Cerrado");
  });

  it("drops sla, visita, adjunto, internal mensaje and estado rows without a known target", () => {
    const out = customerTimeline([
      row("sla"),
      row("visita"),
      row("adjunto"),
      row("mensaje", { direction: "internal" }),
      row("estado", { data: {} }),
      row("estado", { data: { from: "nuevo", to: "inventado" } }),
      row("mensaje", { direction: "in", body: null }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: "mensaje", body: "" });
  });

  it("T-P3 abiertos / resueltos / todos", () => {
    expect(portalStatusFilter("abiertos")).toEqual([...OPEN_STATUSES]);
    expect(portalStatusFilter("resueltos")).toEqual(["resuelto", "cerrado"]);
    expect(portalStatusFilter("todos")).toEqual([...TICKET_STATUSES]);
    expect(PORTAL_TICKET_FILTERS).toEqual(["abiertos", "resueltos", "todos"]);
  });

  it("T-P4 STAFF_RESOLUTION_CODES = every RESOLUTION_CODES value except aplicado_automatico", () => {
    expect([...STAFF_RESOLUTION_CODES]).toEqual(RESOLUTION_CODES.filter((c) => c !== "aplicado_automatico"));
    expect(STAFF_RESOLUTION_CODES).toHaveLength(RESOLUTION_CODES.length - 1);
  });

  it("labels: every status and equipment type has Spanish wording; portal ledger ops", () => {
    for (const s of TICKET_STATUSES) expect(TICKET_STATUS_LABEL[s]).toMatch(/^[A-ZÁÉÍÓÚÑ][a-záéíóúñ ]+$/);
    for (const t of EQUIPMENT_TYPES) expect(EQUIPMENT_TYPE_LABEL[t].length).toBeGreaterThan(1);
    expect(EQUIPMENT_TYPE_LABEL.ap).toBe("Punto de acceso");
    expect(PORTAL_COMMAND_OPS).toEqual(["portal_ticket", "portal_message"]);
  });
});
