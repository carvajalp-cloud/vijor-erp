import { describe, expect, it } from "vitest";

import { PORTAL_WELCOME_WA_BODY, REPORTE_MENSUAL_WA_V2, TEMPLATES, TICKET_REPLY_WA_BODY, openedHoursNote, periodText, summaryLine, testNote } from "./templates.js";
import {
  OUT_OF_WINDOW_NO_TEMPLATE,
  REPLY_EXCERPT_MAX,
  WA_MAX_PARAMS,
  WA_PARAM_EMPTY,
  WA_PARAM_MAX_LENGTH,
  WA_TEMPLATE_LANGUAGE,
  WINDOW_24H_MS,
  flattenParam,
  metaBodyOf,
  replyExcerpt,
  sanitizeTemplateParam,
  templateParamNames,
  templateParams,
  whatsappDelivery,
  withinWindow,
} from "./whatsapp.js";

const NOW = new Date("2026-11-12T15:30:00.000Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const H = 60 * 60 * 1000;
const def = (code: string) => {
  const t = TEMPLATES.find((x) => x.code === code && x.channel === "whatsapp");
  if (!t) throw new Error(`missing ${code}/whatsapp`);
  return t;
};

describe("the 24-hour window", () => {
  it("is open from an inbound at or after now − 24 h; closed without one or with an older one", () => {
    expect(withinWindow(undefined, NOW)).toBe(false);
    expect(withinWindow(ago(1), NOW)).toBe(true);
    expect(withinWindow(ago(23 * H + 59 * 60 * 1000), NOW)).toBe(true);
    expect(withinWindow(ago(WINDOW_24H_MS), NOW)).toBe(true);
    expect(withinWindow(ago(WINDOW_24H_MS + 1), NOW)).toBe(false);
    expect(withinWindow(ago(25 * H), NOW)).toBe(false);
    expect(WINDOW_24H_MS).toBe(86_400_000);
  });
});

describe("whatsappDelivery", () => {
  const vars = { name: "Ana Pérez", number: "TK-2026-0042", hoursNote: openedHoursNote("2026-11-12T23:30:00.000Z", "2026-11-13T13:00:00.000Z") };

  it("inside the window → the free text, template name or not", () => {
    expect(whatsappDelivery(def("ticket_abierto"), vars, ago(2 * H), NOW)).toEqual({ kind: "text" });
    expect(whatsappDelivery(def("ticket_escalado"), { number: "TK-1" }, ago(2 * H), NOW)).toEqual({ kind: "text" });
    expect(whatsappDelivery(undefined, {}, ago(2 * H), NOW)).toEqual({ kind: "text" });
  });

  it("outside the window with a Meta name → the template, language es, params in order of appearance, sanitized", () => {
    const d = whatsappDelivery(def("ticket_abierto"), vars, ago(25 * H), NOW);
    expect(d).toEqual({
      kind: "template",
      name: "vijor_ticket_abierto",
      language: "es",
      // hoursNote keeps its leading space: in Meta it is glued to the period ("{{2}}.{{3}}")
      params: ["Ana Pérez", "TK-2026-0042", expect.stringMatching(/^ Escribiste fuera de nuestro horario: te respondemos desde el viernes, 13 de noviembre a las 8:00/)],
      buttons: [],
    });
    expect(WA_TEMPLATE_LANGUAGE).toBe("es");
    // no inbound at all is also outside the window; an empty segment variable goes as the dash
    expect(whatsappDelivery(def("ticket_abierto"), { ...vars, hoursNote: openedHoursNote(NOW.toISOString(), NOW.toISOString()) }, undefined, NOW)).toMatchObject({
      kind: "template",
      params: ["Ana Pérez", "TK-2026-0042", WA_PARAM_EMPTY],
    });
  });

  it("outside the window without a Meta name → failed fuera_de_ventana_sin_plantilla (never free text)", () => {
    expect(whatsappDelivery(def("ticket_escalado"), { number: "TK-1" }, ago(25 * H), NOW)).toEqual({ kind: "failed", reason: OUT_OF_WINDOW_NO_TEMPLATE });
    expect(whatsappDelivery(def("ticket_abierto_suspendida"), { name: "Ana", number: "TK-1" }, undefined, NOW)).toEqual({ kind: "failed", reason: "fuera_de_ventana_sin_plantilla" });
    expect(whatsappDelivery(undefined, {}, undefined, NOW)).toEqual({ kind: "failed", reason: OUT_OF_WINDOW_NO_TEMPLATE });
    // O12: a staff number gets the generic internal template with the flattened text
    expect(whatsappDelivery(def("ticket_escalado"), { number: "TK-1" }, ago(25 * H), NOW, "Ticket TK-1\nescalado")).toMatchObject({
      kind: "template",
      name: "vijor_aviso_interno",
      params: [expect.stringContaining("TK-1")],
    });
  });

  it("firma_otp → always the AUTHENTICATION template: body parameter + copy-code button, inside and outside the window", () => {
    const expected = { kind: "template", name: "vijor_firma_otp", language: "es", params: ["483920"], buttons: [{ subType: "url", index: 0, params: ["483920"] }] };
    expect(whatsappDelivery(def("firma_otp"), { code: "483920" }, ago(1), NOW)).toEqual(expected);
    expect(whatsappDelivery(def("firma_otp"), { code: "483920" }, undefined, NOW)).toEqual(expected);
    expect(whatsappDelivery(def("firma_otp"), { code: 483920 }, ago(30 * H), NOW)).toEqual(expected);
    // a definition without the name still uses the fixed Meta name
    expect(whatsappDelivery({ code: "firma_otp", body: "x {{code}}" }, { code: "1" }, undefined, NOW)).toMatchObject({ name: "vijor_firma_otp" });
  });

  it("ticket_respuesta: the reply itself inside the window; the fixed notice with the excerpt outside it", () => {
    const reply = "Hola, Ana:\nya reiniciamos el servidor de correo y volvió a funcionar.\n\nAvísanos si sigue fallando. Mañana pasamos a revisar el cableado de la oficina, el router y los puntos de acceso.";
    const v = { body: reply, agent: "Carla Soporte", number: "TK-2026-0042", name: "Ana Pérez", excerpt: replyExcerpt(reply) };
    expect(whatsappDelivery(def("ticket_respuesta"), v, ago(H), NOW)).toEqual({ kind: "text" });
    const out = whatsappDelivery(def("ticket_respuesta"), v, ago(25 * H), NOW);
    expect(out).toEqual({
      kind: "template",
      name: "vijor_ticket_respuesta",
      language: "es",
      params: ["Ana Pérez", "Carla Soporte", "TK-2026-0042", "Hola, Ana: ya reiniciamos el servidor de correo y volvió a funcionar. Avísanos si sigue fallando. Mañana pasamos a revi…"],
      buttons: [],
    });
    const excerpt = (out as { params: string[] }).params[3] ?? "";
    expect(excerpt.length).toBeLessThanOrEqual(REPLY_EXCERPT_MAX);
    expect(excerpt).not.toContain("\n");
    expect(excerpt).not.toContain(reply);
    // the Meta body never carries the whole reply and the free text never changes
    expect(metaBodyOf(def("ticket_respuesta"))).toBe(TICKET_REPLY_WA_BODY);
    expect(templateParamNames(TICKET_REPLY_WA_BODY)).toEqual(["name", "agent", "number", "excerpt"]);
    expect(def("ticket_respuesta").body).toBe("{{body}}\n\n— {{agent}}, Vijor Networks · ticket {{number}}");
    expect(def("ticket_respuesta").version).toBe(2);
  });

  it("bienvenida_portal: the template sends the access link and never the temporary password", () => {
    const v = { name: "Ana", email: "ana@cliente.test", password: "Tmp-7Qk2xZ9p", portalUrl: "https://portal.vijor.test" };
    const out = whatsappDelivery(def("bienvenida_portal"), v, undefined, NOW);
    expect(out).toEqual({ kind: "template", name: "vijor_bienvenida_portal", language: "es", params: ["Ana", "https://portal.vijor.test"], buttons: [] });
    expect(JSON.stringify(out)).not.toContain("Tmp-7Qk2xZ9p");
    expect(PORTAL_WELCOME_WA_BODY).not.toContain("password");
    expect(templateParamNames(PORTAL_WELCOME_WA_BODY)).toEqual(["name", "portalUrl"]);
    // inside the window the free text (with the password) still goes, as the e-mail does
    expect(whatsappDelivery(def("bienvenida_portal"), v, ago(H), NOW)).toEqual({ kind: "text" });
    expect(def("bienvenida_portal").body).toContain("{{password}}");
  });
});

describe("parameter sanitation (Meta rules)", () => {
  it("newline → ' · ' (a space after a sentence end), tabs and runs of spaces collapse; edge whitespace → one space", () => {
    expect(sanitizeTemplateParam("línea 1\nlínea 2")).toBe("línea 1 · línea 2");
    expect(sanitizeTemplateParam("Fin.\nOtra cosa")).toBe("Fin. Otra cosa");
    expect(sanitizeTemplateParam("Resumen:\n  dos\r\n\r\ntres")).toBe("Resumen: dos · tres");
    // segment variables glued to the previous word keep the space the free text has
    expect(sanitizeTemplateParam(summaryLine("Cambiamos el cable."))).toBe(" Resumen: Cambiamos el cable.");
    expect(sanitizeTemplateParam(testNote(true))).toBe(" (Documento de prueba sin validez fiscal.)");
    expect(sanitizeTemplateParam(periodText("mensual", "2026-11"))).toBe(" de noviembre de 2026");
    expect(sanitizeTemplateParam(" con tu tarjeta")).toBe(" con tu tarjeta");
    expect(sanitizeTemplateParam("Devolvimos $10.00; puede tardar. ")).toBe("Devolvimos $10.00; puede tardar. ");
    expect(sanitizeTemplateParam("a\tb")).toBe("a b");
    expect(sanitizeTemplateParam("uno      dos   tres")).toBe("uno dos tres");
    expect(sanitizeTemplateParam("  con espacios  ")).toBe(" con espacios ");
    expect(sanitizeTemplateParam("8:00\u00a0a.\u00a0m.")).toBe("8:00\u00a0a.\u00a0m.");
    expect(sanitizeTemplateParam("Hola\n")).toBe("Hola ");
    expect(sanitizeTemplateParam("\n\nHola")).toBe(" Hola");
  });

  it("empty, blank, null, undefined and non-text values → '—'; numbers → text", () => {
    expect(sanitizeTemplateParam("")).toBe("—");
    expect(sanitizeTemplateParam("   \n ")).toBe("—");
    expect(sanitizeTemplateParam(null)).toBe("—");
    expect(sanitizeTemplateParam(undefined)).toBe("—");
    expect(sanitizeTemplateParam({ name: "x" })).toBe("—");
    expect(sanitizeTemplateParam(7)).toBe("7");
    expect(sanitizeTemplateParam(0)).toBe("0");
    expect(WA_PARAM_EMPTY).toBe("—");
  });

  it("cuts at 1024 characters with '…' and is idempotent", () => {
    const long = "x".repeat(2000);
    const cut = sanitizeTemplateParam(long);
    expect(cut).toHaveLength(WA_PARAM_MAX_LENGTH);
    expect(cut.endsWith("…")).toBe(true);
    expect(sanitizeTemplateParam("y".repeat(1024))).toHaveLength(1024);
    for (const v of [cut, "—", "línea 1 · línea 2", "Fin. Otra", "a b", " de noviembre de 2026", "texto final. "]) expect(sanitizeTemplateParam(v)).toBe(v);
    expect(flattenParam("")).toBe("");
    expect(flattenParam("  \n\t ")).toBe("");
  });

  it("templateParams follows the order of appearance, repeats a repeated placeholder and tolerates missing ones", () => {
    expect(templateParamNames("Hola {{b}}, {{a}} y otra vez {{ b }}.")).toEqual(["b", "a", "b"]);
    expect(templateParams("Hola {{b}}, {{a}} y otra vez {{b}}.", { a: "A", b: "B\nB" })).toEqual(["B · B", "A", "B · B"]);
    expect(templateParams("{{x}} y {{y}}", { x: "" })).toEqual(["—", "—"]);
    expect(templateParams("sin variables", { x: "1" })).toEqual([]);
  });

  it("replyExcerpt: one line, at most 120 characters, '…' when cut, '' when empty", () => {
    expect(replyExcerpt("Listo.\nYa quedó.")).toBe("Listo. Ya quedó.");
    expect(replyExcerpt("  Listo. \n")).toBe("Listo.");
    expect(replyExcerpt(undefined)).toBe("");
    expect(replyExcerpt("  ")).toBe("");
    const long = `${"palabra ".repeat(30)}final`;
    const cut = replyExcerpt(long);
    expect(cut).toHaveLength(REPLY_EXCERPT_MAX);
    expect(cut.endsWith("…")).toBe(true);
    expect(cut).toBe(`${long.slice(0, REPLY_EXCERPT_MAX - 1).trimEnd()}…`);
    expect(replyExcerpt("z".repeat(120))).toBe("z".repeat(120));
    expect(replyExcerpt("corto", 3)).toBe("co…");
  });
});

describe("every Meta template of the catalogue", () => {
  const withName = TEMPLATES.filter((t) => t.channel === "whatsapp" && t.waTemplateName);

  it("has a valid, unique Meta name and at most 10 positional parameters in its registered body", () => {
    // 33 until Phase 7; Phase 8 retired vijor_enlace_caido, vijor_enlace_recuperado, vijor_enlace_recuperado_credito (NetOps's own WhatsApp)
    // + 2 of A2 (vijor_reclamo_por_vencer, vijor_reclamo_vencido)
    // + 1 of A4 (vijor_propuesta_servicios)
    // + 1 of O3 (vijor_autodiagnostico)
    // + 1 of O12 (vijor_visita_en_camino) + 2 of plan B (vijor_visita_documento, vijor_visita_cancelada)
    expect(withName.length).toBe(38); // + vijor_encuesta_satisfaccion
    for (const retired of ["vijor_enlace_caido", "vijor_enlace_recuperado", "vijor_enlace_recuperado_credito"]) expect(withName.map((t) => t.waTemplateName)).not.toContain(retired);
    const names = withName.map((t) => t.waTemplateName ?? "");
    expect(new Set(names).size).toBe(names.length);
    for (const t of withName) {
      expect(t.waTemplateName, t.code).toMatch(/^[a-z0-9_]{1,512}$/);
      const params = templateParamNames(metaBodyOf(t));
      expect(params.length, `${t.code}: ${params.join(",")}`).toBeLessThanOrEqual(WA_MAX_PARAMS);
      expect(metaBodyOf(t).length, t.code).toBeLessThanOrEqual(1024);
    }
    // only e-mail rows and in-window / internal codes have no Meta name
    expect(TEMPLATES.filter((t) => t.channel === "email" && t.waTemplateName)).toEqual([]);
  });

  it("the prepared reporte_mensual v2 (Phase 8, not shipped) is a valid Meta template with the same 8 parameters as v1", () => {
    const v2 = REPORTE_MENSUAL_WA_V2;
    expect(v2.waTemplateName).toMatch(/^[a-z0-9_]{1,512}$/);
    expect(withName.map((t) => t.waTemplateName)).not.toContain(v2.waTemplateName);
    expect(templateParamNames(metaBodyOf(v2))).toEqual(templateParamNames(metaBodyOf(def("reporte_mensual"))));
    expect(metaBodyOf(v2).length).toBeLessThanOrEqual(1024);
    expect(v2.waTemplateBody).toBe(v2.body.replace("{{testNote}}", ""));
  });

  it("the registered body is the free text except for the four explicit Meta bodies", () => {
    for (const t of withName.filter((x) => !x.waTemplateBody)) expect(metaBodyOf(t)).toBe(t.body);
    expect(withName.filter((x) => x.waTemplateBody).map((x) => x.code).sort()).toEqual(["bienvenida_portal", "factura_emitida", "reporte_mensual", "ticket_respuesta"]);
  });

  it("factura_emitida and reporte_mensual register without {{testNote}} (never a value in production): 6 and 8 parameters, same text otherwise", () => {
    const invoice = def("factura_emitida");
    const report = def("reporte_mensual");
    expect(invoice.waTemplateBody).toBe(invoice.body.replace("{{testNote}}", ""));
    expect(report.waTemplateBody).toBe(report.body.replace("{{testNote}}", ""));
    expect(templateParamNames(metaBodyOf(invoice))).toEqual(["company", "number", "periodText", "total", "link", "chargeText"]);
    expect(templateParamNames(metaBodyOf(report))).toEqual(["company", "periodLabel", "ticketsResolved", "slaText", "visitsDone", "link", "expires", "portalUrl"]);
    for (const t of [invoice, report]) {
      expect(t.waTemplateBody).not.toContain("testNote");
      expect(t.waTemplateBody).not.toMatch(/ {2}|\n\n|\n$| $/);
      expect(t.body).toContain("{{testNote}}");
    }
    const vars = { company: "Cliente Demo, S.A.", number: "FAC-2026-000123", periodText: periodText("mensual", "2026-11"), total: "1,234.56", link: "https://portal.vijor.test/f/1", chargeText: "Se cobrará de forma automática con tu tarjeta.", testNote: testNote(true) };
    expect(whatsappDelivery(invoice, vars, undefined, NOW)).toMatchObject({
      kind: "template",
      name: "vijor_factura_emitida",
      params: ["Cliente Demo, S.A.", "FAC-2026-000123", " de noviembre de 2026", "1,234.56", "https://portal.vijor.test/f/1", "Se cobrará de forma automática con tu tarjeta."],
    });
  });
});
