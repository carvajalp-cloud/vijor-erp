import { describe, expect, it } from "vitest";

import {
  ACK_OUTSIDE_HOURS_NOTE,
  ACK_WITHIN_HOURS_NOTE,
  NO_CARRIER_EMAIL_PREFIX,
  PRIORITY_LABEL,
  SLA_KIND_LABEL,
  TEMPLATES,
  ackHoursNote,
  endSentence,
  firstText,
  fmtDay,
  fmtDuration,
  fmtRange,
  fmtTime,
  fmtWhen,
  openedHoursNote,
  render,
  summaryLine,
  ticketLink,
  waId,
} from "./templates.js";

/** ICU may use no-break spaces in time formats; compare single-line texts with plain spaces. */
const plain = (s: string): string => s.replace(/[^\S\n]/g, " ");

const T = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b2e";
const AT = "2026-11-12T15:30:00.000Z"; // Thu 12-Nov-2026 10:30 Panamá
const number = "TK-2026-0042";
const company = "Cliente Demo, S.A.";
const site = "Sede principal";
const address = "Calle 50, San Francisco";
const link = ticketLink("http://localhost:3101", T);

/** Sample variables per Phase-3 template code, built with the same helpers the handlers use (CONTRACT §8.1). */
const PHASE3_SAMPLES: Record<string, Record<string, string | number>> = {
  ticket_abierto: { name: "Ana Pérez", number, hoursNote: openedHoursNote("2026-11-12T23:30:00.000Z", "2026-11-13T13:00:00.000Z") },
  ticket_mensaje_agregado: { number, hoursNote: ackHoursNote(false) },
  ticket_respuesta: { body: "Hola, Ana: ya estamos revisando tu enlace de forma remota.", agent: "Soporte", number },
  ticket_resuelto: { name: "Ana Pérez", number, summaryLine: summaryLine("Cambiamos el cable del router y el enlace quedó estable.") },
  ticket_escalado: { number, company, priority: PRIORITY_LABEL.critica, elapsed: 60, level: 60, due: fmtWhen(AT), subject: "No tenemos internet", assignee: "sin asignar", link },
  sla_incumplido: { number, company, kindLabel: SLA_KIND_LABEL.respuesta, due: fmtWhen(AT), link },
  visita_sin_checkin: { technician: "Técnico Vijor", company: "sin cliente", address, when: fmtWhen(AT), grace: 15, number: "—" },
  visita_soporte_confirmada: { name: "Ana Pérez", number, day: fmtDay(AT), range: fmtRange(AT, 120), address, technician: "Técnico Vijor" },
  visita_preventiva_agendada: { name: "Ana Pérez", day: fmtDay(AT), range: fmtRange(AT, 120), address, technician: "Técnico Vijor" },
  enlace_caido: { name: "Ana Pérez", site, since: fmtWhen(AT) },
  reclamo_operador: { prefix: NO_CARRIER_EMAIL_PREFIX, carrier: "el operador", company, circuit: "CIR-1", site, address: "sin dato", since: fmtWhen(AT), target: "http://127.0.0.1:9/" },
  enlace_recuperado: { name: "Ana Pérez", site, at: fmtWhen(AT), downtime: fmtDuration(65) },
  monitoreo_sin_control: { target: "https://dns.google", since: fmtWhen(AT) },
  monitoreo_control_restablecido: { at: fmtWhen(AT), downtime: fmtDuration(12) },
};

const variablesOf = (text: string): string[] => [...text.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)].map((m) => m[1] ?? "");

describe("Phase-3 templates (CONTRACT §8.1)", () => {
  it("defines every code on its channels, with the Meta template name on customer-facing ones", () => {
    const channels = (code: string) => TEMPLATES.filter((t) => t.code === code).map((t) => t.channel).sort();
    expect(channels("ticket_abierto")).toEqual(["whatsapp"]);
    expect(channels("ticket_mensaje_agregado")).toEqual(["whatsapp"]);
    expect(channels("ticket_respuesta")).toEqual(["whatsapp"]);
    expect(channels("ticket_resuelto")).toEqual(["whatsapp"]);
    expect(channels("ticket_escalado")).toEqual(["email", "whatsapp"]);
    expect(channels("sla_incumplido")).toEqual(["email", "whatsapp"]);
    expect(channels("visita_sin_checkin")).toEqual(["email", "whatsapp"]);
    expect(channels("visita_soporte_confirmada")).toEqual(["whatsapp"]);
    expect(channels("visita_preventiva_agendada")).toEqual(["whatsapp"]);
    expect(channels("enlace_caido")).toEqual(["whatsapp"]);
    expect(channels("reclamo_operador")).toEqual(["email"]);
    expect(channels("enlace_recuperado")).toEqual(["whatsapp"]);
    expect(channels("monitoreo_sin_control")).toEqual(["email", "whatsapp"]);
    expect(channels("monitoreo_control_restablecido")).toEqual(["email", "whatsapp"]);
    const wa = Object.fromEntries(TEMPLATES.filter((t) => t.waTemplateName).map((t) => [t.code, t.waTemplateName]));
    expect(wa).toEqual({
      ticket_abierto: "vijor_ticket_abierto",
      ticket_mensaje_agregado: "vijor_ticket_mensaje_agregado",
      ticket_respuesta: "vijor_ticket_respuesta",
      ticket_resuelto: "vijor_ticket_resuelto",
      visita_soporte_confirmada: "vijor_visita_soporte",
      visita_preventiva_agendada: "vijor_visita_preventiva",
      enlace_caido: "vijor_enlace_caido",
      enlace_recuperado: "vijor_enlace_recuperado",
    });
    // every email template has a subject; codes + channels are unique (the seed's unique index)
    expect(TEMPLATES.filter((t) => t.channel === "email" && !t.subject)).toEqual([]);
    expect(new Set(TEMPLATES.map((t) => `${t.code}/${t.channel}`)).size).toBe(TEMPLATES.length);
  });

  it("the handlers' variables cover every placeholder of each Phase-3 template", () => {
    for (const [code, vars] of Object.entries(PHASE3_SAMPLES)) {
      for (const t of TEMPLATES.filter((x) => x.code === code)) {
        const used = variablesOf(`${t.subject ?? ""} ${t.body}`);
        expect(used.filter((v) => !(v in vars)), `${code}/${t.channel}`).toEqual([]);
      }
    }
  });

  it("every template renders without {{, undefined or usted", () => {
    expect(TEMPLATES.length).toBeGreaterThanOrEqual(32);
    for (const t of TEMPLATES) {
      const vars: Record<string, string | number> = PHASE3_SAMPLES[t.code] ?? Object.fromEntries(variablesOf(`${t.subject ?? ""} ${t.body}`).map((v) => [v, `valor ${v}`]));
      for (const text of [render(t.body, vars), render(t.subject ?? "", vars)]) {
        expect(text, `${t.code}/${t.channel}`).not.toContain("{{");
        expect(text, `${t.code}/${t.channel}`).not.toContain("undefined");
        expect(text, `${t.code}/${t.channel}`).not.toMatch(/usted/i);
      }
    }
  });

  it("renders the exact customer texts", () => {
    const tpl = (code: string, channel: "whatsapp" | "email" = "whatsapp") => {
      const t = TEMPLATES.find((x) => x.code === code && x.channel === channel);
      if (!t) throw new Error(`missing ${code}/${channel}`);
      return t;
    };
    expect(plain(render(tpl("ticket_abierto").body, { name: "Ana Pérez", number, hoursNote: openedHoursNote(AT, AT) }))).toBe(
      "Hola, Ana Pérez: recibimos tu solicitud. Tu número de ticket es TK-2026-0042. Si quieres agregar algo, escríbelo en este mismo chat: todo queda en tu ticket.",
    );
    expect(plain(render(tpl("ticket_abierto").body, PHASE3_SAMPLES["ticket_abierto"] ?? {}))).toBe(
      "Hola, Ana Pérez: recibimos tu solicitud. Tu número de ticket es TK-2026-0042. Escribiste fuera de nuestro horario: te respondemos desde el viernes, 13 de noviembre a las 8:00 a. m. Si quieres agregar algo, escríbelo en este mismo chat: todo queda en tu ticket.",
    );
    expect(render(tpl("ticket_mensaje_agregado").body, { number, hoursNote: ackHoursNote(true) })).toBe("Agregamos tu mensaje a tu ticket TK-2026-0042. Un técnico lo revisa y te responde por aquí.");
    expect(render(tpl("ticket_respuesta").body, PHASE3_SAMPLES["ticket_respuesta"] ?? {})).toBe(
      "Hola, Ana: ya estamos revisando tu enlace de forma remota.\n\n— Soporte, Vijor Networks · ticket TK-2026-0042",
    );
    expect(render(tpl("ticket_resuelto").body, PHASE3_SAMPLES["ticket_resuelto"] ?? {})).toBe(
      "Listo, Ana Pérez: dimos por resuelto tu ticket TK-2026-0042.\nResumen: Cambiamos el cable del router y el enlace quedó estable.\nSi algo sigue fallando, escríbenos por aquí y te ayudamos.",
    );
    expect(render(tpl("ticket_resuelto").body, { name: "Ana", number, summaryLine: summaryLine(undefined) })).toBe(
      "Listo, Ana: dimos por resuelto tu ticket TK-2026-0042.\nSi algo sigue fallando, escríbenos por aquí y te ayudamos.",
    );
    expect(plain(render(tpl("visita_soporte_confirmada").body, PHASE3_SAMPLES["visita_soporte_confirmada"] ?? {}))).toBe(
      "Listo, Ana Pérez: agendamos la visita de soporte de tu ticket TK-2026-0042 para el jueves, 12 de noviembre, de 10:30 a. m. a 12:30 p. m., en Calle 50, San Francisco. Te visitará Técnico Vijor. Si necesitas cambiarla, respóndenos por aquí.",
    );
    // "a. m." closes the sentence: never "a. m.."
    expect(plain(render(tpl("enlace_recuperado").body, PHASE3_SAMPLES["enlace_recuperado"] ?? {}))).toBe(
      "Buenas noticias, Ana Pérez: el internet de Sede principal volvió a funcionar el jueves, 12 de noviembre a las 10:30 a. m. Estuvo caído 1 h 5 min. Si notas algo raro, escríbenos por aquí.",
    );
    expect(plain(render(tpl("enlace_caido").body, PHASE3_SAMPLES["enlace_caido"] ?? {}))).toBe(
      "Hola, Ana Pérez: detectamos que el internet de Sede principal está caído desde el jueves, 12 de noviembre a las 10:30 a. m. Ya estamos trabajando en eso y reportamos la falla al operador. Te avisamos por aquí apenas vuelva.",
    );
    for (const t of TEMPLATES) {
      const vars = PHASE3_SAMPLES[t.code];
      if (vars) expect(plain(render(t.body, vars)), `${t.code}/${t.channel}`).not.toMatch(/m\.\./);
    }
    const claim = tpl("reclamo_operador", "email");
    expect(render(claim.subject ?? "", PHASE3_SAMPLES["reclamo_operador"] ?? {})).toBe("[Sin correo del operador] Reclamo por caída del servicio · circuito CIR-1 · Cliente Demo, S.A.");
    expect(render(claim.subject ?? "", { prefix: "", circuit: "sin dato", company })).toBe("Reclamo por caída del servicio · circuito sin dato · Cliente Demo, S.A.");
    expect(plain(render(tpl("ticket_escalado").body, PHASE3_SAMPLES["ticket_escalado"] ?? {}))).toBe(
      `Atención: el ticket TK-2026-0042 de Cliente Demo, S.A. (prioridad crítica) lleva 60 minutos hábiles sin respuesta (nivel 60). La respuesta vence el jueves, 12 de noviembre a las 10:30 a. m. Asunto: No tenemos internet. Responsable: sin asignar. http://localhost:3101/tickets/${T}`,
    );
  });
});

describe("helpers", () => {
  it("waId adds 507 to Panamá numbers typed without the country code (N24)", () => {
    expect(waId("6112-4242")).toBe("50761124242");
    expect(waId("+507 6112-4242")).toBe("50761124242");
    expect(waId("50761124242")).toBe("50761124242");
    expect(waId("13105551234")).toBe("13105551234");
    expect(waId("260-1234")).toBe("5072601234");
    expect(waId("12345")).toBe("12345");
  });

  it("formats Panamá times, instants and durations", () => {
    expect(plain(fmtTime("2026-11-12T13:00:00.000Z"))).toBe("8:00 a. m.");
    expect(plain(fmtWhen(AT))).toBe("el jueves, 12 de noviembre a las 10:30 a. m.");
    expect(plain(fmtWhen("2026-11-12T18:15:00.000Z"))).toBe("el jueves, 12 de noviembre a la 1:15 p. m.");
    expect(plain(fmtWhen("2026-11-16T22:00:00.000Z"))).toBe("el lunes, 16 de noviembre a las 5:00 p. m.");
    expect(fmtDuration(45)).toBe("45 min");
    expect(fmtDuration(65)).toBe("1 h 5 min");
    expect(fmtDuration(120)).toBe("2 h");
    expect(fmtDuration(0)).toBe("0 min");
    expect(fmtDuration(-3)).toBe("0 min");
  });

  it("labels priorities and SLA kinds in Spanish", () => {
    expect(PRIORITY_LABEL).toEqual({ critica: "crítica", alta: "alta", media: "media", baja: "baja" });
    expect(SLA_KIND_LABEL).toEqual({ respuesta: "respuesta remota", sitio: "atención en sitio" });
  });

  it("builds the optional notes", () => {
    expect(openedHoursNote(AT, undefined)).toBe("");
    expect(openedHoursNote(AT, "2026-11-12T15:31:00.000Z")).toBe(""); // one minute is not "out of hours"
    expect(plain(openedHoursNote(AT, "2026-11-12T15:31:01.000Z"))).toBe(" Escribiste fuera de nuestro horario: te respondemos desde el jueves, 12 de noviembre a las 10:31 a. m.");
    expect(ackHoursNote(true)).toBe(ACK_WITHIN_HOURS_NOTE);
    expect(ackHoursNote(false)).toBe(ACK_OUTSIDE_HOURS_NOTE);
    expect(ackHoursNote(undefined)).toBe(ACK_OUTSIDE_HOURS_NOTE);
    expect(ACK_OUTSIDE_HOURS_NOTE).toBe(" Te respondemos en horario hábil (lunes a viernes de 8:00 a. m. a 6:00 p. m.; sábados de 8:00 a. m. a 12:00 m., solo remoto).");
    expect(endSentence("vence el lunes")).toBe("vence el lunes.");
    expect(endSentence("a las 8:00 a. m.")).toBe("a las 8:00 a. m.");
    expect(render("Vence {{due}}.", { due: "a las 8:00 p. m." })).toBe("Vence a las 8:00 p. m.");
    expect(render("Código {{code}}.", { code: "a.m" })).toBe("Código a.m.");
    expect(render("de nuestro cliente {{company}}.\n", { company: "Demo, S.A." })).toBe("de nuestro cliente Demo, S.A.\n");
    expect(render("{{a}}.{{b}}.", { a: "uno" })).toBe("uno..");
    expect(summaryLine("  ")).toBe("");
    expect(summaryLine(" Listo. ")).toBe("\nResumen: Listo.");
    expect(ticketLink("http://localhost:3101/", T)).toBe(`http://localhost:3101/tickets/${T}`);
    expect(firstText(undefined, " ", null, "Ana ", "Otra")).toBe("Ana");
    expect(firstText(undefined, "")).toBeUndefined();
  });
});
