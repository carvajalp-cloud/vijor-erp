import type { SequenceStep, SequenceTrigger } from "./sequence.js";

/**
 * Texts a person reads (CONTRACT §12.1, §14), verbatim, Spanish of Panamá with "tú". Footers and the preferences
 * page are lawyer item L5 ("pendiente revisión de abogado"). The seeded sequences are data inserted by the app
 * lane (`src/application/sequences.seed.ts`, `version: 1`, `active false`).
 */
export const FOOTER_WHATSAPP = "\n\nSi no quieres recibir más mensajes como este, responde BAJA.";
export const FOOTER_EMAIL_SEGUIMIENTO =
  "\n\n—\nTe escribimos porque nos pediste información sobre nuestros servicios. Si no quieres recibir más correos como este, entra aquí: {{bajaUrl}}\nVijor Networks, S.A.";
export const FOOTER_EMAIL_PROMOCIONAL =
  "\n\n—\nTe escribimos porque aceptaste recibir novedades de Vijor Networks. Si no quieres recibir más correos como este, entra aquí: {{bajaUrl}}\nVijor Networks, S.A.";

/** `GET /status.sendWindow` (§5.2). */
export const SEND_WINDOW_LABEL = "L–V 8:00–18:00, S 8:00–12:00, sin domingos ni feriados";

export interface SeededSequence {
  code: string;
  name: string;
  trigger: SequenceTrigger;
  maxDays: number;
  version: 1;
  steps: SequenceStep[];
}

export const SEEDED_SEQUENCES: readonly SeededSequence[] = [
  {
    code: "seguimiento_lead_nuevo",
    name: "Seguimiento de solicitudes nuevas",
    trigger: "lead_nuevo",
    maxDays: 10,
    version: 1,
    steps: [
      {
        ordinal: 1,
        delayHours: 24,
        channel: "preferido",
        body: "Hola, {{nombre}}: soy del equipo de Vijor Networks. Recibimos tu solicitud y queremos ayudarte. ¿Te viene bien que te llamemos hoy o mañana? Respóndenos por aquí con el horario que prefieras.",
        subject: "Recibimos tu solicitud — Vijor Networks",
        emailBody:
          "Hola, {{nombre}}:\n\nRecibimos tu solicitud y queremos ayudarte. ¿Te viene bien que te llamemos hoy o mañana? Responde este correo con el horario que prefieras y un número de contacto.\n\nEquipo de Vijor Networks",
      },
      {
        ordinal: 2,
        delayHours: 72,
        channel: "preferido",
        body: "Hola, {{nombre}}: seguimos a la orden con tu solicitud. Si quieres, te enviamos una cotización o coordinamos una visita a tu oficina. Solo responde este mensaje.",
        subject: "¿Seguimos con tu solicitud? — Vijor Networks",
        emailBody:
          "Hola, {{nombre}}:\n\nSeguimos a la orden con tu solicitud. Si quieres, te enviamos una cotización o coordinamos una visita a tu oficina. Solo responde este correo.\n\nEquipo de Vijor Networks",
      },
    ],
  },
  {
    code: "recordatorio_cotizacion",
    name: "Recordatorio de cotización",
    trigger: "cotizacion_enviada",
    maxDays: 30,
    version: 1,
    steps: [
      {
        ordinal: 1,
        delayHours: 48,
        channel: "preferido",
        body: "Hola, {{nombre}}: ¿pudiste revisar la cotización {{cotizacion}}? Puedes verla y aceptarla aquí: {{enlace}}. Si tienes preguntas, respóndenos por aquí y te ayudamos.",
        subject: "Tu cotización {{cotizacion}} — Vijor Networks",
        emailBody:
          "Hola, {{nombre}}:\n\n¿Pudiste revisar la cotización {{cotizacion}}? Puedes verla y aceptarla aquí: {{enlace}}\n\nSi tienes preguntas, responde este correo y te ayudamos.\n\nEquipo de Vijor Networks",
      },
      {
        ordinal: 2,
        delayHours: 120,
        channel: "preferido",
        body: "Hola, {{nombre}}: tu cotización {{cotizacion}} vence el {{vence}}. Si quieres ajustar algo, respóndenos por aquí. Puedes verla aquí: {{enlace}}",
        subject: "Tu cotización {{cotizacion}} vence el {{vence}}",
        emailBody:
          "Hola, {{nombre}}:\n\nTu cotización {{cotizacion}} vence el {{vence}}. Si quieres ajustar algo, responde este correo.\n\nPuedes verla aquí: {{enlace}}\n\nEquipo de Vijor Networks",
      },
    ],
  },
];

/** §14: words that suggest a promise; one list for the contract and WORKPACKAGES. */
export const PROMISE_WORDS: readonly string[] = ["sin costo", "gratis", "2 horas", "garantía", "ilimitado", "precio", "$"];

/** NFD, diacritics removed, lower case. */
export function foldText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** True when the folded text contains the folded word (a word must start at a word boundary; "$" anywhere). */
export function containsPromiseWord(text: string, word: string): boolean {
  const t = foldText(text);
  const w = foldText(word);
  if (!/^[a-z0-9]/.test(w)) return t.includes(w);
  return new RegExp(`(^|[^a-z0-9])${escapeRe(w)}`).test(t);
}

/** "El texto dice «<palabra>». Revisa que el sitio ya lo muestre." for each promise word found (warning only). */
export function promiseWordWarnings(text: string): string[] {
  return PROMISE_WORDS.filter((w) => containsPromiseWord(text, w)).map((w) => `El texto dice «${w}». Revisa que el sitio ya lo muestre.`);
}
