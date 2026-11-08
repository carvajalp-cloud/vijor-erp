import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  OPS_ALERT_CODE,
  OPS_ALERT_RESOLVED_CODE,
  OPS_ALERT_TEMPLATES,
  type OpsAlert,
  alertmanagerWebhook,
  durationLabel,
  envLabel,
  opsAlertDedupeKey,
  opsAlertTemplateCode,
  opsAlertTexts,
  opsAlertVariables,
  panamaDateTime,
  severityLabel,
  toOpsAlerts,
} from "./ops-alerts.js";
import { TEMPLATES } from "./templates.js";

const URL_RB = "https://github.com/vijor/vijor-erp/blob/main/docs/runbooks/incident.md#vijorserviciocaido";
const START = new Date("2026-11-08T07:00:00Z");
const H = 60 * 60 * 1000;

const firing: OpsAlert = {
  status: "firing",
  alertname: "VijorServicioCaido",
  severity: "critical",
  service: "mesa",
  summary: "El servicio mesa no responde.",
  description: "Prometheus no puede leer /metrics de mesa.",
  runbookUrl: URL_RB,
  startsAt: START,
  fingerprint: "5f1c2a9b7d3e4c01",
};
const resolved: OpsAlert = { ...firing, status: "resolved", endsAt: new Date(START.getTime() + 2 * H + 5 * 60_000) };

const fixturePath = fileURLToPath(new URL("../../test/fixtures/alertmanager-webhook.json", import.meta.url));
const capturedPath = fileURLToPath(new URL("../../../../infra/grafana/prod/fixtures/alertmanager-webhook.captured.json", import.meta.url));
const capturedResolvedPath = fileURLToPath(new URL("../../../../infra/grafana/prod/fixtures/alertmanager-webhook-resolved.captured.json", import.meta.url));

function parseFixture(path: string) {
  const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  const payload = alertmanagerWebhook.parse(raw);
  return { raw, payload, alerts: toOpsAlerts(payload) };
}

describe("ops alerts (CONTRACT §13.2, §15)", () => {
  it("T-OA1 firing A1 mesa in prod: exact WhatsApp", () => {
    expect(opsAlertTexts(firing, "prod").whatsapp).toBe(
      `Alerta de operación (producción): El servicio mesa no responde. Empezó: 08/11/2026 02:00 (hora de Panamá). Qué hacer: ${URL_RB}`,
    );
  });

  it("T-OA2 without runbook the WhatsApp ends at '(hora de Panamá).'", () => {
    const t = opsAlertTexts({ ...firing, runbookUrl: undefined }, "prod");
    expect(t.whatsapp).toBe("Alerta de operación (producción): El servicio mesa no responde. Empezó: 08/11/2026 02:00 (hora de Panamá).");
    expect(t.emailText).not.toContain("Qué hacer");
  });

  it("T-OA3 resolved after 2 h 5 min", () => {
    expect(opsAlertTexts(resolved, "prod").whatsapp).toBe("Resuelta (producción): El servicio mesa no responde. Duró 2 h 5 min.");
  });

  it("T-OA4 e-mail subjects", () => {
    expect(opsAlertTexts(firing, "prod").emailSubject).toBe("[Vijor producción] Alerta: El servicio mesa no responde.");
    expect(opsAlertTexts(resolved, "prod").emailSubject).toBe("[Vijor producción] Resuelta: El servicio mesa no responde.");
  });

  it("T-OA5 a firing alert gets a new key per 4-hour bucket (+3 h → 0, +5 h → 1)", () => {
    const k3 = opsAlertDedupeKey(firing, new Date(START.getTime() + 3 * H));
    const k5 = opsAlertDedupeKey(firing, new Date(START.getTime() + 5 * H));
    expect(k3).toBe("ops:5f1c2a9b7d3e4c01:firing:2026-11-08T07:00:00.000Z:0");
    expect(k5).toBe("ops:5f1c2a9b7d3e4c01:firing:2026-11-08T07:00:00.000Z:1");
    expect(k3).not.toBe(k5);
    // a clock behind the alert start never yields a negative bucket
    expect(opsAlertDedupeKey(firing, new Date(START.getTime() - H))).toBe(k3);
  });

  it("T-OA6 a resolved alert has one key whenever it is sent", () => {
    const a = opsAlertDedupeKey(resolved, new Date(START.getTime() + 3 * H));
    expect(opsAlertDedupeKey(resolved, new Date(START.getTime() + 30 * H))).toBe(a);
    expect(a).toBe("ops:5f1c2a9b7d3e4c01:resolved:2026-11-08T07:00:00.000Z");
  });

  it("T-OA7 durationLabel", () => {
    expect(durationLabel(30_000)).toBe("menos de 1 min");
    expect(durationLabel(42 * 60_000)).toBe("42 min");
    expect(durationLabel(125 * 60_000)).toBe("2 h 5 min");
    expect(durationLabel(27 * H)).toBe("1 d 3 h");
    expect(durationLabel(2 * H)).toBe("2 h");
    expect(durationLabel(48 * H)).toBe("2 d");
    expect(durationLabel(-5_000)).toBe("menos de 1 min");
  });

  it("T-OA8 more = 3 → the e-mail ends with 'Y 3 alertas más en este grupo.'", () => {
    expect(opsAlertTexts(firing, "prod", 3).emailText.endsWith("\n\nY 3 alertas más en este grupo.")).toBe(true);
    expect(opsAlertTexts(resolved, "prod", 3).emailText.endsWith("Y 3 alertas más en este grupo.")).toBe(true);
    expect(opsAlertTexts(firing, "prod").emailText).not.toContain("alertas más");
    expect(opsAlertTexts(firing, "prod", 3).whatsapp).not.toContain("alertas más");
  });

  it("T-OA9 toOpsAlerts without summary uses the alertname; zero endsAt is no end", () => {
    const [a] = toOpsAlerts(
      alertmanagerWebhook.parse({
        version: "4",
        status: "firing",
        alerts: [{ status: "firing", labels: { alertname: "VijorDiscoLleno" }, startsAt: "2026-11-08T07:00:00Z", endsAt: "0001-01-01T00:00:00Z", fingerprint: "abc" }],
      }),
    );
    expect(a).toMatchObject({ alertname: "VijorDiscoLleno", summary: "VijorDiscoLleno", severity: "sin clasificar", endsAt: undefined, service: undefined, description: undefined, runbookUrl: undefined });
  });

  it("T-OA10 envLabel and severityLabel", () => {
    expect(envLabel("dev")).toBe("desarrollo");
    expect(envLabel("test")).toBe("pruebas");
    expect(envLabel("staging")).toBe("staging");
    expect(envLabel("prod")).toBe("producción");
    expect(severityLabel("critical")).toBe("crítica");
    expect(severityLabel("warning")).toBe("advertencia");
    expect(severityLabel("info")).toBe("info");
  });

  it("T-OA11 toOpsAlerts on the committed Alertmanager 0.28 webhook fixture (passthrough, one OpsAlert per alert)", () => {
    const { raw, payload, alerts } = parseFixture(fixturePath);
    for (const key of ["receiver", "status", "alerts", "groupLabels", "commonLabels", "commonAnnotations", "externalURL", "version", "groupKey", "truncatedAlerts"]) {
      expect(raw, key).toHaveProperty(key);
      expect(payload, key).toHaveProperty(key);
    }
    expect(alerts).toHaveLength(2);
    expect(alerts[0]).toMatchObject({ status: "firing", alertname: "VijorServicioCaido", severity: "critical", service: "mesa", summary: "El servicio mesa no responde.", runbookUrl: URL_RB, endsAt: undefined });
    expect(alerts[0]?.startsAt.toISOString()).toBe("2026-11-08T07:00:00.000Z");
    // nanosecond timestamps (as Alertmanager sends them) parse; missing summary → alertname
    expect(alerts[1]?.startsAt.toISOString()).toBe("2026-11-08T07:01:30.123Z");
    expect(alerts[1]?.summary).toBe("VijorServicioCaido");
    expect(opsAlertTexts(alerts[0] as OpsAlert, "prod").whatsapp).toBe(
      `Alerta de operación (producción): El servicio mesa no responde. Empezó: 08/11/2026 02:00 (hora de Panamá). Qué hacer: ${URL_RB}`,
    );
  });

  it("T-OA11b toOpsAlerts on the firing payload captured from a real Alertmanager 0.28.1 (obs lane)", () => {
    expect(existsSync(capturedPath), capturedPath).toBe(true);
    const { raw, payload, alerts } = parseFixture(capturedPath);
    // same key set as the committed fixture; the real values differ (child-route groupKey, empty generatorURL, no env label)
    expect(Object.keys(raw).sort()).toEqual(Object.keys(parseFixture(fixturePath).raw).sort());
    expect(payload).toMatchObject({ receiver: "notificaciones", status: "firing", groupKey: '{}/{}:{alertname="VijorServicioCaido", service="mesa"}', truncatedAlerts: 0 });
    expect(alerts).toHaveLength(payload.alerts.length);
    expect(alerts).toHaveLength(1);
    const [a] = alerts as [OpsAlert];
    expect(a).toMatchObject({
      status: "firing",
      alertname: "VijorServicioCaido",
      severity: "critical",
      service: "mesa",
      summary: "El servicio mesa no responde.",
      runbookUrl: "https://example.com/runbooks/incident.md#vijorserviciocaido",
      endsAt: undefined,
      fingerprint: "2ec21d6190467a4b",
    });
    // 9 fractional digits → milliseconds
    expect(a.startsAt.toISOString()).toBe("2026-11-08T11:21:40.693Z");
    const t = opsAlertTexts(a, "prod");
    expect(t.whatsapp).toBe(
      "Alerta de operación (producción): El servicio mesa no responde. Empezó: 08/11/2026 06:21 (hora de Panamá). Qué hacer: https://example.com/runbooks/incident.md#vijorserviciocaido",
    );
    expect(t.emailSubject).toBe("[Vijor producción] Alerta: El servicio mesa no responde.");
    for (const s of [t.whatsapp, t.emailSubject, t.emailText]) {
      expect(s).not.toContain("{{");
      expect(s).not.toContain("undefined");
    }
    expect(opsAlertDedupeKey(a, new Date(a.startsAt.getTime() + H))).toBe("ops:2ec21d6190467a4b:firing:2026-11-08T11:21:40.693Z:0");
  });

  it("T-OA11c toOpsAlerts on the resolved payload captured from the same Alertmanager (obs lane)", () => {
    expect(existsSync(capturedResolvedPath), capturedResolvedPath).toBe(true);
    const { payload, alerts } = parseFixture(capturedResolvedPath);
    expect(payload.status).toBe("resolved");
    expect(alerts).toHaveLength(1);
    const [a] = alerts as [OpsAlert];
    expect(a).toMatchObject({ status: "resolved", alertname: "VijorServicioCaido", service: "mesa", fingerprint: "2ec21d6190467a4b" });
    expect(a.endsAt?.toISOString()).toBe("2026-11-08T11:21:45.000Z");
    const t = opsAlertTexts(a, "prod");
    expect(t.whatsapp).toBe("Resuelta (producción): El servicio mesa no responde. Duró menos de 1 min.");
    expect(t.emailSubject).toBe("[Vijor producción] Resuelta: El servicio mesa no responde.");
    expect(t.emailText).not.toContain("undefined");
    // the resolved key is the firing alert's start, so the firing and resolved messages never collide
    expect(opsAlertDedupeKey(a, new Date(a.startsAt.getTime() + 30 * H))).toBe("ops:2ec21d6190467a4b:resolved:2026-11-08T11:21:40.693Z");
  });
});

describe("ops alert texts (CONTRACT §15)", () => {
  it("firing e-mail, exact text with detail and runbook", () => {
    expect(opsAlertTexts(firing, "prod").emailText).toBe(
      [
        "Hola:",
        "",
        "Se activó una alerta de operación en producción.",
        "",
        "Qué pasa: El servicio mesa no responde.",
        "Detalle: Prometheus no puede leer /metrics de mesa.",
        "Gravedad: crítica",
        "Empezó: 08/11/2026 02:00 (hora de Panamá)",
        "",
        `Qué hacer: ${URL_RB}`,
        "",
        "Este aviso lo envía el monitoreo de Vijor Networks. Cuando se resuelva, te avisamos.",
      ].join("\n"),
    );
  });

  it("firing e-mail without detail and runbook omits both lines", () => {
    expect(opsAlertTexts({ ...firing, description: undefined, runbookUrl: undefined, severity: "warning" }, "staging").emailText).toBe(
      [
        "Hola:",
        "",
        "Se activó una alerta de operación en staging.",
        "",
        "Qué pasa: El servicio mesa no responde.",
        "Gravedad: advertencia",
        "Empezó: 08/11/2026 02:00 (hora de Panamá)",
        "",
        "Este aviso lo envía el monitoreo de Vijor Networks. Cuando se resuelva, te avisamos.",
      ].join("\n"),
    );
  });

  it("resolved e-mail, exact text", () => {
    expect(opsAlertTexts(resolved, "prod").emailText).toBe(
      [
        "Hola:",
        "",
        "Se resolvió la alerta de operación en producción.",
        "",
        "Qué pasó: El servicio mesa no responde.",
        "Empezó: 08/11/2026 02:00 · Terminó: 08/11/2026 04:05 (hora de Panamá)",
        "Duró: 2 h 5 min",
        "",
        "No tienes que hacer nada más.",
      ].join("\n"),
    );
  });

  it("a resolved alert without endsAt counts as 'menos de 1 min'", () => {
    expect(opsAlertTexts({ ...resolved, endsAt: undefined }, "dev").whatsapp).toBe("Resuelta (desarrollo): El servicio mesa no responde. Duró menos de 1 min.");
  });

  it("panamaDateTime is UTC-5 with day rollover", () => {
    expect(panamaDateTime(new Date("2026-11-08T07:00:00Z"))).toBe("08/11/2026 02:00");
    expect(panamaDateTime(new Date("2026-01-01T03:09:00Z"))).toBe("31/12/2025 22:09");
  });

  it("templates: 2 codes × 2 channels, version 1, internal (no Meta template name), not part of the pinned TEMPLATES list", () => {
    expect(OPS_ALERT_TEMPLATES.map((t) => `${t.code}/${t.channel}`).sort()).toEqual([
      "alerta_operacion/email",
      "alerta_operacion/whatsapp",
      "alerta_operacion_resuelta/email",
      "alerta_operacion_resuelta/whatsapp",
    ]);
    for (const t of OPS_ALERT_TEMPLATES) {
      expect(t.version).toBe(1);
      expect(t.waTemplateName).toBeUndefined();
      if (t.channel === "email") expect(t.subject).toBeTruthy();
    }
    expect(TEMPLATES.some((t) => t.code === OPS_ALERT_CODE || t.code === OPS_ALERT_RESOLVED_CODE)).toBe(false);
    expect(opsAlertTemplateCode(firing)).toBe(OPS_ALERT_CODE);
    expect(opsAlertTemplateCode(resolved)).toBe(OPS_ALERT_RESOLVED_CODE);
    const vars = opsAlertVariables(firing, "prod", 0);
    expect(Object.values(vars).every((v) => typeof v === "string")).toBe(true);
    for (const t of OPS_ALERT_TEMPLATES) {
      for (const text of [opsAlertTexts(t.code === OPS_ALERT_CODE ? firing : resolved, "prod", 2).whatsapp]) {
        expect(text).not.toContain("{{");
        expect(text).not.toMatch(/usted/i);
      }
    }
  });

  it("the webhook schema refuses a wrong version, no alerts and more than 100 alerts", () => {
    const alert = { status: "firing", labels: {}, startsAt: "2026-11-08T07:00:00Z", fingerprint: "x" };
    expect(alertmanagerWebhook.safeParse({ version: "3", status: "firing", alerts: [alert] }).success).toBe(false);
    expect(alertmanagerWebhook.safeParse({ version: "4", status: "firing", alerts: [] }).success).toBe(false);
    expect(alertmanagerWebhook.safeParse({ version: "4", status: "firing", alerts: Array.from({ length: 101 }, () => alert) }).success).toBe(false);
    const ok = alertmanagerWebhook.safeParse({ version: "4", status: "firing", alerts: [alert] });
    expect(ok.success).toBe(true);
    expect(toOpsAlerts(ok.success ? ok.data : (undefined as never))[0]?.alertname).toBe("alerta");
  });

  it("an unparsable endsAt is no end", () => {
    const [a] = toOpsAlerts(
      alertmanagerWebhook.parse({ version: "4", status: "resolved", alerts: [{ status: "resolved", labels: { alertname: "X" }, startsAt: "2026-11-08T07:00:00Z", endsAt: "nunca", fingerprint: "y" }] }),
    );
    expect(a?.endsAt).toBeUndefined();
  });
});
