import { describe, expect, it } from "vitest";

import {
  ACK_OUTSIDE_HOURS_NOTE,
  ACK_WITHIN_HOURS_NOTE,
  MEASURES_FALLBACK,
  NO_CARRIER_EMAIL_PREFIX,
  PERSONAL_DATA_LABEL,
  PRIORITY_LABEL,
  SECURITY_INTERNAL_STAGE_LABEL,
  SLA_KIND_LABEL,
  SUMMARY_FALLBACK,
  TEMPLATES,
  accountItem,
  accountLine,
  ackHoursNote,
  claimLine,
  deadlineText,
  endSentence,
  firstText,
  fmtDate,
  fmtDay,
  fmtDuration,
  fmtRange,
  fmtTime,
  fmtWhen,
  openedHoursNote,
  render,
  securityPlazo,
  summaryLine,
  thresholdText,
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
  reclamo_operador: { prefix: NO_CARRIER_EMAIL_PREFIX, carrier: "el operador", company, circuit: "CIR-1", site, address: "sin dato", accountItem: "", since: fmtWhen(AT), target: "http://127.0.0.1:9/" },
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
      // A1 customer-facing codes
      cotizacion_visita_extra: "vijor_cotizacion_visita_extra",
      visita_extra_no_aceptada: "vijor_visita_extra_no_aceptada",
      contrato_firmado: "vijor_contrato_firmado",
      contrato_por_vencer: "vijor_contrato_por_vencer",
      incidente_seguridad_aviso: "vijor_incidente_seguridad",
      incidente_seguridad_recordatorio: "vijor_incidente_seguridad_recordatorio",
      enlace_recuperado_credito: "vijor_enlace_recuperado_credito",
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

// ── Amendment A1 (CONTRACT A1 §5.6) ──────────────────────────────────────────

const DEADLINE = "2026-11-16T22:00:00.000Z"; // Mon 16-Nov-2026 5:00 p. m. Panamá
const SHA = "b".repeat(64);
const QUOTE_LINK = "http://localhost:3100/cotizacion/q1?token=t";

/** Variables per A1 code, built with the same helpers the handlers use. */
const A1_SAMPLES: Record<string, Record<string, string | number>> = {
  cotizacion_visita_extra: { name: "Ana Pérez", ticket: number, when: fmtWhen(AT), included: 1, price: "40.00", total: "42.80", number: "COT-2026-0007", deadline: deadlineText("2026-11-12T13:30:00.000Z"), link: QUOTE_LINK },
  visita_extra_no_aceptada: { name: "Ana Pérez", ticket: number, when: fmtWhen(AT) },
  contrato_firmado: { name: "Ana Pérez", number: "CON-2026-0099", when: fmtWhen(AT), link: "http://localhost:3100/firma/c1?token=t", sha256: SHA },
  contrato_por_vencer: { name: "Ana Pérez", number: "CON-2026-0099", endDate: fmtDate(DEADLINE), termMonths: 12 },
  incidente_seguridad_aviso: {
    name: "Ana Pérez",
    company,
    number,
    knownAt: fmtWhen(AT),
    plazo: securityPlazo(DEADLINE, AT),
    summary: SUMMARY_FALLBACK,
    measures: MEASURES_FALLBACK,
    personalData: PERSONAL_DATA_LABEL.por_determinar,
  },
  incidente_seguridad_recordatorio: { name: "Ana Pérez", number, deadline: fmtWhen(DEADLINE), hoursLeft: 48 },
  incidente_seguridad_interno: { number, company, stage: SECURITY_INTERNAL_STAGE_LABEL.confirmado, deadline: fmtWhen(DEADLINE), link },
  incidente_seguridad_posible: { number, company, matched: "nos hackearon", link },
  incidente_seguridad_aviso_fallido: { number, company, channelLabel: "correo", to: "ana@cliente.test", error: "550 mailbox unavailable", link },
  reclamo_operador_credito: {
    prefix: "",
    carrier: "Operador Demo",
    company,
    circuit: "CIR-1",
    site,
    address,
    accountLine: accountLine("CTA-123"),
    since: fmtWhen(AT),
    until: fmtWhen("2026-11-12T22:30:00.000Z"),
    duration: fmtDuration(420),
    claimLine: claimLine("R-123"),
    threshold: thresholdText(360),
  },
  enlace_recuperado_credito: { name: "Ana Pérez", site, at: fmtWhen("2026-11-12T22:30:00.000Z"), downtime: fmtDuration(420), threshold: thresholdText(360) },
};

const tplOf = (code: string, channel: "whatsapp" | "email") => {
  const t = TEMPLATES.find((x) => x.code === code && x.channel === channel);
  if (!t) throw new Error(`missing ${code}/${channel}`);
  return t;
};

describe("A1 templates (CONTRACT A1 §5.6)", () => {
  it("defines every A1 code on its channels; codes are unique per channel", () => {
    const channels = (code: string) => TEMPLATES.filter((t) => t.code === code).map((t) => t.channel).sort();
    for (const code of ["cotizacion_visita_extra", "visita_extra_no_aceptada", "contrato_firmado", "contrato_por_vencer", "incidente_seguridad_aviso", "incidente_seguridad_recordatorio", "incidente_seguridad_interno", "incidente_seguridad_posible", "incidente_seguridad_aviso_fallido"]) {
      expect(channels(code), code).toEqual(["email", "whatsapp"]);
    }
    expect(channels("reclamo_operador_credito")).toEqual(["email"]);
    expect(channels("enlace_recuperado_credito")).toEqual(["whatsapp"]);
    expect(new Set(TEMPLATES.map((t) => `${t.code}/${t.channel}`)).size).toBe(TEMPLATES.length);
    expect(TEMPLATES).toHaveLength(52);
  });

  it("every A1 code renders with all its variables without {{, undefined or usted", () => {
    for (const [code, vars] of Object.entries(A1_SAMPLES)) {
      const defs = TEMPLATES.filter((x) => x.code === code);
      expect(defs.length, code).toBeGreaterThan(0);
      for (const t of defs) {
        const used = variablesOf(`${t.subject ?? ""} ${t.body}`);
        expect(used.filter((v) => !(v in vars)), `${code}/${t.channel}`).toEqual([]);
        for (const text of [render(t.body, vars), render(t.subject ?? "", vars)]) {
          expect(text, `${code}/${t.channel}`).not.toContain("{{");
          expect(text, `${code}/${t.channel}`).not.toContain("undefined");
          expect(text, `${code}/${t.channel}`).not.toMatch(/usted/i);
          expect(plain(text), `${code}/${t.channel}`).not.toMatch(/m\.\./);
        }
      }
    }
  });

  it("renders the exact customer texts of the extra visit, the signed copy and the renewal notice", () => {
    expect(plain(render(tplOf("cotizacion_visita_extra", "whatsapp").body, A1_SAMPLES["cotizacion_visita_extra"] ?? {}))).toBe(
      `Hola, Ana Pérez: la visita en sitio de tu ticket TK-2026-0042, agendada el jueves, 12 de noviembre a las 10:30 a. m., es adicional a las 1 visita(s) incluida(s) en tu plan este mes. Cuesta $40.00 más ITBMS (total $42.80) y solo la hacemos si la aceptas antes del jueves, 12 de noviembre a las 8:30 a. m. Para aceptarla o decirnos que no la necesitas, entra aquí: ${QUOTE_LINK}`,
    );
    expect(render(tplOf("cotizacion_visita_extra", "email").subject ?? "", A1_SAMPLES["cotizacion_visita_extra"] ?? {})).toBe("Visita adicional para tu ticket TK-2026-0042: cotización COT-2026-0007");
    expect(plain(render(tplOf("contrato_firmado", "whatsapp").body, A1_SAMPLES["contrato_firmado"] ?? {}))).toBe(
      `Listo, Ana Pérez: tu contrato CON-2026-0099 con Vijor Networks quedó firmado el jueves, 12 de noviembre a las 10:30 a. m. Descarga tu copia firmada aquí: http://localhost:3100/firma/c1?token=t\nHuella SHA-256 del documento: ${SHA}`,
    );
    expect(render(tplOf("contrato_firmado", "email").body, A1_SAMPLES["contrato_firmado"] ?? {})).toContain(`su huella SHA-256 es:\n${SHA}`);
    expect(plain(render(tplOf("contrato_por_vencer", "whatsapp").body, A1_SAMPLES["contrato_por_vencer"] ?? {}))).toBe(
      "Hola, Ana Pérez: tu contrato CON-2026-0099 con Vijor Networks vence el 16 de noviembre de 2026 y se renueva automáticamente por 12 meses más, con las mismas condiciones y precios. Si no quieres renovarlo, respóndenos por aquí antes de esa fecha: no tiene ningún cargo.",
    );
    expect(render(tplOf("contrato_por_vencer", "email").subject ?? "", A1_SAMPLES["contrato_por_vencer"] ?? {})).toBe("Tu contrato CON-2026-0099 se renueva el 16 de noviembre de 2026");
    expect(plain(render(tplOf("visita_extra_no_aceptada", "whatsapp").body, A1_SAMPLES["visita_extra_no_aceptada"] ?? {}))).toContain(
      "no haremos la visita adicional de tu ticket TK-2026-0042 que estaba agendada el jueves, 12 de noviembre a las 10:30 a. m. No tiene ningún costo",
    );
  });

  it("renders the security notices with the 72-hour plazo", () => {
    const wa = plain(render(tplOf("incidente_seguridad_aviso", "whatsapp").body, A1_SAMPLES["incidente_seguridad_aviso"] ?? {}));
    expect(wa).toContain("a las personas afectadas a más tardar el lunes, 16 de noviembre a las 5:00 p. m. Te enviamos el detalle por correo");
    const mail = plain(render(tplOf("incidente_seguridad_aviso", "email").body, A1_SAMPLES["incidente_seguridad_aviso"] ?? {}));
    expect(mail).toContain("- Qué pasó, hasta donde sabemos: Lo estamos investigando.\n- Qué estamos haciendo: Estamos conteniendo el incidente y te avisaremos de cada avance.\n- ¿Hay datos personales afectados?: Aún no lo sabemos; te avisaremos");
    expect(mail).toContain("dentro de las 72 horas siguientes a conocerlo: a más tardar el lunes, 16 de noviembre a las 5:00 p. m.\n");
    expect(plain(render(tplOf("incidente_seguridad_recordatorio", "whatsapp").body, A1_SAMPLES["incidente_seguridad_recordatorio"] ?? {}))).toContain(
      "vence el lunes, 16 de noviembre a las 5:00 p. m. (quedan unas 48 horas).",
    );
    expect(plain(render(tplOf("incidente_seguridad_interno", "whatsapp").body, A1_SAMPLES["incidente_seguridad_interno"] ?? {}))).toBe(
      `Incidente de seguridad del ticket TK-2026-0042 de Cliente Demo, S.A.: confirmado; ya avisamos al cliente. Plazo del cliente para informar a la ANTAI: el lunes, 16 de noviembre a las 5:00 p. m. Seguimiento: ${link}`,
    );
    expect(render(tplOf("incidente_seguridad_posible", "whatsapp").body, A1_SAMPLES["incidente_seguridad_posible"] ?? {})).toContain("el mensaje menciona «nos hackearon»");
    expect(render(tplOf("incidente_seguridad_aviso_fallido", "email").subject ?? "", A1_SAMPLES["incidente_seguridad_aviso_fallido"] ?? {})).toBe("Aviso de incidente no entregado · ticket TK-2026-0042");
  });

  it("renders the carrier credit request (art. 244, never 10130) and the customer line", () => {
    const vars = A1_SAMPLES["reclamo_operador_credito"] ?? {};
    const t = tplOf("reclamo_operador_credito", "email");
    expect(render(t.subject ?? "", vars)).toBe("Solicitud de crédito por interrupción de 7 h · circuito CIR-1 · Cliente Demo, S.A.");
    const body = plain(render(t.body, vars));
    expect(body).toContain("(circuito CIR-1, sede Sede principal, Calle 50, San Francisco; cuenta del cliente: CTA-123) estuvo interrumpido desde el jueves, 12 de noviembre a las 10:30 a. m. hasta el jueves, 12 de noviembre a las 5:30 p. m. (hora de Panamá): 7 h sin servicio");
    expect(body).toContain("según el monitoreo de Vijor Networks. Número de reclamo: R-123.\n\nLa interrupción superó las 6 horas.");
    expect(body).toContain("artículo 244");
    expect(`${t.subject ?? ""} ${t.body}`).not.toContain("10130");
    const noRefs = plain(render(t.body, { ...vars, accountLine: accountLine(undefined), claimLine: claimLine(undefined) }));
    expect(noRefs).toContain("San Francisco) estuvo interrumpido");
    expect(noRefs).toContain("según el monitoreo de Vijor Networks.\n\nLa interrupción");
    expect(plain(render(tplOf("enlace_recuperado_credito", "whatsapp").body, A1_SAMPLES["enlace_recuperado_credito"] ?? {}))).toContain("Estuvo caído 7 h. Como el corte superó las 6 horas, pedimos a tu proveedor de internet");
  });

  it("version-2 texts: welcome without internet resale or automatic billing, signing code by WhatsApp only, carrier claim with the account bullet", () => {
    for (const code of ["bienvenida_cliente", "contrato_para_firma", "reclamo_operador"]) {
      for (const t of TEMPLATES.filter((x) => x.code === code)) expect(t.version, `${code}/${t.channel}`).toBe(2);
    }
    expect(TEMPLATES.filter((t) => (t.version ?? 1) > 1).map((t) => t.code).sort()).toEqual(["bienvenida_cliente", "bienvenida_cliente", "contrato_para_firma", "contrato_para_firma", "reclamo_operador"]);
    for (const t of TEMPLATES.filter((x) => x.code === "bienvenida_cliente")) {
      expect(t.body).not.toContain("proveedor de internet");
      expect(t.body).not.toContain("cobro automático");
      expect(t.body).toContain("Te enviamos por separado el enlace para descargar tu contrato firmado.");
    }
    for (const t of TEMPLATES.filter((x) => x.code === "contrato_para_firma")) {
      expect(t.body).not.toContain("correo");
      expect(t.body).toContain("La firma es con un código que te enviamos por WhatsApp.");
    }
    const claim = tplOf("reclamo_operador", "email");
    const vars = { ...(PHASE3_SAMPLES["reclamo_operador"] ?? {}), accountItem: accountItem("CTA-9") };
    expect(render(claim.body, vars)).toContain("- Sede: Sede principal, sin dato\n- Cuenta del cliente con el operador: CTA-9\n- Sin servicio desde");
    expect(render(claim.body, { ...vars, accountItem: accountItem(undefined) })).toContain("- Sede: Sede principal, sin dato\n- Sin servicio desde");
  });
});

describe("A1 helpers", () => {
  it("securityPlazo: future and past deadlines", () => {
    expect(plain(securityPlazo(DEADLINE, AT))).toBe("a más tardar el lunes, 16 de noviembre a las 5:00 p. m.");
    expect(plain(securityPlazo(AT, DEADLINE))).toBe("lo antes posible: el plazo de 72 horas venció el jueves, 12 de noviembre a las 10:30 a. m.");
    expect(plain(securityPlazo(AT, AT))).toMatch(/^lo antes posible/);
  });

  it("deadlineText is fmtWhen without the article", () => {
    expect(plain(deadlineText("2026-11-13T11:00:00.000Z"))).toBe("viernes, 13 de noviembre a las 6:00 a. m.");
    expect(plain(deadlineText("2026-11-12T18:15:00.000Z"))).toBe("jueves, 12 de noviembre a la 1:15 p. m.");
  });

  it("thresholdText, claimLine, accountLine, accountItem", () => {
    expect(thresholdText(360)).toBe("6 horas");
    expect(thresholdText(390)).toBe("6 h 30 min");
    expect(thresholdText(60)).toBe("1 hora");
    expect(thresholdText(45)).toBe("45 min");
    expect(claimLine(undefined)).toBe("");
    expect(claimLine("  ")).toBe("");
    expect(claimLine("R-123")).toBe(" Número de reclamo: R-123.");
    expect(claimLine("R-123.")).toBe(" Número de reclamo: R-123.");
    expect(accountLine(undefined)).toBe("");
    expect(accountLine(" 123-456 ")).toBe("; cuenta del cliente: 123-456");
    expect(accountItem(undefined)).toBe("");
    expect(accountItem("123-456")).toBe("\n- Cuenta del cliente con el operador: 123-456");
  });

  it("labels and fallbacks", () => {
    expect(SECURITY_INTERNAL_STAGE_LABEL).toEqual({
      confirmado: "confirmado; ya avisamos al cliente",
      alerta_66h: "faltan 6 horas para el plazo",
      vencido: "venció el plazo de 72 horas sin que el cliente confirmara su aviso a la ANTAI",
    });
    expect(PERSONAL_DATA_LABEL).toEqual({ si: "Sí", no: "No, según lo que sabemos hasta ahora", por_determinar: "Aún no lo sabemos; te avisaremos" });
    expect(SUMMARY_FALLBACK).toBe("Lo estamos investigando.");
    expect(MEASURES_FALLBACK).toBe("Estamos conteniendo el incidente y te avisaremos de cada avance.");
  });
});
