import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  ACK_OUTSIDE_HOURS_NOTE,
  ACK_WITHIN_HOURS_NOTE,
  BILLING_CUSTOMER_CODES,
  BILLING_INTERNAL_CODES,
  CREDIT_NOTE_REASON_TEXT,
  DOC_LABEL,
  MEASURES_FALLBACK,
  PAYMENT_CHANNEL_LABEL,
  ACCOUNTING_KIND_LABEL,
  ACCOUNTING_ROLE_LABEL,
  MARKETING_TEMPLATE_CODE,
  PENDING_REASON_TEXT,
  PERSONAL_DATA_LABEL,
  PHASE6_CODES,
  PRIORITY_LABEL,
  REPORT_CUSTOMER_CODES,
  REPORT_INTERNAL_CODES,
  REPORT_TEST_NOTE,
  REPORTE_MENSUAL_WA_V2,
  RETIRED_TEMPLATES,
  SECURITY_INTERNAL_STAGE_LABEL,
  SETUP_REASON_TEXT,
  SLA_KIND_LABEL,
  SLA_NONE_TEXT,
  SUMMARY_FALLBACK,
  TEMPLATES as ALL_TEMPLATES,
  A2_CLAIM_TEMPLATES,
  claimStageText,
  TEST_DOCUMENT_NOTE,
  accountBillingLink,
  accountingLink,
  accountReportsLink,
  ackHoursNote,
  capitalize,
  chargeText,
  dayLabel,
  deadlineText,
  endSentence,
  firstText,
  fmtAmount,
  fmtDate,
  fmtDay,
  fmtDuration,
  fmtPercent,
  fmtRange,
  fmtTime,
  fmtWhen,
  invoiceLink,
  isZeroAmount,
  methodText,
  nextText,
  openedHoursNote,
  periodLabel,
  pendingReasonText,
  periodText,
  portalReportsLink,
  refundText,
  render,
  reportTestNote,
  retryText,
  securityPlazo,
  slaText,
  summaryLine,
  technicalLine,
  testNote,
  ticketLink,
  waId,
} from "./templates.js";

/** The historic checks below pin the catalogue up to Phase 8; the A2 claim rows are pinned in their own describe. */
const A2_CODES: ReadonlySet<string> = new Set(A2_CLAIM_TEMPLATES.map((t) => t.code));
/** Phase O3 rows (autodiagnostico_enlace) are pinned in their own describe too. */
const O3_CODES: ReadonlySet<string> = new Set(["autodiagnostico_enlace", "visita_formulario", "visita_en_camino", "whatsapp_retenidos", "recordatorio_cotizacion", "recordatorio_contrato", "respuesta_ventas", "acta_instalacion", "visita_documento", "visita_cancelada", "encuesta_satisfaccion", "encuesta_gracias", "csat_bajo", "constancia_terminacion", "aviso_operacion"]);
const TEMPLATES = ALL_TEMPLATES.filter((t) => !A2_CODES.has(t.code) && !O3_CODES.has(t.code));

/** ICU may use no-break spaces in time formats; compare single-line texts with plain spaces. */
const plain = (s: string): string => s.replace(/[^\S\n]/g, " ");

const T = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b2e";
const AT = "2026-11-12T15:30:00.000Z"; // Thu 12-Nov-2026 10:30 Panamá
const number = "TK-2026-0042";
const company = "Cliente Demo, S.A.";
const address = "Calle 50, San Francisco";
const link = ticketLink("http://localhost:3101", T);

/** Sample variables per Phase-3 template code, built with the same helpers the handlers use (CONTRACT §8.1). */
const PHASE3_SAMPLES: Record<string, Record<string, string | number>> = {
  ticket_abierto: { name: "Ana Pérez", number, hoursNote: openedHoursNote("2026-11-12T23:30:00.000Z", "2026-11-13T13:00:00.000Z") },
  ticket_mensaje_agregado: { number, hoursNote: ackHoursNote(false) },
  ticket_respuesta: { body: "Hola, Ana: ya estamos revisando tu enlace de forma remota.", agent: "Soporte", number, name: "Ana Pérez", excerpt: "Hola, Ana: ya estamos revisando tu enlace de forma remota." },
  ticket_resuelto: { name: "Ana Pérez", number, summaryLine: summaryLine("Cambiamos el cable del router y el enlace quedó estable.") },
  ticket_escalado: { number, company, priority: PRIORITY_LABEL.critica, elapsed: 60, level: 60, due: fmtWhen(AT), subject: "No tenemos internet", assignee: "sin asignar", link },
  sla_incumplido: { number, company, kindLabel: SLA_KIND_LABEL.respuesta, due: fmtWhen(AT), link },
  visita_sin_checkin: { technician: "Técnico Vijor", company: "sin cliente", address, when: fmtWhen(AT), grace: 15, number: "—" },
  visita_soporte_confirmada: { name: "Ana Pérez", number, day: fmtDay(AT), range: fmtRange(AT, 120), address, technician: "Técnico Vijor" },
  visita_preventiva_agendada: { name: "Ana Pérez", day: fmtDay(AT), range: fmtRange(AT, 120), address, technician: "Técnico Vijor" },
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
    // Phase 8: the link-monitor codes are retired (RETIRED_TEMPLATES), not defined any more
    for (const code of ["enlace_caido", "reclamo_operador", "enlace_recuperado", "monitoreo_sin_control", "monitoreo_control_restablecido"]) expect(channels(code), code).toEqual([]);
    const wa = Object.fromEntries(TEMPLATES.filter((t) => t.waTemplateName).map((t) => [t.code, t.waTemplateName]));
    expect(wa).toEqual({
      // Phase 2 (2026-11-10: every business-initiated WhatsApp has its Meta name; firma_otp is the AUTHENTICATION template)
      lead_recibido: "vijor_lead_recibido",
      visita_confirmada: "vijor_visita_confirmada",
      visita_recordatorio: "vijor_visita_recordatorio",
      cotizacion_enviada: "vijor_cotizacion_enviada",
      // A4 (Phase 9)
      propuesta_servicios: "vijor_propuesta_servicios",
      contrato_para_firma: "vijor_contrato_para_firma",
      firma_otp: "vijor_firma_otp",
      bienvenida_cliente: "vijor_bienvenida_cliente_2",
      bienvenida_portal: "vijor_portal_cliente",
      ticket_abierto: "vijor_ticket_abierto",
      ticket_mensaje_agregado: "vijor_ticket_mensaje_agregado",
      ticket_respuesta: "vijor_ticket_respuesta",
      ticket_resuelto: "vijor_ticket_resuelto",
      visita_soporte_confirmada: "vijor_visita_soporte",
      visita_preventiva_agendada: "vijor_visita_preventiva",
      // A1 customer-facing codes
      cotizacion_visita_extra: "vijor_cotizacion_visita_extra",
      visita_extra_no_aceptada: "vijor_visita_extra_no_aceptada",
      contrato_firmado: "vijor_contrato_firmado",
      contrato_por_vencer: "vijor_contrato_por_vencer",
      incidente_seguridad_aviso: "vijor_incidente_seguridad",
      incidente_seguridad_recordatorio: "vijor_incidente_seguridad_recordatorio",
      // Phase 4 proactive billing codes (§9.3)
      medio_pago_solicitud: "vijor_medio_pago",
      factura_emitida: "vijor_factura_emitida",
      pago_recibido: "vijor_pago_recibido",
      cobro_fallido: "vijor_cobro_fallido",
      factura_vencida: "vijor_factura_vencida",
      aviso_suspension: "vijor_aviso_suspension",
      cuenta_suspendida: "vijor_cuenta_suspendida",
      cuenta_reactivada: "vijor_cuenta_reactivada",
      nota_credito_emitida: "vijor_nota_credito",
      // Phase 5 monthly report (§11.1)
      reporte_mensual: "vijor_reporte_mensual",
    });
    // every email template has a subject; codes + channels are unique (the seed's unique index)
    expect(TEMPLATES.filter((t) => t.channel === "email" && !t.subject)).toEqual([]);
    expect(new Set(TEMPLATES.map((t) => `${t.code}/${t.channel}`)).size).toBe(TEMPLATES.length);
  });

  it("the handlers' variables cover every placeholder of each Phase-3 template (the Meta body included)", () => {
    for (const [code, vars] of Object.entries(PHASE3_SAMPLES)) {
      for (const t of TEMPLATES.filter((x) => x.code === code)) {
        const used = variablesOf(`${t.subject ?? ""} ${t.body} ${t.waTemplateBody ?? ""}`);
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
    for (const t of TEMPLATES) {
      const vars = PHASE3_SAMPLES[t.code];
      if (vars) expect(plain(render(t.body, vars)), `${t.code}/${t.channel}`).not.toMatch(/m\.\./);
    }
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
    // Phase 8: the carrier credit request and its customer notice are retired (RETIRED_TEMPLATES)
    expect(channels("reclamo_operador_credito")).toEqual([]);
    expect(channels("enlace_recuperado_credito")).toEqual([]);
    expect(new Set(TEMPLATES.map((t) => `${t.code}/${t.channel}`)).size).toBe(TEMPLATES.length);
    // 52 up to A1 + 31 Phase-4 rows (9 customer codes × 2 channels + ticket_abierto_suspendida + 6 internal × 2)
    // + 4 Phase-5 rows (reporte_mensual, reporte_mensual_fallido × 2 channels)
    // + 8 Phase-6 rows (mercadeo_mensaje ×2, baja_confirmada, contabilidad_asiento_pendiente ×2,
    //   contabilidad_periodo_cerrado, contabilidad_periodo_reabierto ×2) = 95; − 9 rows retired in Phase 8
    // + 2 A4 rows (propuesta_servicios × 2 channels)
    expect(TEMPLATES).toHaveLength(88);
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

  it("version-2 texts: welcome without internet resale or automatic billing, signing code by WhatsApp only", () => {
    for (const code of ["bienvenida_cliente", "contrato_para_firma"]) {
      // the WhatsApp rows reached version 3 on 2026-11-10 (Meta template name seeded); the e-mail rows stay at 2
      // 2026-12-17: bienvenida_cliente +1 on both channels (public number +507 6569-0050)
      // 2026-12-17 (later): bienvenida_cliente/whatsapp +1 more, Meta template vijor_bienvenida_cliente_2 with the new number
      const bump = code === "bienvenida_cliente" ? 1 : 0;
      for (const t of TEMPLATES.filter((x) => x.code === code)) expect(t.version, `${code}/${t.channel}`).toBe((t.channel === "whatsapp" ? 3 : 2) + bump + (code === "bienvenida_cliente" && t.channel === "whatsapp" ? 1 : 0));
    }
    // 2026-11-10: every Phase-2 WhatsApp got its Meta name (version bump so the seed writes wa_template_name); ticket_respuesta carries its Meta body
    const versioned = Object.fromEntries(TEMPLATES.filter((t) => (t.version ?? 1) > 1).map((t) => [`${t.code}/${t.channel}`, t.version]));
    expect(versioned).toEqual({
      "lead_recibido/whatsapp": 2,
      "visita_confirmada/whatsapp": 2,
      "visita_recordatorio/whatsapp": 2,
      "cotizacion_enviada/whatsapp": 2,
      "contrato_para_firma/whatsapp": 3,
      "contrato_para_firma/email": 2,
      "firma_otp/whatsapp": 2,
      "bienvenida_cliente/whatsapp": 5,
      "bienvenida_cliente/email": 3,
      // 2026-12-17: public number +507 6569-0050
      "cotizacion_enviada/email": 2,
      "contrato_firmado/email": 2,
      "contrato_por_vencer/email": 2,
      "cuenta_suspendida/email": 2,
      "cuenta_reactivada/email": 2,
      "visita_extra_no_aceptada/email": 2,
      "bienvenida_portal/whatsapp": 3,
      "ticket_respuesta/whatsapp": 2,
      // Phase 8: the commercial monthly report e-mail (the WhatsApp row stays v1 until Meta approves v2)
      "reporte_mensual/email": 2,
    });
    for (const t of TEMPLATES.filter((x) => x.code === "bienvenida_cliente")) {
      expect(t.body).not.toContain("proveedor de internet");
      expect(t.body).not.toContain("cobro automático");
      expect(t.body).toContain("Te enviamos por separado el enlace para descargar tu contrato firmado.");
    }
    for (const t of TEMPLATES.filter((x) => x.code === "contrato_para_firma")) {
      expect(t.body).not.toContain("correo");
      expect(t.body).toContain("La firma es con un código que te enviamos por WhatsApp.");
    }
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

// ── Phase 4 (CONTRACT §9) ─────────────────────────────────────────────────────

const ERP = "http://localhost:3101";
const INV = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b2f";
const ACC = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b30";
const PAY_LINK = "https://vijor.test/factura/018f3b1e?t=tok";
const VISA = "tarjeta Visa terminada en 4242";

/** Variables per Phase-4 code, built with the same helpers BillingNotifier uses. */
const P4_SAMPLES: Record<string, Record<string, string | number>> = {
  medio_pago_solicitud: { company, reasonText: SETUP_REASON_TEXT.alta, link: PAY_LINK, expires: fmtDate("2027-01-06T17:00:00.000Z") },
  factura_emitida: { company, number: "FAC-2026-000123", periodText: periodText("mensual", "2026-11"), total: fmtAmount("1234.56"), link: PAY_LINK, chargeText: chargeText("automatico", VISA, dayLabel("2026-11-06")), testNote: testNote(true) },
  pago_recibido: { company, amount: fmtAmount("401.25"), number: "FAC-2026-000123", methodText: methodText(VISA), link: PAY_LINK },
  cobro_fallido: { company, number: "FAC-2026-000123", amount: fmtAmount("401.25"), methodLabel: VISA, nextText: nextText(false, "2026-11-13T14:00:00.000Z"), link: PAY_LINK },
  factura_vencida: { company, number: "FAC-2026-000123", dueDate: dayLabel("2027-01-06"), balance: fmtAmount("401.25"), link: PAY_LINK },
  aviso_suspension: { company, number: "FAC-2026-000123", days: 15, balance: fmtAmount("401.25"), suspensionDate: fmtDate("2027-01-24T14:00:00.000Z"), link: PAY_LINK },
  cuenta_suspendida: { company, balance: fmtAmount("401.25"), link: PAY_LINK },
  cuenta_reactivada: { company },
  nota_credito_emitida: {
    company,
    number: "NC-2026-000007",
    total: fmtAmount("387.34"),
    invoiceNumber: "FAC-2026-000123",
    reasonText: CREDIT_NOTE_REASON_TEXT.garantia,
    refundText: refundText({ amount: "387.34", status: "aprobado", methodLabel: VISA }),
    link: PAY_LINK,
  },
  ticket_abierto_suspendida: { name: "Ana Pérez", number },
  documento_fiscal_rechazado: { docLabel: DOC_LABEL.factura, docLabelCap: capitalize(DOC_LABEL.factura), number: "FAC-2026-000123", company, code: "RECHAZO", message: "RUC del receptor inválido", retryText: retryText(false), link: invoiceLink(ERP, INV) },
  cuenta_suspendida_interna: { company, balance: fmtAmount("802.50"), invoices: "FAC-2026-000123, FAC-2026-000140", link: accountBillingLink(ERP, ACC) },
  aviso_suspension_fallido: { number: "FAC-2026-000123", company, channelLabel: "correo", to: "pagos@cliente.test", error: "550 mailbox unavailable", link: invoiceLink(ERP, INV) },
  reembolso_manual: { amount: fmtAmount("387.34"), company, number: "NC-2026-000007", link: invoiceLink(ERP, INV) },
  cobro_sin_servicio: { number: "FAC-2026-000140", company, balance: fmtAmount("120.00"), link: invoiceLink(ERP, INV) },
  reembolso_fallido: { amount: fmtAmount("387.34"), company, number: "NC-2026-000007", error: "tarjeta vencida", link: accountBillingLink(ERP, ACC) },
};

describe("Phase-4 billing templates (CONTRACT §9)", () => {
  const channels = (code: string) => TEMPLATES.filter((t) => t.code === code).map((t) => t.channel).sort();
  const p4 = TEMPLATES.filter((t) => (BILLING_CUSTOMER_CODES as readonly string[]).includes(t.code) || (BILLING_INTERNAL_CODES as readonly string[]).includes(t.code));

  it("16 codes (10 customer, 6 internal) on their channels, all version 1, codes unique per channel", () => {
    expect(BILLING_CUSTOMER_CODES).toHaveLength(10);
    expect(BILLING_INTERNAL_CODES).toHaveLength(6);
    expect(new Set([...BILLING_CUSTOMER_CODES, ...BILLING_INTERNAL_CODES]).size).toBe(16);
    for (const code of [...BILLING_CUSTOMER_CODES, ...BILLING_INTERNAL_CODES]) {
      expect(channels(code), code).toEqual(code === "ticket_abierto_suspendida" ? ["whatsapp"] : ["email", "whatsapp"]);
    }
    expect(p4).toHaveLength(31);
    // 2026-12-17: the suspension / reactivation e-mails name the new public number (version 2)
    const renumbered = ["cuenta_suspendida/email", "cuenta_reactivada/email"];
    for (const t of p4) expect(t.version ?? 1, `${t.code}/${t.channel}`).toBe(renumbered.includes(`${t.code}/${t.channel}`) ? 2 : 1);
    // internal and in-window replies carry no Meta template name
    for (const t of p4.filter((x) => (BILLING_INTERNAL_CODES as readonly string[]).includes(x.code) || x.code === "ticket_abierto_suspendida")) expect(t.waTemplateName).toBeUndefined();
    expect(new Set(TEMPLATES.map((t) => `${t.code}/${t.channel}`)).size).toBe(TEMPLATES.length);
  });

  it("every Phase-4 code renders with all its variables without {{, undefined, usted or a double period", () => {
    expect(Object.keys(P4_SAMPLES).sort()).toEqual([...BILLING_CUSTOMER_CODES, ...BILLING_INTERNAL_CODES].sort());
    for (const t of p4) {
      const vars = P4_SAMPLES[t.code] ?? {};
      const used = variablesOf(`${t.subject ?? ""} ${t.body} ${t.waTemplateBody ?? ""}`);
      expect(used.filter((v) => !(v in vars)), `${t.code}/${t.channel}`).toEqual([]);
      for (const text of [render(t.body, vars), render(t.subject ?? "", vars)]) {
        expect(text, `${t.code}/${t.channel}`).not.toContain("{{");
        expect(text, `${t.code}/${t.channel}`).not.toContain("undefined");
        expect(text, `${t.code}/${t.channel}`).not.toMatch(/usted/i);
        expect(plain(text), `${t.code}/${t.channel}`).not.toMatch(/\.\./);
      }
    }
  });

  it("renders the exact customer texts (§9.1)", () => {
    const r = (code: string, channel: "whatsapp" | "email" = "whatsapp") => plain(render(tplOf(code, channel).body, P4_SAMPLES[code] ?? {}));
    expect(r("factura_emitida")).toBe(
      `Hola, Cliente Demo, S.A.: ya está tu factura FAC-2026-000123 de noviembre de 2026 por $1,234.56 (ITBMS incluido). Puedes verla y descargarla aquí: ${PAY_LINK}\nSe cobrará de forma automática con tu tarjeta Visa terminada en 4242.\n(Documento de prueba sin validez fiscal.)`,
    );
    expect(r("factura_emitida", "email")).toBe(
      `Hola, Cliente Demo, S.A.:\n\nYa está tu factura FAC-2026-000123 de noviembre de 2026 por $1,234.56 (ITBMS incluido).\n\nPuedes verla y descargarla aquí: ${PAY_LINK}\n\nSe cobrará de forma automática con tu tarjeta Visa terminada en 4242.\n(Documento de prueba sin validez fiscal.)\n\nVijor Networks`,
    );
    expect(render(tplOf("factura_emitida", "email").subject ?? "", P4_SAMPLES["factura_emitida"] ?? {})).toBe("Tu factura FAC-2026-000123 de Vijor Networks");
    expect(r("pago_recibido")).toBe(`Recibimos tu pago de $401.25 de la factura FAC-2026-000123 con tu tarjeta Visa terminada en 4242. ¡Gracias, Cliente Demo, S.A.! Tu factura pagada está aquí: ${PAY_LINK}`);
    expect(plain(render(tplOf("pago_recibido", "whatsapp").body, { ...P4_SAMPLES["pago_recibido"], methodText: methodText(undefined) }))).toContain("de la factura FAC-2026-000123. ¡Gracias");
    expect(r("cobro_fallido")).toBe(
      `Hola, Cliente Demo, S.A.: no pudimos cobrar la factura FAC-2026-000123 ($401.25) con tu tarjeta Visa terminada en 4242. Lo intentaremos de nuevo el 13 de noviembre de 2026 a las 9:00 a. m. Si prefieres, págala ahora o cambia tu medio de pago aquí: ${PAY_LINK}`,
    );
    expect(plain(render(tplOf("cobro_fallido", "whatsapp").body, { ...P4_SAMPLES["cobro_fallido"], nextText: nextText(true, undefined) }))).toContain(
      "con tu tarjeta Visa terminada en 4242. Ya no haremos más intentos automáticos con ese medio de pago. Si prefieres",
    );
    expect(r("factura_vencida")).toBe(
      `Hola, Cliente Demo, S.A.: tu factura FAC-2026-000123 venció el 6 de enero de 2027 y tiene un saldo pendiente de $401.25. Puedes pagarla con Yappy o tarjeta aquí: ${PAY_LINK}\nSi ya pagaste, escríbenos por aquí y lo revisamos.`,
    );
    expect(r("aviso_suspension")).toBe(
      `Aviso de suspensión de Vijor Networks\nHola, Cliente Demo, S.A.: tu factura FAC-2026-000123 tiene 15 días de vencida, con un saldo de $401.25. Si no se paga antes del 24 de enero de 2027, ese día suspenderemos el servicio, como indica la cláusula «Suspensión» de tu contrato: no atenderemos solicitudes ni haremos visitas hasta que se regularice el pago. Puedes pagar aquí: ${PAY_LINK}\nEn cuanto se registre el pago, el servicio se reactiva de inmediato.`,
    );
    expect(render(tplOf("aviso_suspension", "email").subject ?? "", P4_SAMPLES["aviso_suspension"] ?? {})).toBe("Aviso de suspensión del servicio: factura FAC-2026-000123");
    expect(r("cuenta_suspendida")).toBe(
      `Hola, Cliente Demo, S.A.: suspendimos tu servicio de Vijor Networks por un saldo vencido de $401.25. Lo reactivamos de inmediato en cuanto se registre el pago: ${PAY_LINK}\nSi tienes una emergencia de seguridad, escríbenos igual por aquí.`,
    );
    expect(r("cuenta_reactivada")).toBe("¡Listo, Cliente Demo, S.A.! Registramos tu pago y tu servicio de Vijor Networks está activo otra vez. Escríbenos por aquí para cualquier solicitud.");
    expect(r("nota_credito_emitida")).toBe(
      `Hola, Cliente Demo, S.A.: emitimos la nota de crédito NC-2026-000007 por $387.34 a tu factura FAC-2026-000123 (garantía del primer mes). Devolvimos $387.34 a tu tarjeta Visa terminada en 4242; puede tardar unos días en reflejarse. Puedes verla aquí: ${PAY_LINK}`,
    );
    expect(r("medio_pago_solicitud")).toBe(
      `Hola, Cliente Demo, S.A.: para que tus facturas se cobren solas cada mes, necesitamos tu medio de pago. Regístralo aquí, en un enlace seguro: ${PAY_LINK}\nPuedes usar tarjeta o débito a tu cuenta bancaria (ACH). El enlace vence el 6 de enero de 2027. Nunca te pediremos los datos de tu tarjeta por WhatsApp ni por correo.`,
    );
    expect(r("ticket_abierto_suspendida")).toBe(
      "Hola, Ana Pérez: recibimos tu mensaje y quedó en el ticket TK-2026-0042. Tu servicio está suspendido por un saldo pendiente, así que por ahora no podemos atenderlo; lo retomamos en cuanto se registre el pago (usa el enlace de tu factura pendiente). Si es una emergencia de seguridad, dínoslo por aquí.",
    );
  });

  it("renders the exact internal texts (§9.3) with ERP links", () => {
    const r = (code: string, channel: "whatsapp" | "email" = "whatsapp") => plain(render(tplOf(code, channel).body, P4_SAMPLES[code] ?? {}));
    expect(r("documento_fiscal_rechazado")).toBe(
      `El proveedor de facturación electrónica rechazó la factura FAC-2026-000123 de Cliente Demo, S.A.: RECHAZO — RUC del receptor inválido. Corrige los datos y reenvíala desde el ERP. ${ERP}/facturacion/${INV}`,
    );
    expect(render(tplOf("documento_fiscal_rechazado", "email").subject ?? "", { ...P4_SAMPLES["documento_fiscal_rechazado"], docLabelCap: capitalize(DOC_LABEL.nota_credito), number: "NC-2026-000007" })).toBe(
      "Nota de crédito NC-2026-000007 rechazada por el proveedor de facturación electrónica",
    );
    expect(r("cuenta_suspendida_interna")).toBe(`Se suspendió el servicio de Cliente Demo, S.A. por un saldo vencido de $802.50 (facturas FAC-2026-000123, FAC-2026-000140). ${ERP}/clientes/${ACC}?tab=facturacion`);
    expect(r("aviso_suspension_fallido")).toBe(
      `No pudimos entregar el aviso de suspensión de la factura FAC-2026-000123 a Cliente Demo, S.A. por correo (pagos@cliente.test): 550 mailbox unavailable. La suspensión automática no se hará hasta que un aviso llegue: avísale por otro medio y deja constancia. ${ERP}/facturacion/${INV}`,
    );
    expect(r("reembolso_manual")).toBe(`Hay que devolver $387.34 a Cliente Demo, S.A. por transferencia (nota de crédito NC-2026-000007): el pago original fue manual. ${ERP}/facturacion/${INV}`);
    expect(r("cobro_sin_servicio")).toBe(
      `La factura FAC-2026-000140 de Cliente Demo, S.A. tiene 15 días de vencida (saldo $120.00) y la cuenta ya no tiene servicio activo, así que no hay suspensión posible. Gestiona el cobro directamente. ${ERP}/facturacion/${INV}`,
    );
    expect(r("reembolso_fallido", "email")).toBe(
      `La pasarela rechazó el reembolso de $387.34 a Cliente Demo, S.A. (nota de crédito NC-2026-000007): tarjeta vencida.\n\nHay que devolverlo por transferencia: ${ERP}/clientes/${ACC}?tab=facturacion\n\nFacturación de Vijor Networks`,
    );
  });

  it("no customer template offers Yappy as an automatic method or names an SLA credit (§17 B4, A1)", () => {
    for (const t of TEMPLATES.filter((x) => x.code === "medio_pago_solicitud")) {
      expect(t.body).not.toMatch(/yappy/i);
      expect(t.body).toContain("Puedes usar tarjeta o débito a tu cuenta bancaria (ACH).");
    }
    expect(chargeText("automatico", "tarjeta", "6 de enero de 2027")).not.toMatch(/yappy/i);
    expect(chargeText("manual", "tarjeta", "6 de enero de 2027")).toBe("Puedes pagarla con Yappy o tarjeta en el mismo enlace hasta el 6 de enero de 2027.");
    for (const t of TEMPLATES) {
      expect(t.body, `${t.code}/${t.channel}`).not.toContain("solicitud de Yappy");
      if ((BILLING_CUSTOMER_CODES as readonly string[]).includes(t.code)) {
        expect(t.body, `${t.code}/${t.channel}`).not.toMatch(/crédito por incumplimiento|incumplimiento del SLA/i);
      }
    }
    for (const text of Object.values(CREDIT_NOTE_REASON_TEXT)) expect(text).not.toMatch(/sla|incumplimiento|tiempo de atención/i);
    for (const t of TEMPLATES.filter((x) => x.code === "bienvenida_cliente")) {
      expect(t.version).toBeGreaterThanOrEqual(2);
      expect(t.body).not.toContain("cobro automático");
    }
  });
});

describe("Phase-4 helpers (§9.2)", () => {
  it("money with thousands separators, period and Panamá date labels", () => {
    expect(fmtAmount("1234.56")).toBe("1,234.56");
    expect(fmtAmount("1234567.00")).toBe("1,234,567.00");
    expect(fmtAmount("999.99")).toBe("999.99");
    expect(fmtAmount("-12.00")).toBe("-12.00");
    expect(fmtAmount("-1500.50")).toBe("-1,500.50");
    expect(fmtAmount("7")).toBe("7");
    expect(periodLabel("2026-11")).toBe("noviembre de 2026");
    expect(periodLabel("2027-01")).toBe("enero de 2027");
    // the event's Panamá dueDate is a calendar date: never shifted to the previous day by UTC parsing (§17 H8)
    expect(dayLabel("2027-01-06")).toBe("6 de enero de 2027");
    expect(dayLabel("2026-12-31")).toBe("31 de diciembre de 2026");
    expect(plain(fmtDate("2027-01-07T04:59:59.999Z"))).toBe("6 de enero de 2027");
  });

  it("periodText, chargeText, testNote, methodText, nextText", () => {
    expect(periodText("mensual", "2026-11")).toBe(" de noviembre de 2026");
    expect(periodText("mensual", undefined)).toBe("");
    expect(periodText("alta", undefined)).toBe(" de inicio de servicio");
    expect(periodText("cierre", "2027-03")).toBe(" de cierre de tu contrato");
    expect(chargeText("automatico", "cuenta bancaria (ACH)", "x")).toBe("Se cobrará de forma automática con tu cuenta bancaria (ACH).");
    expect(chargeText("manual", "x", "6 de enero de 2027")).not.toContain("solicitud");
    expect(testNote(true)).toBe(TEST_DOCUMENT_NOTE);
    expect(TEST_DOCUMENT_NOTE).toBe("\n(Documento de prueba sin validez fiscal.)");
    expect(testNote(false)).toBe("");
    expect(methodText(" tarjeta ")).toBe(" con tu tarjeta");
    expect(methodText(undefined)).toBe("");
    expect(methodText("  ")).toBe("");
    expect(plain(nextText(false, "2026-11-13T14:00:00.000Z"))).toBe("Lo intentaremos de nuevo el 13 de noviembre de 2026 a las 9:00 a. m.");
    expect(nextText(false, undefined)).toBe("");
    expect(nextText(true, "2026-11-13T14:00:00.000Z")).toBe("Ya no haremos más intentos automáticos con ese medio de pago.");
  });

  it("reason texts, refundText variants, labels and links", () => {
    expect(SETUP_REASON_TEXT).toEqual({
      alta: "para que tus facturas se cobren solas cada mes, necesitamos tu medio de pago.",
      fallo: "no pudimos cobrar con tu medio de pago actual y necesitamos uno nuevo para tus próximas facturas.",
      manual: "aquí tienes el enlace que pediste para registrar o cambiar tu medio de pago.",
    });
    expect(CREDIT_NOTE_REASON_TEXT).toEqual({
      garantia: "garantía del primer mes",
      terminacion: "días no prestados por la terminación del contrato",
      ajuste: "ajuste de tu facturación",
      credito_sla: "ajuste de tu facturación al cierre del contrato",
    });
    expect(refundText(undefined)).toBe("");
    expect(refundText({ amount: "0.00", status: "aprobado", methodLabel: "tarjeta" })).toBe("");
    expect(refundText({ amount: "1200.00", status: "aprobado", methodLabel: "tarjeta" })).toBe("Devolvimos $1,200.00 a tu tarjeta; puede tardar unos días en reflejarse. ");
    expect(refundText({ amount: "10.00", status: "pendiente", methodLabel: "cuenta bancaria (ACH)" })).toBe("Devolvimos $10.00 a tu cuenta bancaria (ACH); puede tardar unos días en reflejarse. ");
    expect(refundText({ amount: "10.00", status: "manual", methodLabel: "medio de pago" })).toBe("Te devolveremos $10.00 por transferencia; te escribimos para coordinarlo. ");
    expect(isZeroAmount("0.00")).toBe(true);
    expect(isZeroAmount("-0.00")).toBe(true);
    expect(isZeroAmount("0.01")).toBe(false);
    expect(DOC_LABEL).toEqual({ factura: "factura", nota_credito: "nota de crédito" });
    expect(capitalize("nota de crédito")).toBe("Nota de crédito");
    expect(capitalize("")).toBe("");
    expect(retryText(true)).toBe("Seguimos reintentando; revisa la conexión con el proveedor.");
    expect(retryText(false)).toBe("Corrige los datos y reenvíala desde el ERP.");
    expect(PAYMENT_CHANNEL_LABEL.tarjeta).toBe("tarjeta");
    expect(invoiceLink("http://erp.test/", INV)).toBe(`http://erp.test/facturacion/${INV}`);
    expect(accountBillingLink("http://erp.test//", ACC)).toBe(`http://erp.test/clientes/${ACC}?tab=facturacion`);
  });
});

// ── Phase 5 (CONTRACT §11) ────────────────────────────────────────────────────

const REPORT_ID = "019a5b1e-6f2a-7c2b-9a7e-0f3c2e8a1b2e";
const REPORT_LINK = `http://localhost:3102/r/${REPORT_ID}?token=${"ab".repeat(24)}`;
const PORTAL = portalReportsLink("http://localhost:3102/");
const NETOPS_REPORT = "https://netops.vijor.test/informes/2026-10/cliente-demo";
const P5_SAMPLES: Record<string, Record<string, string | number>> = {
  reporte_mensual: {
    company,
    periodLabel: periodLabel("2026-10"),
    ticketsResolved: 7,
    visitsDone: 2,
    slaText: slaText(85.7),
    overdueBalance: fmtAmount("1234.50"),
    technicalLine: technicalLine(NETOPS_REPORT),
    link: REPORT_LINK,
    expires: fmtDate("2026-12-16T13:00:00.000Z"),
    portalUrl: PORTAL,
    testNote: reportTestNote(true),
  },
  reporte_mensual_fallido: { periodLabel: periodLabel("2026-10"), company, attempts: 5, error: "Gotenberg no respondió", link: accountReportsLink("http://localhost:3101/", T) },
};

/**
 * Fingerprint of every Phase-2–4 template (code, channel, subject, body, waTemplateName, waTemplateBody, version) taken
 * on the Phase-4 build before Phase 5 added its codes: no earlier text may change (CONTRACT §11.3). Re-pinned on
 * 2026-11-10 (real WhatsApp): the Phase-2 WhatsApp rows got their Meta names (+ version), firma_otp `vijor_firma_otp`,
 * ticket_respuesta and bienvenida_portal their Meta bodies (version 2), factura_emitida its Meta body without
 * {{testNote}}. No `body` or `subject` changed. Re-pinned in Phase 8: the 9 retired rows (RETIRED_TEMPLATES) left the
 * list (83 → 74); the 74 remaining rows are byte-equal to the Phase-7 definitions.
 */
const PRE_PHASE5_COUNT = 74;
// 2026-12-13: bienvenida_portal Meta body without the user (Meta rejected it as utility).
// 2026-12-17: bienvenida_portal on the marketing template vijor_portal_cliente (name only; Pablo).
// 2026-12-17: public number +507 6112-4242 → +507 6569-0050 in 7 customer e-mails / WhatsApp (versions bumped).
const PRE_PHASE5_SHA256 = "99cdcec73d91d620a73b0e9bd66ab7a94ca929ccb0f648809701289272c41bc1";

describe("Phase-5 report templates (CONTRACT §11)", () => {
  const p5codes: readonly string[] = [...REPORT_CUSTOMER_CODES, ...REPORT_INTERNAL_CODES];
  const p5 = TEMPLATES.filter((t) => p5codes.includes(t.code));
  const def = (code: string, channel: "whatsapp" | "email") => TEMPLATES.find((t) => t.code === code && t.channel === channel);

  it("2 codes × 2 channels, version 1 (the reporte_mensual e-mail is v2 since Phase 8), Meta template name only on the customer WhatsApp; codes unique per channel", () => {
    expect(REPORT_CUSTOMER_CODES).toEqual(["reporte_mensual"]);
    expect(REPORT_INTERNAL_CODES).toEqual(["reporte_mensual_fallido"]);
    expect(p5.map((t) => `${t.code}/${t.channel}`).sort()).toEqual(["reporte_mensual/email", "reporte_mensual/whatsapp", "reporte_mensual_fallido/email", "reporte_mensual_fallido/whatsapp"]);
    for (const t of p5) expect(t.version, `${t.code}/${t.channel}`).toBe(t.code === "reporte_mensual" && t.channel === "email" ? 2 : 1);
    expect(def("reporte_mensual", "whatsapp")?.waTemplateName).toBe("vijor_reporte_mensual");
    for (const t of p5.filter((x) => !(x.code === "reporte_mensual" && x.channel === "whatsapp"))) expect(t.waTemplateName, `${t.code}/${t.channel}`).toBeUndefined();
    expect(new Set(TEMPLATES.map((t) => `${t.code}/${t.channel}`)).size).toBe(TEMPLATES.length);
  });

  it("no Phase-2–4 template changed (fingerprint of the earlier 74 rows; 83 before the Phase-8 retirement)", () => {
    const p6codes: readonly string[] = PHASE6_CODES;
    const earlier = TEMPLATES.filter((t) => !p5codes.includes(t.code) && !p6codes.includes(t.code) && t.code !== "propuesta_servicios");
    expect(earlier).toHaveLength(PRE_PHASE5_COUNT);
    expect(createHash("sha256").update(JSON.stringify(earlier)).digest("hex")).toBe(PRE_PHASE5_SHA256);
  });

  it("the stored texts are byte-equal to §11.1–§11.2 (e-mail: Phase-8 §8 v2)", () => {
    expect(def("reporte_mensual", "whatsapp")?.body).toBe(
      "Hola, {{company}}: ya está tu reporte de {{periodLabel}} con tus tickets, visitas, alertas, respaldos, equipos y facturas.\nTickets atendidos: {{ticketsResolved}} · Respuesta a tiempo: {{slaText}} · Visitas en sitio: {{visitsDone}}\nDescárgalo aquí: {{link}} (el enlace vence el {{expires}}). También lo encuentras en tu portal: {{portalUrl}}{{testNote}}",
    );
    expect(def("reporte_mensual", "email")?.subject).toBe("Tu reporte de {{periodLabel}} — Vijor Networks");
    expect(def("reporte_mensual", "email")?.body).toBe(
      "Hola, {{company}}:\n\nYa está tu reporte mensual de {{periodLabel}}, con tus tickets, visitas y facturas.\n\n- Tickets atendidos: {{ticketsResolved}}\n- Respuesta a tiempo: {{slaText}}\n- Visitas en sitio: {{visitsDone}}\n- Saldo vencido: ${{overdueBalance}}{{technicalLine}}\n\nDescárgalo aquí: {{link}}\nEl enlace vence el {{expires}}. También lo encuentras en tu portal: {{portalUrl}}{{testNote}}\n\nVijor Networks",
    );
    expect(def("reporte_mensual_fallido", "whatsapp")?.body).toBe(
      "No se pudo generar el reporte de {{periodLabel}} de {{company}} después de {{attempts}} intentos: {{error}}. Revísalo en el ERP: {{link}}",
    );
    expect(def("reporte_mensual_fallido", "email")?.subject).toBe("Reporte mensual no generado: {{company}}");
    expect(def("reporte_mensual_fallido", "email")?.body).toBe(
      "No se pudo generar el reporte de {{periodLabel}} de {{company}} después de {{attempts}} intentos.\n\nError: {{error}}\n\nRevísalo en el ERP: {{link}}\n\nVijor Networks",
    );
  });

  it("every Phase-5 code renders with all its variables without {{, undefined, usted or a double period", () => {
    for (const t of p5) {
      const vars = P5_SAMPLES[t.code] ?? {};
      expect(variablesOf(`${t.subject ?? ""} ${t.body} ${t.waTemplateBody ?? ""}`).filter((v) => !(v in vars)), `${t.code}/${t.channel}`).toEqual([]);
      for (const text of [render(t.body, vars), render(t.subject ?? "", vars)]) {
        expect(text, `${t.code}/${t.channel}`).not.toContain("{{");
        expect(text, `${t.code}/${t.channel}`).not.toContain("undefined");
        expect(text, `${t.code}/${t.channel}`).not.toMatch(/usted/i);
        expect(plain(text), `${t.code}/${t.channel}`).not.toMatch(/\.\./);
      }
    }
  });

  it("renders the exact customer and internal texts", () => {
    const r = (code: string, channel: "whatsapp" | "email") => render(def(code, channel)?.body ?? "", P5_SAMPLES[code] ?? {});
    expect(r("reporte_mensual", "whatsapp")).toBe(
      `Hola, Cliente Demo, S.A.: ya está tu reporte de octubre de 2026 con tus tickets, visitas, alertas, respaldos, equipos y facturas.\nTickets atendidos: 7 · Respuesta a tiempo: 85.7 % · Visitas en sitio: 2\nDescárgalo aquí: ${REPORT_LINK} (el enlace vence el 16 de diciembre de 2026). También lo encuentras en tu portal: http://localhost:3102/reportes\n(Reporte de prueba: puede contener datos simulados.)`,
    );
    expect(render(def("reporte_mensual", "email")?.subject ?? "", P5_SAMPLES["reporte_mensual"] ?? {})).toBe("Tu reporte de octubre de 2026 — Vijor Networks");
    expect(r("reporte_mensual", "email")).toBe(
      `Hola, Cliente Demo, S.A.:\n\nYa está tu reporte mensual de octubre de 2026, con tus tickets, visitas y facturas.\n\n- Tickets atendidos: 7\n- Respuesta a tiempo: 85.7 %\n- Visitas en sitio: 2\n- Saldo vencido: $1,234.50\n- Informe técnico del mes (equipos, respaldos y enlaces): ${NETOPS_REPORT}\n\nDescárgalo aquí: ${REPORT_LINK}\nEl enlace vence el 16 de diciembre de 2026. También lo encuentras en tu portal: http://localhost:3102/reportes\n(Reporte de prueba: puede contener datos simulados.)\n\nVijor Networks`,
    );
    const erpLink = `http://localhost:3101/clientes/${T}?tab=reportes`;
    expect(r("reporte_mensual_fallido", "whatsapp")).toBe(
      `No se pudo generar el reporte de octubre de 2026 de Cliente Demo, S.A. después de 5 intentos: Gotenberg no respondió. Revísalo en el ERP: ${erpLink}`,
    );
    expect(render(def("reporte_mensual_fallido", "email")?.subject ?? "", P5_SAMPLES["reporte_mensual_fallido"] ?? {})).toBe("Reporte mensual no generado: Cliente Demo, S.A.");
    expect(r("reporte_mensual_fallido", "email")).toBe(
      `No se pudo generar el reporte de octubre de 2026 de Cliente Demo, S.A. después de 5 intentos.\n\nError: Gotenberg no respondió\n\nRevísalo en el ERP: ${erpLink}\n\nVijor Networks`,
    );
    // an error that already ends a sentence keeps a single period
    expect(render(def("reporte_mensual_fallido", "whatsapp")?.body ?? "", { ...P5_SAMPLES["reporte_mensual_fallido"], error: "Tiempo agotado." })).toContain(": Tiempo agotado. Revísalo en el ERP:");
  });

  it("the production report has no test note; no-data slaText; without a NetOps report there is no technical line", () => {
    const vars = { ...P5_SAMPLES["reporte_mensual"], slaText: slaText(null), technicalLine: technicalLine(undefined), testNote: reportTestNote(false) };
    const mail = render(def("reporte_mensual", "email")?.body ?? "", vars);
    expect(mail).toContain("- Respuesta a tiempo: sin tickets con tiempo de respuesta\n");
    expect(mail).toContain("- Saldo vencido: $1,234.50\n\nDescárgalo aquí: ");
    expect(mail).not.toContain("Informe técnico");
    expect(mail).not.toContain("Respaldos");
    expect(mail).not.toContain("Reporte de prueba");
    expect(mail.endsWith("http://localhost:3102/reportes\n\nVijor Networks")).toBe(true);
  });
});

describe("Phase-5 helpers (§11.1)", () => {
  it("fmtPercent, slaText, technicalLine, reportTestNote, links", () => {
    expect(fmtPercent(66.7)).toBe("66.7 %");
    expect(fmtPercent(100)).toBe("100 %");
    expect(fmtPercent(0)).toBe("0 %");
    expect(fmtPercent(66.66666)).toBe("66.7 %");
    expect(slaText(null)).toBe(SLA_NONE_TEXT);
    expect(SLA_NONE_TEXT).toBe("sin tickets con tiempo de respuesta");
    expect(slaText(92.3)).toBe("92.3 %");
    expect(technicalLine(undefined)).toBe("");
    expect(technicalLine("  ")).toBe("");
    expect(technicalLine(` ${NETOPS_REPORT} `)).toBe(`\n- Informe técnico del mes (equipos, respaldos y enlaces): ${NETOPS_REPORT}`);
    expect(reportTestNote(true)).toBe(REPORT_TEST_NOTE);
    expect(REPORT_TEST_NOTE).toBe("\n(Reporte de prueba: puede contener datos simulados.)");
    expect(reportTestNote(false)).toBe("");
    expect(portalReportsLink("https://portal.vijor.test")).toBe("https://portal.vijor.test/reportes");
    expect(accountReportsLink("https://erp.vijor.test//", T)).toBe(`https://erp.vijor.test/clientes/${T}?tab=reportes`);
  });
});

// ── Phase 6 (CONTRACT §12.2, T-K templates) ─────────────────────────────────

/** Fingerprint of every Phase-2–5 template taken on the Phase-5 build: Phase 6 changes none of them (87 − 9 retired in Phase 8). */
const PRE_PHASE6_COUNT = 78;

describe("Phase-6 templates (CONTRACT §12.2)", () => {
  const p6codes: readonly string[] = PHASE6_CODES;
  const p6 = TEMPLATES.filter((t) => p6codes.includes(t.code));
  const def = (code: string, channel: "whatsapp" | "email") => TEMPLATES.find((t) => t.code === code && t.channel === channel);
  const r = (code: string, channel: "whatsapp" | "email", vars: Record<string, string | number>) => render(def(code, channel)?.body ?? "", vars);
  const s = (code: string, vars: Record<string, string | number>) => render(def(code, "email")?.subject ?? "", vars);
  const ERP = "http://localhost:3101";

  it("5 codes on their channels (8 rows), version 1, no Meta template name; earlier rows unchanged in number", () => {
    expect(MARKETING_TEMPLATE_CODE).toBe("mercadeo_mensaje");
    expect(p6.map((t) => `${t.code}/${t.channel}`).sort()).toEqual([
      "baja_confirmada/whatsapp",
      "contabilidad_asiento_pendiente/email",
      "contabilidad_asiento_pendiente/whatsapp",
      "contabilidad_periodo_cerrado/email",
      "contabilidad_periodo_reabierto/email",
      "contabilidad_periodo_reabierto/whatsapp",
      "mercadeo_mensaje/email",
      "mercadeo_mensaje/whatsapp",
    ]);
    for (const t of p6) {
      expect(t.version, `${t.code}/${t.channel}`).toBe(1);
      expect(t.waTemplateName, `${t.code}/${t.channel}`).toBeUndefined();
    }
    expect(TEMPLATES.filter((t) => !p6codes.includes(t.code) && t.code !== "propuesta_servicios")).toHaveLength(PRE_PHASE6_COUNT);
    expect(new Set(TEMPLATES.map((t) => `${t.code}/${t.channel}`)).size).toBe(TEMPLATES.length);
  });

  it("mercadeo_mensaje passes the rendered text through untouched (a placeholder inside the body is not re-rendered)", () => {
    expect(def(MARKETING_TEMPLATE_CODE, "whatsapp")?.body).toBe("{{body}}");
    expect(def(MARKETING_TEMPLATE_CODE, "email")?.subject).toBe("{{subject}}");
    const body = "Hola, Ana: ¿pudiste revisar la cotización COT-2026-0001? {{nombre}}\n\nSi no quieres recibir más mensajes como este, responde BAJA.";
    expect(r(MARKETING_TEMPLATE_CODE, "whatsapp", { body })).toBe(body);
    expect(s(MARKETING_TEMPLATE_CODE, { subject: "Recibimos tu solicitud — Vijor Networks" })).toBe("Recibimos tu solicitud — Vijor Networks");
  });

  it("baja_confirmada is byte-exact", () => {
    expect(r("baja_confirmada", "whatsapp", {})).toBe(
      "Listo, ya no te enviaremos mensajes promocionales ni de seguimiento a este número. Si eres cliente, seguirás recibiendo los avisos de tus servicios. Si necesitas algo, escríbenos por aquí.",
    );
  });

  it("contabilidad_asiento_pendiente renders the exact texts for every reason (incl. factura_desconocida)", () => {
    const link = accountingLink(ERP, "pendientes");
    expect(link).toBe("http://localhost:3101/contabilidad?tab=pendientes");
    const base = { kindLabel: ACCOUNTING_KIND_LABEL.factura, document: "FAC-2026-000123", date: dayLabel("2026-11-20"), link };
    const missing = { ...base, reason: pendingReasonText("rol_sin_cuenta", ["nc_garantia", "itbms_por_pagar"]) };
    expect(r("contabilidad_asiento_pendiente", "whatsapp", missing)).toBe(
      `Contabilidad — Factura FAC-2026-000123 sin asiento: falta asignar una cuenta a: Notas de crédito por garantía, ITBMS de ventas. Revísalo en el ERP: ${link}`,
    );
    expect(s("contabilidad_asiento_pendiente", missing)).toBe("Asiento pendiente: Factura FAC-2026-000123");
    expect(r("contabilidad_asiento_pendiente", "email", missing)).toBe(
      `Factura FAC-2026-000123 del 20 de noviembre de 2026 quedó sin asiento contable.\n\nMotivo: falta asignar una cuenta a: Notas de crédito por garantía, ITBMS de ventas\n\nRevísalo en el ERP: ${link}\n\nVijor Networks`,
    );
    const unknown = { ...base, kindLabel: ACCOUNTING_KIND_LABEL.pago, reason: pendingReasonText("factura_desconocida", undefined) };
    expect(r("contabilidad_asiento_pendiente", "whatsapp", unknown)).toBe(
      `Contabilidad — Pago de FAC-2026-000123 sin asiento: no encontramos la factura de este documento. Revísalo en el ERP: ${link}`,
    );
    expect(pendingReasonText("datos_invalidos", undefined)).toBe("los montos del documento no coinciden entre sí");
    expect(pendingReasonText("descuadre", undefined)).toBe("el asiento no cuadra");
    expect(pendingReasonText("documento_simulado", undefined)).toBe("es un documento de prueba y este ambiente es producción");
    expect(pendingReasonText("factura_desconocida", ["x"])).toBe(PENDING_REASON_TEXT.factura_desconocida);
    // an unknown role key is shown as is
    expect(pendingReasonText("rol_sin_cuenta", ["rol_nuevo"])).toBe("falta asignar una cuenta a: rol_nuevo");
    expect(ACCOUNTING_KIND_LABEL).toEqual({ factura: "Factura", pago: "Pago de", nota_credito: "Nota de crédito", reembolso: "Reembolso de", costo_operador: "Penalidad del operador absorbida en" });
    expect(Object.keys(ACCOUNTING_ROLE_LABEL)).toHaveLength(25);
  });

  it("contabilidad_periodo_cerrado renders the exact text with thousands separators", () => {
    const link = accountingLink(ERP, "exportar&periodo=2026-11");
    const vars = { periodLabel: periodLabel("2026-11"), entries: 42, debit: fmtAmount("12345.60"), credit: fmtAmount("12345.60"), link };
    expect(s("contabilidad_periodo_cerrado", vars)).toBe("Cierre contable de noviembre de 2026 — Vijor Networks");
    expect(r("contabilidad_periodo_cerrado", "email", vars)).toBe(
      `Hola:\n\nCerramos el período contable de noviembre de 2026: 42 asientos, débitos $12,345.60 y créditos $12,345.60.\n\nYa puedes descargar el diario, el balance de comprobación, el mayor y el resumen de ITBMS en el ERP: http://localhost:3101/contabilidad?tab=exportar&periodo=2026-11\n\nLo que llegue después se registra en el siguiente período abierto.\n\nVijor Networks`,
    );
  });

  it("contabilidad_periodo_reabierto renders the exact texts; a reason ending with a period keeps one", () => {
    const link = accountingLink(ERP, "periodos");
    const vars = { who: "Admin Vijor", periodLabel: periodLabel("2026-10"), reason: "Falta registrar una factura del proveedor", link };
    expect(r("contabilidad_periodo_reabierto", "whatsapp", vars)).toBe(
      `Contabilidad — Admin Vijor reabrió el período octubre de 2026. Motivo: Falta registrar una factura del proveedor. ${link}`,
    );
    expect(s("contabilidad_periodo_reabierto", vars)).toBe("Período octubre de 2026 reabierto — Vijor Networks");
    expect(r("contabilidad_periodo_reabierto", "email", vars)).toBe(
      `Admin Vijor reabrió el período contable de octubre de 2026.\n\nMotivo: Falta registrar una factura del proveedor\n\nLos archivos que descargaste de ese mes pueden cambiar cuando se vuelva a cerrar. Revísalo en el ERP: ${link}\n\nVijor Networks`,
    );
    expect(r("contabilidad_periodo_reabierto", "whatsapp", { ...vars, reason: "Corrección pedida por el contador." })).toContain("Motivo: Corrección pedida por el contador. http");
  });

  it("every Phase-6 code renders without {{, undefined, usted or a double period", () => {
    for (const t of p6) {
      const vars = Object.fromEntries(variablesOf(`${t.subject ?? ""} ${t.body}`).map((v) => [v, `valor ${v}`]));
      for (const text of [render(t.body, vars), render(t.subject ?? "", vars)]) {
        expect(text, `${t.code}/${t.channel}`).not.toContain("{{");
        expect(text, `${t.code}/${t.channel}`).not.toContain("undefined");
        expect(text, `${t.code}/${t.channel}`).not.toMatch(/usted/i);
        expect(plain(text), `${t.code}/${t.channel}`).not.toMatch(/\.\./);
      }
    }
  });
});

// ── Phase 8 (CONTRACT §6.11, §8): retired link-monitor templates, commercial report ──────────

/** The Phase-5 WhatsApp reporte_mensual definition (Meta-approved): Phase 8 must not change it (critique M5). */
const PHASE5_REPORT_WA = {
  code: "reporte_mensual",
  channel: "whatsapp",
  waTemplateName: "vijor_reporte_mensual",
  waTemplateBody:
    "Hola, {{company}}: ya está tu reporte de {{periodLabel}} con tus tickets, visitas, alertas, respaldos, equipos y facturas.\nTickets atendidos: {{ticketsResolved}} · Respuesta a tiempo: {{slaText}} · Visitas en sitio: {{visitsDone}}\nDescárgalo aquí: {{link}} (el enlace vence el {{expires}}). También lo encuentras en tu portal: {{portalUrl}}",
  version: 1,
  body: "Hola, {{company}}: ya está tu reporte de {{periodLabel}} con tus tickets, visitas, alertas, respaldos, equipos y facturas.\nTickets atendidos: {{ticketsResolved}} · Respuesta a tiempo: {{slaText}} · Visitas en sitio: {{visitsDone}}\nDescárgalo aquí: {{link}} (el enlace vence el {{expires}}). También lo encuentras en tu portal: {{portalUrl}}{{testNote}}",
};

describe("Phase-8 templates (CONTRACT §8)", () => {
  it("the retired list is exactly the 9 link-monitor rows, each at its last shipped version + 1", () => {
    expect(RETIRED_TEMPLATES.map((r) => `${r.code}/${r.channel}@${r.version}`)).toEqual([
      "enlace_caido/whatsapp@2",
      "enlace_recuperado/whatsapp@2",
      "enlace_recuperado_credito/whatsapp@2",
      "reclamo_operador/email@3",
      "reclamo_operador_credito/email@2",
      "monitoreo_sin_control/whatsapp@2",
      "monitoreo_sin_control/email@2",
      "monitoreo_control_restablecido/whatsapp@2",
      "monitoreo_control_restablecido/email@2",
    ]);
    expect(new Set(RETIRED_TEMPLATES.map((r) => `${r.code}/${r.channel}`)).size).toBe(9);
  });

  it("no TEMPLATES code is retired (the seed never re-activates a retired row)", () => {
    const retiredCodes = new Set(RETIRED_TEMPLATES.map((r) => r.code));
    expect(TEMPLATES.filter((t) => retiredCodes.has(t.code)).map((t) => `${t.code}/${t.channel}`)).toEqual([]);
    for (const t of TEMPLATES) {
      expect(t.body, `${t.code}/${t.channel}`).not.toContain("{{backupText}}");
      expect(t.body, `${t.code}/${t.channel}`).not.toContain("{{carrier}}");
    }
  });

  it("the WhatsApp reporte_mensual row equals the Phase-5 definition (v1, vijor_reporte_mensual, 8 Meta parameters)", () => {
    const wa = TEMPLATES.find((t) => t.code === "reporte_mensual" && t.channel === "whatsapp");
    expect(wa).toEqual(PHASE5_REPORT_WA);
    expect(variablesOf(wa?.waTemplateBody ?? "")).toEqual(["company", "periodLabel", "ticketsResolved", "slaText", "visitsDone", "link", "expires", "portalUrl"]);
  });

  it("the e-mail reporte_mensual is v2: commercial, no backups line, the NetOps link only when there is one", () => {
    const mail = TEMPLATES.find((t) => t.code === "reporte_mensual" && t.channel === "email");
    expect(mail?.version).toBe(2);
    expect(mail?.subject).toBe("Tu reporte de {{periodLabel}} — Vijor Networks");
    expect(mail?.body).not.toContain("Respaldos al día");
    expect(mail?.body).not.toContain("alertas, respaldos, equipos");
    const vars = P5_SAMPLES["reporte_mensual"] ?? {};
    const withUrl = render(mail?.body ?? "", vars);
    expect(withUrl).toContain(`- Saldo vencido: $1,234.50\n- Informe técnico del mes (equipos, respaldos y enlaces): ${NETOPS_REPORT}\n\nDescárgalo aquí: `);
    const without = render(mail?.body ?? "", { ...vars, technicalLine: technicalLine(undefined) });
    expect(without).toContain("- Saldo vencido: $1,234.50\n\nDescárgalo aquí: ");
    expect(without).not.toContain("Informe técnico");
  });

  it("the WhatsApp v2 text is prepared but not shipped (enable after Meta approval)", () => {
    expect(REPORTE_MENSUAL_WA_V2).toMatchObject({ code: "reporte_mensual", channel: "whatsapp", waTemplateName: "vijor_reporte_mensual_v2", version: 2 });
    expect(TEMPLATES).not.toContain(REPORTE_MENSUAL_WA_V2);
    expect(TEMPLATES.some((t) => t.waTemplateName === "vijor_reporte_mensual_v2")).toBe(false);
    expect(REPORTE_MENSUAL_WA_V2.body).toBe(
      "Hola, {{company}}: ya está tu reporte de {{periodLabel}} con tus tickets, visitas y facturas.\nTickets atendidos: {{ticketsResolved}} · Respuesta a tiempo: {{slaText}} · Visitas en sitio: {{visitsDone}}\nDescárgalo aquí: {{link}} (el enlace vence el {{expires}}). También lo encuentras en tu portal: {{portalUrl}}{{testNote}}",
    );
    // same 8 Meta parameters as v1, so the dispatcher needs no change when the row is bumped
    expect(variablesOf(REPORTE_MENSUAL_WA_V2.waTemplateBody ?? "")).toEqual(variablesOf(PHASE5_REPORT_WA.waTemplateBody));
    expect(`${REPORTE_MENSUAL_WA_V2.body}`.replace("{{testNote}}", "")).toBe(REPORTE_MENSUAL_WA_V2.waTemplateBody);
  });
});

describe("A2 customer-claim alerts (internal, Meta template names)", () => {
  const def = (code: string, channel: "whatsapp" | "email") => A2_CLAIM_TEMPLATES.find((t) => t.code === code && t.channel === channel);
  const r = (code: string, channel: "whatsapp" | "email", vars: Record<string, string | number>) => render(def(code, channel)?.body ?? "", vars);
  const vars = { claimNumber: "RC-2026-0001", number: "TK-2026-0042", company: "Cliente Demo, S.A.", due: "viernes, 4 de diciembre", subject: "Me cobraron dos veces", link: "http://localhost:3101/tickets/x" };

  it("2 codes × 2 channels, unique, in the catalogue, Meta names on WhatsApp", () => {
    expect(A2_CLAIM_TEMPLATES.map((t) => `${t.code}/${t.channel}/${t.waTemplateName ?? "-"}`)).toEqual([
      "reclamo_por_vencer/whatsapp/vijor_reclamo_por_vencer",
      "reclamo_por_vencer/email/-",
      "reclamo_vencido/whatsapp/vijor_reclamo_vencido",
      "reclamo_vencido/email/-",
    ]);
    for (const t of A2_CLAIM_TEMPLATES) expect(ALL_TEMPLATES).toContain(t);
    expect(new Set(ALL_TEMPLATES.map((t) => `${t.code}/${t.channel}`)).size).toBe(ALL_TEMPLATES.length);
    expect(ALL_TEMPLATES).toHaveLength(TEMPLATES.length + 4 + O3_CODES.size + 1); // aviso_operacion: WhatsApp and e-mail
  });

  it("renders the exact texts", () => {
    expect(r("reclamo_por_vencer", "whatsapp", { ...vars, stage: claimStageText("por_vencer", 3) })).toBe(
      "Reclamo RC-2026-0001 (ticket TK-2026-0042) de Cliente Demo, S.A.: quedan 3 días hábiles para responder. La respuesta escrita al cliente vence el viernes, 4 de diciembre. Regístrala aquí: http://localhost:3101/tickets/x",
    );
    expect(r("reclamo_vencido", "whatsapp", vars)).toBe(
      "Reclamo RC-2026-0001 (ticket TK-2026-0042) de Cliente Demo, S.A. vencido sin respuesta escrita: el plazo de 10 días hábiles terminó el viernes, 4 de diciembre. El cliente puede acudir a la ASEP. Respóndele y regístralo ya: http://localhost:3101/tickets/x",
    );
    expect(render(def("reclamo_vencido", "email")?.subject ?? "", vars)).toBe("Reclamo RC-2026-0001 vencido sin respuesta escrita");
    expect(r("reclamo_por_vencer", "email", { ...vars, stage: claimStageText("ultimo_dia", 1) })).toContain("hoy es el último día hábil para responder.\n\nAsunto: Me cobraron dos veces");
  });

  it("claimStageText says the business days actually left", () => {
    expect(claimStageText("por_vencer", 3)).toBe("quedan 3 días hábiles para responder");
    expect(claimStageText("por_vencer", 2)).toBe("quedan 2 días hábiles para responder");
    expect(claimStageText("por_vencer", 1)).toBe("hoy es el último día hábil para responder");
    expect(claimStageText("ultimo_dia", 1)).toBe("hoy es el último día hábil para responder");
  });
});

describe("A4 propuesta_servicios", () => {
  const vars = { name: "Ana", number: "PS-2027-0001", link: "https://vijor.test/c/x", mrcTotal: "124.12", nrcTotal: "133.75", validUntil: "30 de enero de 2027", seller: "Vendedora Uno" };
  it("carries the two fixed lines (with their period) before the link, in both channels", () => {
    for (const t of TEMPLATES.filter((x) => x.code === "propuesta_servicios")) {
      const text = render(t.body, vars);
      const mrc = text.indexOf("Pago mensual (MRC): US$124.12 al mes");
      const nrc = text.indexOf("Pago único (NRC): US$133.75 una sola vez");
      expect(mrc, t.channel).toBeGreaterThanOrEqual(0);
      expect(nrc, t.channel).toBeGreaterThan(mrc);
      expect(text.indexOf("https://vijor.test/c/x"), t.channel).toBeGreaterThan(nrc);
      expect(text).not.toMatch(/\{\{|undefined|usted/);
    }
  });
});
describe("O3 autodiagnostico_enlace", () => {
  it("one WhatsApp row with its Meta template name and both placeholders", () => {
    const rows = ALL_TEMPLATES.filter((t) => t.code === "autodiagnostico_enlace");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ channel: "whatsapp", waTemplateName: "vijor_autodiagnostico" });
    expect(rows[0]?.body).toContain("{{name}}");
    expect(rows[0]?.body).toContain("{{link}}");
  });
});
