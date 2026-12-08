import { describe, expect, it } from "vitest";

import {
  isSpamReason,
  DEFAULT_WEEKLY_TARGETS,
  dedupeKeys,
  dueInDays,
  funnelAfter,
  mapProspectRows,
  MAX_IMPORT_ROWS,
  panamaDayStart,
  parseCsv,
  pendingBucket,
  progress,
  suggestPriority,
  weekBounds,
  weeklyScores,
} from "./prospecting.js";

describe("funnelAfter", () => {
  it("a touch starts the sequence and answers move forward", () => {
    expect(funnelAfter(null, "llamada", "no_contesto")).toBe("en_secuencia");
    expect(funnelAfter("por_contactar", "linkedin", null)).toBe("en_secuencia");
    expect(funnelAfter("en_secuencia", "llamada", "contesto")).toBe("conversacion");
    expect(funnelAfter("en_secuencia", "whatsapp", "interesado")).toBe("conversacion");
    expect(funnelAfter("conversacion", "llamada", "reunion_agendada")).toBe("diagnostico_agendado");
    expect(funnelAfter("diagnostico_agendado", "visita", "diagnostico_hecho")).toBe("diagnostico_hecho");
    expect(funnelAfter("diagnostico_hecho", "correo", "propuesta_enviada")).toBe("propuesta_enviada");
    expect(funnelAfter("propuesta_enviada", "reunion", "negociacion")).toBe("negociacion");
  });
  it("never moves backwards and a task alone changes nothing", () => {
    expect(funnelAfter("propuesta_enviada", "llamada", "contesto")).toBe("propuesta_enviada");
    expect(funnelAfter("conversacion", "tarea", null)).toBe("conversacion");
    expect(funnelAfter(undefined, "tarea", undefined)).toBeNull();
    expect(funnelAfter(null, "tarea", "reunion_agendada")).toBe("diagnostico_agendado");
  });
});

describe("suggestPriority (manual)", () => {
  const now = new Date("2026-12-04T15:00:00Z");
  it("1 with a recent signal and size, 2 without, 3 when it does not fit", () => {
    expect(suggestPriority({ fits: true, signalAt: new Date("2026-11-01T00:00:00Z"), sites: 4 }, now)).toBe(1);
    expect(suggestPriority({ fits: true, signalAt: new Date("2026-11-01T00:00:00Z"), employees: 150 }, now)).toBe(1);
    expect(suggestPriority({ fits: true, signalAt: new Date("2026-08-01T00:00:00Z"), employees: 150 }, now)).toBe(2);
    expect(suggestPriority({ fits: true, signalAt: new Date("2026-11-01T00:00:00Z"), sites: 2, employees: 30 }, now)).toBe(2);
    expect(suggestPriority({ fits: true, signalAt: new Date("2027-01-01T00:00:00Z"), sites: 9 }, now)).toBe(2);
    expect(suggestPriority({ fits: true }, now)).toBe(2);
    expect(suggestPriority({ fits: false, sites: 10 }, now)).toBe(3);
  });
});

describe("Panamá time", () => {
  it("day start is 05:00 UTC, also late in the Panamá evening", () => {
    expect(panamaDayStart(new Date("2026-12-04T15:00:00Z")).toISOString()).toBe("2026-12-04T05:00:00.000Z");
    expect(panamaDayStart(new Date("2026-12-05T03:00:00Z")).toISOString()).toBe("2026-12-04T05:00:00.000Z");
  });
  it("weeks start on Monday", () => {
    const fri = weekBounds(new Date("2026-12-04T15:00:00Z"));
    expect(fri.from.toISOString()).toBe("2026-11-30T05:00:00.000Z");
    expect(fri.to.toISOString()).toBe("2026-12-07T05:00:00.000Z");
    expect(weekBounds(new Date("2026-12-06T20:00:00Z")).from.toISOString()).toBe("2026-11-30T05:00:00.000Z"); // Sunday
    expect(weekBounds(new Date("2026-12-07T05:00:00Z")).from.toISOString()).toBe("2026-12-07T05:00:00.000Z"); // Monday 00:00
  });
  it("follow-ups fall due at 9:00 Panamá", () => {
    expect(dueInDays(new Date("2026-12-04T22:00:00Z"), 30).toISOString()).toBe("2027-01-03T14:00:00.000Z");
  });
  it("buckets pending tasks", () => {
    const now = new Date("2026-12-04T15:00:00Z");
    expect(pendingBucket(new Date("2026-12-03T20:00:00Z"), now)).toBe("vencida");
    expect(pendingBucket(new Date("2026-12-04T05:00:00Z"), now)).toBe("hoy");
    expect(pendingBucket(new Date("2026-12-05T04:59:00Z"), now)).toBe("hoy");
    expect(pendingBucket(new Date("2026-12-05T14:00:00Z"), now)).toBe("manana");
    expect(pendingBucket(new Date("2026-12-07T14:00:00Z"), now)).toBe("proxima");
  });
});

describe("parseCsv", () => {
  it("parses commas, quotes, escaped quotes, CRLF and a BOM", () => {
    expect(parseCsv('﻿a,b\r\n"x, y","he said ""hi"""\r\n')).toEqual([
      ["a", "b"],
      ["x, y", 'he said "hi"'],
    ]);
  });
  it("detects the semicolon of Spanish Excel and keeps multi-line fields", () => {
    expect(parseCsv('Empresa;Notas\nAcme;"línea 1\nlínea 2"\n\n;\nB;c')).toEqual([
      ["Empresa", "Notas"],
      ["Acme", "línea 1\nlínea 2"],
      [""],
      ["", ""],
      ["B", "c"],
    ]);
  });
  it("handles a last line without newline and an empty file", () => {
    expect(parseCsv("a,b\n1,2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
    expect(parseCsv("")).toEqual([]);
    expect(parseCsv("a\n\n\n")).toEqual([["a"]]);
  });
});

describe("mapProspectRows", () => {
  const csv = [
    "Empresa;Contacto;Cargo;Teléfono;Correo;RUC;Rubro;Empleados;Sedes;Provincia;LinkedIn;Sitio web;Señal;Fuente;Prioridad;Notas;Valor estimado",
    "Ferretería Uno S.A.;Ana Pérez;Gerente;6112-4242;ANA@uno.com.pa;155-1-2;Ferretería;120 empleados;5;Panamá;linkedin.com/in/ana;uno.com.pa;Abrió sede en Chorrera;LinkedIn;1;llamar lunes;1.250,50",
    "Clínica Dos;;;;;;Salud;;;;;;;Referido;7;;$300",
    ";;;;;;;;;;;;;;;;",
    "Hotel Tres;Luis;;123;malo@;;;;;;;;;Alertas de Google;;;abc",
    "X;Y;;;;;;;;;;;;feria;;;",
  ].join("\n");

  it("maps the manual's columns with aliases and normalises the values", () => {
    const { rows, issues } = mapProspectRows(parseCsv(csv));
    expect(rows).toHaveLength(3);
    const a = rows[0]!;
    expect(a).toMatchObject({
      line: 2,
      company: "Ferretería Uno S.A.",
      contactName: "Ana Pérez",
      contactRole: "Gerente",
      phone: "+50761124242",
      email: "ana@uno.com.pa",
      ruc: "155-1-2",
      sector: "Ferretería",
      employees: 120,
      sites: 5,
      province: "Panamá",
      linkedinUrl: "https://linkedin.com/in/ana",
      website: "https://uno.com.pa",
      signal: "Abrió sede en Chorrera",
      prospectSource: "linkedin",
      priority: 1,
      notes: "llamar lunes",
      estimatedValue: "1250.50",
    });
    // company only: the company is the contact name; priority out of range is dropped
    expect(rows[1]).toMatchObject({ line: 3, contactName: "Clínica Dos", prospectSource: "referido", priority: undefined, estimatedValue: "300.00" });
    // bad phone/e-mail are dropped with a warning but the row stays (it has a company)
    expect(rows[2]).toMatchObject({ line: 5, phone: undefined, email: undefined, prospectSource: "google_alertas", estimatedValue: undefined });
    expect(issues.map((i) => i.line)).toEqual([5, 5, 6]);
    expect(issues[2]!.message).toMatch(/nombre/);
  });

  it("drops a row with nobody to call", () => {
    const { rows, issues } = mapProspectRows(parseCsv("Contacto,Teléfono\nPedro Sin Datos,\nMarta,6000-0000"));
    expect(rows.map((r) => r.contactName)).toEqual(["Marta"]);
    expect(issues[0]!.message).toMatch(/no hay cómo contactarlo/);
  });

  it("refuses a file without the name columns and an empty file", () => {
    expect(mapProspectRows(parseCsv("foo,bar\n1,2")).issues[0]!.message).toMatch(/Empresa/);
    expect(mapProspectRows([]).issues[0]!.message).toMatch(/vacío/);
  });

  it("maps sources and caps the rows", () => {
    const sources = ["", "web", "Cámara de Comercio", "licitación PanamaCompra", "otra cosa", "evento"];
    const { rows } = mapProspectRows([["empresa", "fuente"], ...sources.map((s, i) => [`Empresa ${i}`, s])]);
    expect(rows.map((r) => r.prospectSource)).toEqual(["base_propia", "web", "directorio", "licitacion", "otro", "evento"]);
    const many = mapProspectRows([["empresa"], ...Array.from({ length: MAX_IMPORT_ROWS + 3 }, (_, i) => [`Empresa ${i}`])]);
    expect(many.rows).toHaveLength(MAX_IMPORT_ROWS);
    expect(many.issues[0]!.message).toMatch(/máximo/);
  });

  it("reads money in both notations", () => {
    const { rows } = mapProspectRows([["empresa", "valor"], ["Alfa", "1,250.75"], ["Beta", "2500"], ["Gama", "-"]]);
    expect(rows.map((r) => r.estimatedValue)).toEqual(["1250.75", "2500.00", undefined]);
  });
});

describe("dedupeKeys", () => {
  it("builds keys from phone, e-mail, RUC and the folded company name", () => {
    expect(dedupeKeys({ phone: "+50761124242", email: "Ana@Uno.com", ruc: "155 1 2", company: "Ferretería Uno, S.A." })).toEqual(["t:+50761124242", "e:ana@uno.com", "r:15512", "c:ferreteria uno"]);
    expect(dedupeKeys({ company: "Ferreteria UNO SA" })).toEqual(["c:ferreteria uno"]);
    expect(dedupeKeys({ company: "S.A." })).toEqual([]);
    expect(dedupeKeys({})).toEqual([]);
  });
});

describe("weekly scorecard", () => {
  const done = new Date("2026-12-02T15:00:00Z");
  it("counts touches, outcomes, created prospects and wins per person", () => {
    const rows = weeklyScores(
      [
        { ownerId: "v", ownerName: "Vendedora", kind: "llamada", outcome: "contesto", doneAt: done },
        { ownerId: "v", ownerName: null, kind: "llamada", outcome: "no_contesto", doneAt: done },
        { ownerId: "v", ownerName: null, kind: "linkedin", outcome: "interesado", doneAt: done },
        { ownerId: "v", ownerName: null, kind: "correo", outcome: "propuesta_enviada", doneAt: done },
        { ownerId: "v", ownerName: null, kind: "whatsapp", outcome: null, doneAt: done },
        { ownerId: "v", ownerName: null, kind: "visita", outcome: "diagnostico_hecho", doneAt: done },
        { ownerId: "v", ownerName: null, kind: "llamada", outcome: null, doneAt: null },
        { ownerId: "p", ownerName: null, kind: "reunion", outcome: "negociacion", doneAt: done },
      ],
      [{ createdBy: "s", createdByName: "Supervisora" }, { createdBy: "s" }, { createdBy: null }],
      [{ ownerId: "v" }, { ownerId: null }],
      { p: "Pablo" },
    );
    expect(rows.map((r) => r.ownerName)).toEqual(["Pablo", "Supervisora", "Vendedora"]);
    expect(rows[2]!.scores).toEqual({ llamadas: 2, linkedin: 1, correos: 1, whatsapp: 1, conversaciones: 2, diagnosticos: 1, propuestas: 1, prospectos: 0, ganados: 1 });
    expect(rows[1]!.scores.prospectos).toBe(2);
    expect(rows[0]!.scores.llamadas).toBe(0);
  });
  it("keeps the id when no name is ever known, and fills it in later", () => {
    const rows = weeklyScores(
      [
        { ownerId: "x", ownerName: null, kind: "llamada", outcome: null, doneAt: done },
        { ownerId: "x", ownerName: "Equis", kind: "llamada", outcome: null, doneAt: done },
        { ownerId: "y", ownerName: null, kind: "llamada", outcome: null, doneAt: done },
      ],
      [],
      [],
    );
    expect(rows.map((r) => r.ownerName)).toEqual(["Equis", "y"]);
  });
  it("progress against targets", () => {
    const [row] = weeklyScores([{ ownerId: "v", ownerName: "V", kind: "llamada", outcome: null, doneAt: done }], [], []);
    expect(progress(row!.scores, DEFAULT_WEEKLY_TARGETS["vendedora"])).toMatchObject({ llamadas: 1, linkedin: 0 });
    expect(progress(row!.scores, undefined)).toEqual({});
    expect(progress(row!.scores, { llamadas: 0 })).toEqual({});
  });
});

describe("isSpamReason", () => {
  it("matches the spam code with or without detail, nothing else", () => {
    expect(isSpamReason("spam")).toBe(true);
    expect(isSpamReason("spam: aviso de cuarentena")).toBe(true);
    expect(isSpamReason("SPAM")).toBe(true);
    expect(isSpamReason("no_responde")).toBe(false);
    expect(isSpamReason("otro: spammer conocido")).toBe(false);
    expect(isSpamReason(null)).toBe(false);
  });
});
