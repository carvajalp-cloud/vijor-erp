import { describe, expect, it } from "vitest";

import { assertPlaceholders, SEQUENCE_PLACEHOLDERS } from "./render.js";
import {
  FOOTER_EMAIL_PROMOCIONAL,
  FOOTER_EMAIL_SEGUIMIENTO,
  FOOTER_WHATSAPP,
  PROMISE_WORDS,
  SEEDED_SEQUENCES,
  SEND_WINDOW_LABEL,
  containsPromiseWord,
  foldText,
  promiseWordWarnings,
} from "./texts.js";

const seededTexts = (): string[] => [
  FOOTER_WHATSAPP,
  FOOTER_EMAIL_SEGUIMIENTO,
  FOOTER_EMAIL_PROMOCIONAL,
  ...SEEDED_SEQUENCES.flatMap((s) => [s.name, ...s.steps.flatMap((st) => [st.body, st.subject ?? "", st.emailBody ?? ""])]),
];

describe("texts (§12.1, §14)", () => {
  it("PROMISE_WORDS is the contract's list", () => {
    expect(PROMISE_WORDS).toEqual(["sin costo", "gratis", "2 horas", "garantía", "ilimitado", "precio", "$"]);
  });
  it("no seeded text contains a promise word (case- and accent-insensitive)", () => {
    for (const text of seededTexts()) {
      for (const w of PROMISE_WORDS) expect(containsPromiseWord(text, w), `${w} in ${text}`).toBe(false);
      expect(promiseWordWarnings(text)).toEqual([]);
    }
  });
  it("promiseWordWarnings rows", () => {
    expect(promiseWordWarnings("Instalación gratis")).toEqual(["El texto dice «gratis». Revisa que el sitio ya lo muestre."]);
    expect(promiseWordWarnings("Desde $375 al mes")).toEqual(["El texto dice «$». Revisa que el sitio ya lo muestre."]);
    expect(promiseWordWarnings("Hola, te escribimos del equipo.")).toEqual([]);
    expect(promiseWordWarnings("GARANTIA total y soporte ILIMITADO")).toEqual([
      "El texto dice «garantía». Revisa que el sitio ya lo muestre.",
      "El texto dice «ilimitado». Revisa que el sitio ya lo muestre.",
    ]);
    expect(promiseWordWarnings("Respuesta en 2 horas, sin costo, mejor precio")).toHaveLength(3);
    // a word must start at a word boundary: "12 horas" is not "2 horas"
    expect(promiseWordWarnings("abierto 12 horas")).toEqual([]);
    expect(promiseWordWarnings("Precios nuevos")).toHaveLength(1);
  });
  it("foldText removes accents and case", () => {
    expect(foldText("GARANTÍA Ñandú")).toBe("garantia nandu");
  });
  it("footers verbatim", () => {
    expect(FOOTER_WHATSAPP).toBe("\n\nSi no quieres recibir más mensajes como este, responde BAJA.");
    expect(FOOTER_EMAIL_SEGUIMIENTO).toContain("Te escribimos porque nos pediste información sobre nuestros servicios.");
    expect(FOOTER_EMAIL_PROMOCIONAL).toContain("Te escribimos porque aceptaste recibir novedades de Vijor Networks.");
    expect(SEND_WINDOW_LABEL).toBe("L–V 8:00–18:00, S 8:00–12:00, sin domingos ni feriados");
  });
  it("seeded sequences (§12.1, D19)", () => {
    expect(SEEDED_SEQUENCES.map((s) => [s.code, s.name, s.trigger, s.maxDays, s.version, s.steps.map((st) => [st.ordinal, st.delayHours, st.channel])])).toEqual([
      ["seguimiento_lead_nuevo", "Seguimiento de solicitudes nuevas", "lead_nuevo", 10, 1, [[1, 24, "preferido"], [2, 72, "preferido"]]],
      ["recordatorio_cotizacion", "Recordatorio de cotización", "cotizacion_enviada", 30, 1, [[1, 48, "preferido"], [2, 120, "preferido"]]],
    ]);
    for (const s of SEEDED_SEQUENCES) {
      for (const st of s.steps) {
        for (const t of [st.body, st.subject ?? "", st.emailBody ?? ""]) expect(() => assertPlaceholders(t, SEQUENCE_PLACEHOLDERS)).not.toThrow();
        expect(st.subject).toBeTruthy();
        expect(st.emailBody).toBeTruthy();
      }
    }
    expect(SEEDED_SEQUENCES[1]?.steps[1]?.body).toBe(
      "Hola, {{nombre}}: tu cotización {{cotizacion}} vence el {{vence}}. Si quieres ajustar algo, respóndenos por aquí. Puedes verla aquí: {{enlace}}",
    );
  });
});
