import { describe, expect, it } from "vitest";

import { type ClassificationResult, classify, normalize, subjectFrom } from "./classify.js";

type Kind = ClassificationResult["kind"];
type Priority = ClassificationResult["priority"];

/** §6.3, the 32 phrases (REQ-5); #4 and #5 are media-only and tested below. */
const PHRASES: [number, string, Kind, Priority][] = [
  [1, "No tenemos internet en la oficina, nadie puede trabajar", "incidente", "critica"],
  [2, "no tenemos internet, nadie puede trabajar", "incidente", "critica"],
  [3, "necesito crear un correo", "solicitud", "media"],
  [6, "La impresora no imprime", "incidente", "alta"],
  [7, "El servidor no responde", "incidente", "critica"],
  [8, "Mi computadora está muy lenta", "incidente", "alta"],
  [9, "Se cayó el sistema de facturación", "incidente", "alta"],
  [10, "Todos estamos sin internet", "incidente", "critica"],
  [11, "Creo que tengo un virus en la laptop", "incidente", "alta"],
  [12, "¿Pueden revisar el respaldo de anoche?", "mantenimiento", "media"],
  [13, "Quiero instalar Office en una computadora nueva", "solicitud", "media"],
  [14, "Cuando puedan, necesito configurar la impresora nueva", "solicitud", "baja"],
  [15, "No es urgente: actualizar Windows en recepción", "mantenimiento", "baja"],
  [16, "Error al abrir el correo", "incidente", "alta"],
  [17, "No puedo entrar a mi cuenta", "incidente", "alta"],
  [18, "Hola, buenos días", "solicitud", "media"],
  [19, "Necesitamos un usuario nuevo para Ana", "solicitud", "media"],
  [20, "La pantalla no enciende", "incidente", "alta"],
  [21, "Se apagó el servidor de archivos y nadie puede trabajar", "incidente", "critica"],
  [22, "COTIZAR 3 laptops", "solicitud", "media"],
  [23, "El wifi está caído en toda la oficina", "incidente", "critica"],
  [24, "La impresora falla pero no es urgente", "incidente", "baja"],
  [25, "El wifi se cae a cada rato", "incidente", "alta"],
  [26, "Ya no hay internet desde las 8", "incidente", "critica"],
  [27, "Todos los equipos se reiniciaron solos", "incidente", "critica"],
  [28, "Urgente: no puedo entrar al correo", "incidente", "critica"],
  [29, "Cuando puedan, actualicen Windows en la recepción", "mantenimiento", "baja"],
  [30, "El correo no llega", "incidente", "alta"],
  [31, "NO FUNCIONA NADA", "incidente", "alta"],
  [32, "Necesito acceso a la carpeta de contabilidad", "solicitud", "media"],
];

describe("classify (§6.3, REQ-5)", () => {
  it.each(PHRASES)("#%i %s", (_n, text, kind, priority) => {
    expect(classify({ text })).toMatchObject({ kind, priority });
  });

  it("#4 / #5 media without text → solicitud/media", () => {
    expect(classify({ mediaType: "image" })).toEqual({ kind: "solicitud", priority: "media", rule: "solicitud:media|prioridad:media" });
    expect(classify({ mediaType: "audio" })).toMatchObject({ kind: "solicitud", priority: "media" });
    expect(classify({ text: "   ", mediaType: "video" }).rule).toBe("solicitud:media|prioridad:media");
    expect(subjectFrom({ mediaType: "image" })).toBe("[imagen]");
    expect(subjectFrom({ mediaType: "audio" })).toBe("[audio]");
  });

  it("names the rule that decided", () => {
    expect(classify({ text: "No tenemos internet en la oficina, nadie puede trabajar" }).rule).toBe("incidente:internet_caido|prioridad:critica");
    expect(classify({ text: "Hola, buenos días" }).rule).toBe("solicitud:default|prioridad:media");
    expect(classify({ text: "¿Pueden revisar el respaldo de anoche?" }).rule).toBe("mantenimiento:mantenimiento|prioridad:media");
    expect(classify({ text: "necesito crear un correo" }).rule).toBe("solicitud:pedido|prioridad:media");
    expect(classify({ text: "La impresora no imprime" }).rule).toBe("incidente:no_funciona|prioridad:alta");
    expect(classify({}).rule).toBe("solicitud:default|prioridad:media");
  });

  it("media with a caption is classified by its text", () => {
    expect(classify({ text: "la impresora no imprime", mediaType: "image" })).toMatchObject({ kind: "incidente", priority: "alta" });
  });
});

describe("normalize", () => {
  it("strips accents, case, punctuation and extra spaces", () => {
    expect(normalize("  ¿Qué  PASÓ, Ñandú?\n¡Sí!  ")).toBe("que paso nandu si");
    expect(normalize("👍")).toBe("");
  });
});

describe("subjectFrom", () => {
  it("keeps the first non-empty line, collapsed, at most 80 chars", () => {
    const s = subjectFrom({ text: "a".repeat(100) });
    expect(s).toHaveLength(80);
    expect(s.endsWith("…")).toBe(true);
    expect(subjectFrom({ text: "x".repeat(80) })).toBe("x".repeat(80));
    expect(subjectFrom({ text: "\n\n  Hola   equipo \nsegunda línea" })).toBe("Hola equipo");
  });

  it("names media-only messages and empty ones", () => {
    expect(subjectFrom({ text: "  ", mediaType: "document" })).toBe("[documento]");
    expect(subjectFrom({ mediaType: "location" })).toBe("[ubicación]");
    expect(subjectFrom({ mediaType: "sticker" })).toBe("[sticker]");
    expect(subjectFrom({ mediaType: "video" })).toBe("[video]");
    expect(subjectFrom({ mediaType: "contacts" })).toBe("[adjunto]");
    expect(subjectFrom({})).toBe("(sin texto)");
  });
});
