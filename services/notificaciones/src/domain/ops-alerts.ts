/**
 * Phase 7 (CONTRACT §5.2, §13.2, §15): operation alerts from Alertmanager → internal WhatsApp + e-mail.
 * Pure rules only: webhook shape, mapping to `OpsAlert`, dedupe keys, Spanish labels and the exact texts.
 * The two template codes are seeded by `OpsAlertsService` (they are kept out of `TEMPLATES`, whose earlier rows are pinned
 * by count and fingerprint in `templates.test.ts`); the texts below are rendered with the same `render()` the dispatcher uses.
 */
import { z } from "zod";

import { type TemplateDef, render } from "./templates.js";

export const OPS_ALERT_CODE = "alerta_operacion";
export const OPS_ALERT_RESOLVED_CODE = "alerta_operacion_resuelta";
/** At most this many alerts of one webhook request become messages (§5.2); the rest are counted as `ignored`. */
export const OPS_ALERTS_MAX_PER_REQUEST = 20;
/** Minimum length of `OPS_ALERT_WEBHOOK_SECRET`; shorter (or unset) → 503 `alertas_no_configuradas`. */
export const OPS_ALERT_SECRET_MIN_LENGTH = 32;
/** A firing alert re-notified by Alertmanager (`repeat_interval 4h`) gets a new message once per 4-hour bucket. */
export const OPS_ALERT_REPEAT_MS = 4 * 60 * 60 * 1000;

const amAlert = z.object({
  status: z.enum(["firing", "resolved"]),
  labels: z.record(z.string()), // alertname, severity, service?, env?
  annotations: z.record(z.string()).default({}), // summary, description, runbook_url
  startsAt: z.string().datetime({ offset: true }),
  endsAt: z.string().optional(), // "0001-01-01T00:00:00Z" while firing
  fingerprint: z.string().min(1).max(64),
});

/** Alertmanager webhook (version 4); extra top-level keys (receiver, groupKey, …) pass through. */
export const alertmanagerWebhook = z
  .object({ version: z.literal("4"), status: z.enum(["firing", "resolved"]), alerts: z.array(amAlert).min(1).max(100) })
  .passthrough();
export type AlertmanagerWebhook = z.infer<typeof alertmanagerWebhook>;

export type OpsEnvName = "dev" | "test" | "staging" | "prod";

export interface OpsAlert {
  status: "firing" | "resolved";
  alertname: string;
  severity: string;
  service?: string | undefined;
  summary: string;
  description?: string | undefined;
  runbookUrl?: string | undefined;
  startsAt: Date;
  endsAt?: Date | undefined;
  fingerprint: string;
}

const nonEmpty = (v: string | undefined): string | undefined => {
  const t = v?.trim();
  return t ? t : undefined;
};

/** Alertmanager may send nanoseconds ("…:30.123456789Z"): keep milliseconds so every runtime parses it. */
function parseTime(value: string): Date {
  return new Date(value.replace(/(\.\d{3})\d+/, "$1"));
}

/** `endsAt` of a firing alert is Alertmanager's zero time ("0001-01-01T00:00:00Z"): no end. An unparsable value too. */
function endOf(value: string | undefined): Date | undefined {
  if (!value || value.startsWith("0001-")) return undefined;
  const d = parseTime(value);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

/** One `OpsAlert` per webhook alert, in order. `summary` falls back to `alertname`. */
export function toOpsAlerts(payload: AlertmanagerWebhook): OpsAlert[] {
  return payload.alerts.map((a) => {
    const alertname = nonEmpty(a.labels["alertname"]) ?? "alerta";
    return {
      status: a.status,
      alertname,
      severity: nonEmpty(a.labels["severity"]) ?? "sin clasificar",
      service: nonEmpty(a.labels["service"]),
      summary: nonEmpty(a.annotations["summary"]) ?? alertname,
      description: nonEmpty(a.annotations["description"]),
      runbookUrl: nonEmpty(a.annotations["runbook_url"]),
      startsAt: parseTime(a.startsAt),
      endsAt: endOf(a.endsAt),
      fingerprint: a.fingerprint,
    };
  });
}

/**
 * Business key of the message (the channel suffix `:wa` / `:email` is added per row):
 * firing → one per alert start and 4-hour bucket since it started; resolved → one per alert start.
 */
export function opsAlertDedupeKey(a: OpsAlert, now: Date): string {
  const start = a.startsAt.toISOString();
  if (a.status === "resolved") return `ops:${a.fingerprint}:resolved:${start}`;
  const bucket = Math.max(0, Math.floor((now.getTime() - a.startsAt.getTime()) / OPS_ALERT_REPEAT_MS));
  return `ops:${a.fingerprint}:firing:${start}:${bucket}`;
}

export function envLabel(envName: OpsEnvName): string {
  switch (envName) {
    case "dev":
      return "desarrollo";
    case "test":
      return "pruebas";
    case "staging":
      return "staging";
    case "prod":
      return "producción";
  }
}

export function severityLabel(s: string): string {
  if (s === "critical") return "crítica";
  if (s === "warning") return "advertencia";
  return s;
}

/** "menos de 1 min" · "42 min" · "2 h 5 min" · "1 d 3 h" (whole minutes, rounded down; a negative span is 0). */
export function durationLabel(ms: number): string {
  const totalMin = Math.floor(Math.max(0, ms) / 60_000);
  if (totalMin < 1) return "menos de 1 min";
  if (totalMin < 60) return `${totalMin} min`;
  const totalH = Math.floor(totalMin / 60);
  if (totalH < 24) {
    const m = totalMin % 60;
    return m ? `${totalH} h ${m} min` : `${totalH} h`;
  }
  const d = Math.floor(totalH / 24);
  const h = totalH % 24;
  return h ? `${d} d ${h} h` : `${d} d`;
}

const PANAMA_OFFSET_MS = -5 * 60 * 60 * 1000; // UTC-5 all year (no daylight saving)
const pad = (n: number) => String(n).padStart(2, "0");

/** Panamá wall clock "dd/mm/aaaa HH:MM" (24 h), e.g. "08/11/2026 02:00". */
export function panamaDateTime(d: Date): string {
  const p = new Date(d.getTime() + PANAMA_OFFSET_MS);
  return `${pad(p.getUTCDate())}/${pad(p.getUTCMonth() + 1)}/${p.getUTCFullYear()} ${pad(p.getUTCHours())}:${pad(p.getUTCMinutes())}`;
}

/**
 * The four seeded rows (version 1, internal, no Meta template name). Optional parts of §15 are whole-segment variables
 * (`queHacer`, `detalleLinea`, `queHacerLinea`, `masLinea`) that are empty when the data is absent, so an edited template
 * in the ERP keeps working.
 */
export const OPS_ALERT_TEMPLATES: TemplateDef[] = [
  {
    code: OPS_ALERT_CODE,
    channel: "whatsapp",
    version: 1,
    body: "Alerta de operación ({{entorno}}): {{resumen}} Empezó: {{inicio}} (hora de Panamá).{{queHacer}}",
  },
  {
    code: OPS_ALERT_CODE,
    channel: "email",
    version: 1,
    subject: "[Vijor {{entorno}}] Alerta: {{resumen}}",
    body:
      "Hola:\n\nSe activó una alerta de operación en {{entorno}}.\n\nQué pasa: {{resumen}}\n{{detalleLinea}}Gravedad: {{gravedad}}\nEmpezó: {{inicio}} (hora de Panamá)\n\n" +
      "{{queHacerLinea}}Este aviso lo envía el monitoreo de Vijor Networks. Cuando se resuelva, te avisamos.{{masLinea}}",
  },
  {
    code: OPS_ALERT_RESOLVED_CODE,
    channel: "whatsapp",
    version: 1,
    body: "Resuelta ({{entorno}}): {{resumen}} Duró {{duracion}}.",
  },
  {
    code: OPS_ALERT_RESOLVED_CODE,
    channel: "email",
    version: 1,
    subject: "[Vijor {{entorno}}] Resuelta: {{resumen}}",
    body:
      "Hola:\n\nSe resolvió la alerta de operación en {{entorno}}.\n\nQué pasó: {{resumen}}\nEmpezó: {{inicio}} · Terminó: {{fin}} (hora de Panamá)\nDuró: {{duracion}}\n\n" +
      "No tienes que hacer nada más.{{masLinea}}",
  },
];

/** Template code of an alert. */
export function opsAlertTemplateCode(a: OpsAlert): string {
  return a.status === "resolved" ? OPS_ALERT_RESOLVED_CODE : OPS_ALERT_CODE;
}

/**
 * Variables of both channels. A resolved alert without `endsAt` is treated as ending when it started ("menos de 1 min");
 * `more` > 0 adds "Y {n} alertas más en este grupo." as the last line of the e-mail.
 */
export function opsAlertVariables(a: OpsAlert, envName: OpsEnvName, more = 0): Record<string, string> {
  const end = a.endsAt ?? a.startsAt;
  return {
    entorno: envLabel(envName),
    resumen: a.summary,
    gravedad: severityLabel(a.severity),
    inicio: panamaDateTime(a.startsAt),
    fin: panamaDateTime(end),
    duracion: durationLabel(end.getTime() - a.startsAt.getTime()),
    queHacer: a.runbookUrl ? ` Qué hacer: ${a.runbookUrl}` : "",
    queHacerLinea: a.runbookUrl ? `Qué hacer: ${a.runbookUrl}\n\n` : "",
    detalleLinea: a.description ? `Detalle: ${a.description}\n` : "",
    masLinea: more > 0 ? `\n\nY ${more} alertas más en este grupo.` : "",
  };
}

function templateOf(code: string, channel: "whatsapp" | "email"): TemplateDef {
  const t = OPS_ALERT_TEMPLATES.find((x) => x.code === code && x.channel === channel);
  /* c8 ignore next */
  if (!t) throw new Error(`missing ${code}/${channel}`);
  return t;
}

/** The exact texts of §15 for one alert (what the seeded templates render to). */
export function opsAlertTexts(a: OpsAlert, envName: OpsEnvName, more?: number): { whatsapp: string; emailSubject: string; emailText: string } {
  const code = opsAlertTemplateCode(a);
  const vars = opsAlertVariables(a, envName, more ?? 0);
  const email = templateOf(code, "email");
  return {
    whatsapp: render(templateOf(code, "whatsapp").body, vars),
    emailSubject: render(email.subject ?? "", vars),
    emailText: render(email.body, vars),
  };
}
