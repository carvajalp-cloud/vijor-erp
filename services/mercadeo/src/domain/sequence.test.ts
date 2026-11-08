import { describe, expect, it } from "vitest";

import { enrollKey, enrollmentEndsAt, exitReason, isWhatsappCapable, nextStepAt, pickChannel, stepContent, type ExitInput } from "./sequence.js";
import { fromPa } from "./time.js";

const NOW = new Date("2026-11-16T15:00:00Z");
const exit = (over: Partial<ExitInput>): ExitInput => ({
  trigger: "lead_nuevo",
  stage: "nuevo",
  visitRequested: false,
  quoteAccepted: false,
  replied: false,
  optedOut: false,
  sequenceActive: true,
  now: NOW,
  endsAt: new Date("2026-11-20T15:00:00Z"),
  hasAddress: true,
  ...over,
});

describe("exitReason and pickChannel (T-Q)", () => {
  it("Q1 baja", () => expect(exitReason(exit({ optedOut: true }))).toBe("baja"));
  it("Q2 baja wins over respondio", () => expect(exitReason(exit({ optedOut: true, replied: true }))).toBe("baja"));
  it("Q3 secuencia_inactiva", () => expect(exitReason(exit({ sequenceActive: false, replied: true }))).toBe("secuencia_inactiva"));
  it("Q4 respondio", () => expect(exitReason(exit({ replied: true, stage: "ganado" }))).toBe("respondio"));
  it("Q5 ganado / perdido", () => {
    expect(exitReason(exit({ stage: "ganado" }))).toBe("ganado");
    expect(exitReason(exit({ trigger: "cotizacion_enviada", stage: "perdido" }))).toBe("perdido");
  });
  it("Q6 lead_nuevo with visitRequested and stage nuevo → visita_solicitada", () => expect(exitReason(exit({ visitRequested: true }))).toBe("visita_solicitada"));
  it("Q7 visita_solicitada before etapa_avanzada", () => expect(exitReason(exit({ visitRequested: true, stage: "visita" }))).toBe("visita_solicitada"));
  it("Q8 lead_nuevo with stage visita → etapa_avanzada", () => expect(exitReason(exit({ stage: "visita" }))).toBe("etapa_avanzada"));
  it("Q9 cotizacion_enviada accepted → cotizacion_aceptada", () =>
    expect(exitReason(exit({ trigger: "cotizacion_enviada", stage: "cotizado", quoteAccepted: true }))).toBe("cotizacion_aceptada"));
  it("Q10 cotizacion_enviada with stage cotizado, not accepted, visit requested → null", () =>
    expect(exitReason(exit({ trigger: "cotizacion_enviada", stage: "cotizado", visitRequested: true }))).toBeNull());
  it("Q11 endsAt boundary: now = endsAt → vencida, 1 ms before → null", () => {
    expect(exitReason(exit({ endsAt: NOW }))).toBe("vencida");
    expect(exitReason(exit({ endsAt: new Date(NOW.getTime() + 1) }))).toBeNull();
  });
  it("Q12 sin_direccion", () => expect(exitReason(exit({ hasAddress: false }))).toBe("sin_direccion"));
  it("Q13 preferido with only e-mail → email; with neither → sin_direccion", () => {
    expect(pickChannel({ channel: "preferido" }, { email: "ana@empresa.com" }, { templatesRequired: false })).toEqual({ channel: "email" });
    expect(pickChannel({ channel: "preferido" }, {}, { templatesRequired: false })).toEqual({ skip: "sin_direccion" });
  });
  it("Q14 landline + e-mail → email; landline only → sin_direccion", () => {
    expect(pickChannel({ channel: "preferido" }, { phone: "50722345678", email: "ana@empresa.com" }, { templatesRequired: false })).toEqual({ channel: "email" });
    expect(pickChannel({ channel: "whatsapp" }, { phone: "50722345678" }, { templatesRequired: false })).toEqual({ skip: "sin_direccion" });
  });
  it("Q15 mobile and foreign numbers → whatsapp", () => {
    expect(pickChannel({ channel: "preferido" }, { phone: "50761234567", email: "a@b.com" }, { templatesRequired: false })).toEqual({ channel: "whatsapp" });
    expect(pickChannel({ channel: "whatsapp" }, { phone: "14155550100" }, { templatesRequired: false })).toEqual({ channel: "whatsapp" });
  });
  it("Q16 templatesRequired + step without template + e-mail → email", () =>
    expect(pickChannel({ channel: "whatsapp" }, { phone: "50761234567", email: "a@b.com" }, { templatesRequired: true })).toEqual({ channel: "email" }));
  it("Q17 templatesRequired + no template + no e-mail → sin_plantilla", () => {
    expect(pickChannel({ channel: "preferido" }, { phone: "50761234567" }, { templatesRequired: true })).toEqual({ skip: "sin_plantilla" });
    expect(pickChannel({ channel: "whatsapp" }, { phone: "50761234567", email: " " }, { templatesRequired: true })).toEqual({ skip: "sin_plantilla" });
  });
  it("Q18 templatesRequired + template → whatsapp; email step → email or sin_direccion", () => {
    expect(pickChannel({ channel: "preferido", waTemplateName: "vijor_seguimiento_1" }, { phone: "50761234567", email: "a@b.com" }, { templatesRequired: true })).toEqual({
      channel: "whatsapp",
    });
    expect(pickChannel({ channel: "email" }, { phone: "50761234567", email: "a@b.com" }, { templatesRequired: false })).toEqual({ channel: "email" });
    expect(pickChannel({ channel: "email" }, { phone: "50761234567" }, { templatesRequired: false })).toEqual({ skip: "sin_direccion" });
  });
});

describe("isWhatsappCapable (M4)", () => {
  it.each([
    ["50761234567", true],
    ["50769998877", true],
    ["50722345678", false],
    ["5072345678", false],
    ["507612345678", false],
    ["14155550100", true],
    ["5215512345678", true],
    ["1234567", false],
    ["0123456789", false],
    ["", false],
  ])("%s → %s", (digits, ok) => expect(isWhatsappCapable(digits)).toBe(ok));
});

describe("steps", () => {
  const steps = [
    { ordinal: 1, delayHours: 24 },
    { ordinal: 2, delayHours: 72 },
  ];
  it("nextStepAt = enrolledAt + delay of that step, through the send window", () => {
    // Fri 13 10:00 Panamá + 24 h = Sat 14 10:00 (inside); + 72 h = Mon 16 10:00
    const enrolled = fromPa(2026, 11, 13, 10, 0);
    expect(nextStepAt(enrolled, steps, 1)?.toISOString()).toBe(fromPa(2026, 11, 14, 10, 0).toISOString());
    expect(nextStepAt(enrolled, steps, 2)?.toISOString()).toBe(fromPa(2026, 11, 16, 10, 0).toISOString());
    // Fri 13 15:00 + 24 h = Sat 14 15:00 (closed) → Mon 16 08:00
    expect(nextStepAt(fromPa(2026, 11, 13, 15, 0), steps, 1)?.toISOString()).toBe(fromPa(2026, 11, 16, 8, 0).toISOString());
    expect(nextStepAt(enrolled, steps, 3)).toBeNull();
  });
  it("enrollmentEndsAt caps by validUntil", () => {
    const at = new Date("2026-11-09T15:00:00Z");
    expect(enrollmentEndsAt(at, 10).toISOString()).toBe("2026-11-19T15:00:00.000Z");
    expect(enrollmentEndsAt(at, 30, new Date("2026-11-20T05:00:00Z")).toISOString()).toBe("2026-11-20T05:00:00.000Z");
    expect(enrollmentEndsAt(at, 1, new Date("2026-11-20T05:00:00Z")).toISOString()).toBe("2026-11-10T15:00:00.000Z");
  });
  it("enrollKey", () => {
    expect(enrollKey("seguimiento_lead_nuevo", "L1")).toBe("seguimiento_lead_nuevo:L1");
    expect(enrollKey("recordatorio_cotizacion", "L1", "Q1")).toBe("recordatorio_cotizacion:L1:Q1");
  });
  it("stepContent picks the channel's text", () => {
    const step = { ordinal: 1, delayHours: 24, channel: "preferido" as const, body: "wa", subject: "s", emailBody: "em" };
    expect(stepContent(step, "whatsapp")).toEqual({ body: "wa" });
    expect(stepContent(step, "email")).toEqual({ subject: "s", body: "em" });
    expect(stepContent({ ordinal: 1, delayHours: 1, channel: "email", body: "solo" }, "email")).toEqual({ body: "solo" });
  });
});
