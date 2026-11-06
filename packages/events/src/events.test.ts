import { describe, expect, it } from "vitest";

import { ALL_EVENTS, EVENTS_BY_SUBJECT, LeadCreado, PlanActualizado, MODULES, streamNameFor } from "./index.js";

const base = {
  id: "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b2c",
  occurredAt: "2026-11-06T12:00:00.000Z",
  tenantId: "vijor",
  correlationId: "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b2d",
};

describe("event definitions", () => {
  it("every subject is <module>.<entity>.<event>.v<N> and the module is known", () => {
    for (const ev of ALL_EVENTS) {
      expect(ev.subject).toMatch(/^[a-z]+\.[a-z_]+\.[a-z_]+\.v\d+$/);
      expect(MODULES).toContain(ev.producer);
      expect(ev.subject.startsWith(`${ev.producer}.`)).toBe(true);
    }
  });

  it("subjects are unique", () => {
    expect(EVENTS_BY_SUBJECT.size).toBe(ALL_EVENTS.length);
  });

  it("stream naming follows ADR-0003", () => {
    expect(streamNameFor("ventas")).toBe("VIJOR_VENTAS");
  });
});

describe("PlanActualizado", () => {
  it("accepts a valid event and refuses a float price", () => {
    const payload = {
      planCode: "negocio",
      type: "soporte",
      name: "Negocio",
      price: { amount: "300.00", currency: "USD" },
      maxUsers: 15,
      visitsIncluded: 2,
      recommended: true,
      active: true,
      itbmsRate: "0.07",
      effectiveFrom: "2026-11-06T00:00:00.000Z",
    };
    const ok = PlanActualizado.safeParse({ ...base, type: "catalogo.plan.actualizado", version: 1, producer: "catalogo", payload });
    expect(ok.success).toBe(true);

    const bad = PlanActualizado.safeParse({
      ...base,
      type: "catalogo.plan.actualizado",
      version: 1,
      producer: "catalogo",
      payload: { ...payload, price: { amount: "300", currency: "USD" } },
    });
    expect(bad.success).toBe(false);
  });

  it("refuses the wrong producer for the subject", () => {
    const r = PlanActualizado.safeParse({
      ...base,
      type: "catalogo.plan.actualizado",
      version: 1,
      producer: "ventas",
      payload: {},
    });
    expect(r.success).toBe(false);
  });
});

describe("LeadCreado", () => {
  it("requires consent and a known need", () => {
    const r = LeadCreado.safeParse({
      ...base,
      type: "ventas.lead.creado",
      version: 1,
      producer: "ventas",
      payload: {
        leadId: "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b2e",
        source: "web",
        channel: "formulario_soporte",
        contact: { name: "Ana", phone: "50761124242" },
        need: "soporte",
        consent: true,
      },
    });
    expect(r.success).toBe(true);
  });
});
