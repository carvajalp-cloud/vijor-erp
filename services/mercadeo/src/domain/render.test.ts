import { describe, expect, it } from "vitest";

import {
  CAMPAIGN_PLACEHOLDERS,
  MissingUnsubscribeUrlError,
  TooLongError,
  UnknownPlaceholderError,
  assertPlaceholders,
  firstName,
  placeholdersIn,
  renderMessage,
} from "./render.js";
import { FOOTER_WHATSAPP, SEEDED_SEQUENCES } from "./texts.js";
import { utmFor } from "./utm.js";

const SITE = ["vijornetworks.com", "www.vijornetworks.com", "localhost:3100"];
const step = (seq: number, ord: number) => {
  const s = SEEDED_SEQUENCES[seq]?.steps[ord];
  if (!s) throw new Error("fixture");
  return s;
};
const BAJA = "http://localhost:3102/preferencias/" + "a".repeat(48);

describe("renderMessage (T-RN)", () => {
  it("RN1 WhatsApp follow-up: placeholder, footer, params", () => {
    const r = renderMessage({ channel: "whatsapp", purpose: "seguimiento", body: step(0, 0).body, vars: { nombre: "Ana" }, siteHosts: SITE });
    expect(r.body).toBe(
      "Hola, Ana: soy del equipo de Vijor Networks. Recibimos tu solicitud y queremos ayudarte. ¿Te viene bien que te llamemos hoy o mañana? Respóndenos por aquí con el horario que prefieras.\n\nSi no quieres recibir más mensajes como este, responde BAJA.",
    );
    expect(r.params).toEqual(["Ana"]);
    expect(r.subject).toBeUndefined();
  });
  it("RN2 empty nombre: 'Hola, {{nombre}}:' renders 'Hola:'", () => {
    const r = renderMessage({ channel: "whatsapp", purpose: "seguimiento", body: "Hola, {{nombre}}: gracias.", vars: { nombre: "  " }, siteHosts: SITE });
    expect(r.body).toBe(`Hola: gracias.${FOOTER_WHATSAPP}`);
    expect(r.params).toEqual([""]);
  });
  it("RN3 e-mail follow-up: subject, footer with the preferences link", () => {
    const s = step(1, 1);
    const r = renderMessage({
      channel: "email",
      purpose: "seguimiento",
      subject: s.subject,
      body: s.emailBody ?? s.body,
      vars: { nombre: "Ana", cotizacion: "COT-2026-0001", enlace: "https://vijornetworks.com/cotizacion/x", vence: "lunes, 16 de noviembre" },
      unsubscribeUrl: BAJA,
      siteHosts: SITE,
    });
    expect(r.subject).toBe("Tu cotización COT-2026-0001 vence el lunes, 16 de noviembre");
    expect(r.body).toBe(
      `Hola, Ana:\n\nTu cotización COT-2026-0001 vence el lunes, 16 de noviembre. Si quieres ajustar algo, responde este correo.\n\nPuedes verla aquí: https://vijornetworks.com/cotizacion/x\n\nEquipo de Vijor Networks\n\n—\nTe escribimos porque nos pediste información sobre nuestros servicios. Si no quieres recibir más correos como este, entra aquí: ${BAJA}\nVijor Networks, S.A.`,
    );
    expect(r.params).toEqual(["Ana", "COT-2026-0001", "lunes, 16 de noviembre", "https://vijornetworks.com/cotizacion/x"]);
  });
  it("RN4 e-mail promotional footer", () => {
    const r = renderMessage({ channel: "email", purpose: "promocional", subject: "Novedades para {{empresa}}", body: "Hola, {{nombre}}:", vars: { nombre: "Luis", empresa: "TEST Ferretería" }, unsubscribeUrl: BAJA, siteHosts: SITE });
    expect(r.subject).toBe("Novedades para TEST Ferretería");
    expect(r.body.endsWith(`Te escribimos porque aceptaste recibir novedades de Vijor Networks. Si no quieres recibir más correos como este, entra aquí: ${BAJA}\nVijor Networks, S.A.`)).toBe(true);
    expect(r.params).toEqual(["Luis"]);
  });
  it("RN5 unknown placeholder → UnknownPlaceholderError; campaigns allow only nombre and empresa", () => {
    expect(() => renderMessage({ channel: "whatsapp", purpose: "promocional", body: "Hola {{precio}}", vars: {}, siteHosts: SITE })).toThrow(UnknownPlaceholderError);
    expect(() =>
      renderMessage({ channel: "whatsapp", purpose: "promocional", body: "Tu {{cotizacion}}", vars: {}, siteHosts: SITE, placeholders: CAMPAIGN_PLACEHOLDERS }),
    ).toThrow(/cotizacion/);
    expect(() => assertPlaceholders("{{ nombre }} de {{empresa}}")).not.toThrow();
    expect(() => assertPlaceholders("{{enlace}}")).toThrow(UnknownPlaceholderError);
    expect(placeholdersIn("{{nombre}} {{ empresa }} {{nombre}}")).toEqual(["nombre", "empresa", "nombre"]);
  });
  it("RN6 UTM on own-site links (campaign), other links untouched, footer after", () => {
    const r = renderMessage({
      channel: "whatsapp",
      purpose: "promocional",
      body: "Mira https://vijornetworks.com/soporte-ti y https://otro.com/a",
      vars: {},
      utm: utmFor("whatsapp", "demo6"),
      siteHosts: SITE,
      placeholders: CAMPAIGN_PLACEHOLDERS,
    });
    expect(r.body).toBe(`Mira https://vijornetworks.com/soporte-ti?utm_source=whatsapp&utm_medium=mensaje&utm_campaign=demo6 y https://otro.com/a${FOOTER_WHATSAPP}`);
    expect(r.params).toEqual([]);
  });
  it("RN7 WhatsApp limit is 1 024 characters after the footer", () => {
    const fits = "x".repeat(1024 - FOOTER_WHATSAPP.length);
    expect(renderMessage({ channel: "whatsapp", purpose: "promocional", body: fits, vars: {}, siteHosts: SITE }).body).toHaveLength(1024);
    expect(() => renderMessage({ channel: "whatsapp", purpose: "promocional", body: `${fits}y`, vars: {}, siteHosts: SITE })).toThrow(TooLongError);
  });
  it("RN8 e-mail needs the preferences link and stays ≤ 10 000 characters", () => {
    expect(() => renderMessage({ channel: "email", purpose: "promocional", subject: "s", body: "b", vars: {}, siteHosts: SITE })).toThrow(MissingUnsubscribeUrlError);
    expect(() => renderMessage({ channel: "email", purpose: "promocional", subject: "s", body: "b".repeat(9990), vars: {}, unsubscribeUrl: BAJA, siteHosts: SITE })).toThrow(TooLongError);
    const r = renderMessage({ channel: "email", purpose: "seguimiento", body: "Sin asunto", vars: {}, unsubscribeUrl: BAJA, siteHosts: SITE });
    expect(r.subject).toBeUndefined();
  });
  it("firstName = first word of the contact name", () => {
    expect(firstName("  Ana María Pérez ")).toBe("Ana");
    expect(firstName(undefined)).toBe("");
  });
  it("error classes carry their data", () => {
    expect(new TooLongError(1100, 1024).message).toBe("message too long: 1100 > 1024");
    expect(new UnknownPlaceholderError("x").placeholder).toBe("x");
  });
});
