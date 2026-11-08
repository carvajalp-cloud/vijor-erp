import "reflect-metadata";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { INestApplication } from "@nestjs/common";
import { DB, type Database, ENV, bootstrapService, loadEnv } from "@vijor/service-kit";
import { asc, like } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type OpsAlert, opsAlertTexts } from "../src/domain/ops-alerts.js";
import type { NotificacionesEnv } from "../src/infrastructure/adapters.js";
import * as schema from "../src/infrastructure/db/index.js";

/**
 * Phase 7 (CONTRACT §5.2, §21): `POST /api/v1/ops/alerts` — 503 without a configured secret, 401 without / with a wrong
 * Bearer (checked before the body), 202 with one row per internal recipient (`…:wa` / `…:email` dedupe keys), a repeat is
 * deduplicated, a resolved alert gets the resolved text, 25 alerts → 20 queued + 5 ignored. Shared dev database: the
 * service is stopped while this runs (ENV_NAME=test: no dispatcher); this run's rows (fingerprints `wp7<stamp>…`) are
 * deleted in afterAll. No event is emitted.
 */
process.env["SERVICE_NAME"] ??= "notificaciones";
process.env["ENV_NAME"] = "test";
process.env["AUTH_DISABLED"] = "true";
process.env["WHATSAPP_MODE"] = "simulated";
process.env["EMAIL_MODE"] = "simulated";
process.env["WHATSAPP_VERIFY_TOKEN"] = "test-verify";
process.env["NOTIF_INTERNAL_WHATSAPP"] = "50769990000";
process.env["NOTIF_INTERNAL_EMAIL"] = "soporte@vijor.test";
const SECRET = randomBytes(32).toString("hex");
process.env["OPS_ALERT_WEBHOOK_SECRET"] = SECRET;
delete process.env["WHATSAPP_APP_SECRET"];
delete process.env["REDIS_URL"];
process.env["DATABASE_URL"] ??= "postgresql://notificaciones:notificaciones_dev_password@localhost:5432/vijor_notificaciones";
process.env["NATS_URL"] ??= "nats://localhost:4222";

const FP = `wp7${Date.now().toString(36)}`;
const RB = "https://github.com/vijor/vijor-erp/blob/main/docs/runbooks/incident.md#vijorserviciocaido";

let app: INestApplication;
let db: Database<typeof schema>;
let env: NotificacionesEnv;

const startsAt = new Date(Date.now() - 10 * 60_000);
startsAt.setUTCMilliseconds(0);

function amAlert(fp: string, status: "firing" | "resolved", extra: { endsAt?: string; summary?: string } = {}) {
  return {
    status,
    labels: { alertname: "VijorServicioCaido", severity: "critical", service: "mesa", env: "test" },
    annotations: { summary: extra.summary ?? "El servicio mesa no responde.", runbook_url: RB },
    startsAt: startsAt.toISOString(),
    endsAt: extra.endsAt ?? "0001-01-01T00:00:00Z",
    generatorURL: "http://prometheus:9090/graph",
    fingerprint: fp,
  };
}
const webhook = (status: "firing" | "resolved", alerts: unknown[]) => ({
  receiver: "notificaciones",
  status,
  alerts,
  groupLabels: { alertname: "VijorServicioCaido" },
  commonLabels: { alertname: "VijorServicioCaido" },
  commonAnnotations: {},
  externalURL: "http://alertmanager:9093",
  version: "4",
  groupKey: "{}:{alertname=\"VijorServicioCaido\"}",
  truncatedAlerts: 0,
});

const post = (body: unknown, auth?: string) => {
  const r = request(app.getHttpServer()).post("/api/v1/ops/alerts").set("content-type", "application/json");
  return (auth === undefined ? r : r.set("authorization", auth)).send(body as object);
};
const rowsOf = (fp: string) => db.select().from(schema.messages).where(like(schema.messages.dedupeKey, `ops:${fp}:%`)).orderBy(asc(schema.messages.dedupeKey));

async function receivedCount(status: string): Promise<number> {
  const res = await request(app.getHttpServer()).get("/metrics").expect(200);
  const m = new RegExp(`^vijor_ops_alerts_received_total\\{status="${status}"\\} ([0-9.e+]+)$`, "m").exec(res.text);
  return m ? Number(m[1]) : Number.NaN;
}

beforeAll(async () => {
  const loaded = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env: loaded, openapi: { title: "test", description: "" }, listen: false });
  db = app.get<Database<typeof schema>>(DB);
  env = app.get<NotificacionesEnv>(ENV);
});

afterAll(async () => {
  if (db) await db.delete(schema.messages).where(like(schema.messages.dedupeKey, `ops:${FP}%`));
  await app?.close();
});

describe("POST /api/v1/ops/alerts (CONTRACT §5.2)", () => {
  it("503 alertas_no_configuradas when the secret is unset or shorter than 32 characters", async () => {
    const saved = env.OPS_ALERT_WEBHOOK_SECRET;
    try {
      env.OPS_ALERT_WEBHOOK_SECRET = undefined;
      const r = await post(webhook("firing", [amAlert(`${FP}x`, "firing")]), `Bearer ${SECRET}`).expect(503);
      expect(r.body).toMatchObject({ status: 503, detail: "Las alertas de operación no están configuradas.", errors: [{ code: "alertas_no_configuradas" }] });
      env.OPS_ALERT_WEBHOOK_SECRET = "corto";
      await post({}, "Bearer corto").expect(503);
    } finally {
      env.OPS_ALERT_WEBHOOK_SECRET = saved;
    }
    expect(await rowsOf(`${FP}x`)).toHaveLength(0);
  });

  it("401 no_autorizado without the header, with a wrong secret or another scheme — before the body is validated", async () => {
    const r = await post({}).expect(401);
    expect(r.body).toMatchObject({ status: 401, detail: "No autorizado.", errors: [{ code: "no_autorizado" }] });
    await post(webhook("firing", [amAlert(`${FP}x`, "firing")]), `Bearer ${"0".repeat(64)}`).expect(401);
    await post(webhook("firing", [amAlert(`${FP}x`, "firing")]), `Bearer ${SECRET}0`).expect(401);
    await post(webhook("firing", [amAlert(`${FP}x`, "firing")]), `Basic ${SECRET}`).expect(401);
    expect(await rowsOf(`${FP}x`)).toHaveLength(0);
  });

  it("400 for a body that is not an Alertmanager webhook (with the right secret)", async () => {
    await post({}, `Bearer ${SECRET}`).expect(400);
    await post({ ...webhook("firing", [amAlert(`${FP}x`, "firing")]), version: "3" }, `Bearer ${SECRET}`).expect(400);
  });

  it("202 firing → one row per internal recipient with the exact texts and the ':wa' / ':email' keys; no accountId", async () => {
    const fp = `${FP}a`;
    const before = await receivedCount("firing");
    const r = await post(webhook("firing", [amAlert(fp, "firing")]), `Bearer ${SECRET}`).expect(202);
    expect(r.body).toEqual({ queued: 1, deduplicated: 0, ignored: 0 });
    const rows = await rowsOf(fp);
    expect(rows.map((m) => m.dedupeKey)).toEqual([`ops:${fp}:firing:${startsAt.toISOString()}:0:email`, `ops:${fp}:firing:${startsAt.toISOString()}:0:wa`]);
    const alert: OpsAlert = { status: "firing", alertname: "VijorServicioCaido", severity: "critical", service: "mesa", summary: "El servicio mesa no responde.", runbookUrl: RB, startsAt, fingerprint: fp };
    const texts = opsAlertTexts(alert, "test");
    const [email, wa] = rows;
    expect(wa).toMatchObject({ channel: "whatsapp", toAddr: "50769990000", templateCode: "alerta_operacion", status: "queued", body: texts.whatsapp, correlation: {} });
    expect(email).toMatchObject({ channel: "email", toAddr: "soporte@vijor.test", templateCode: "alerta_operacion", status: "queued", subject: texts.emailSubject, body: texts.emailText, correlation: {} });
    expect(wa?.body).toContain("Alerta de operación (pruebas): El servicio mesa no responde. Empezó: ");
    expect(await receivedCount("firing")).toBe(before + 1);
  });

  it("the same alert again (Alertmanager retry) is deduplicated: nothing new is written", async () => {
    const fp = `${FP}a`;
    const r = await post(webhook("firing", [amAlert(fp, "firing")]), `Bearer ${SECRET}`).expect(202);
    expect(r.body).toEqual({ queued: 0, deduplicated: 1, ignored: 0 });
    expect(await rowsOf(fp)).toHaveLength(2);
  });

  it("resolved → alerta_operacion_resuelta with the duration; a repeat is deduplicated", async () => {
    const fp = `${FP}a`;
    const endsAt = new Date(startsAt.getTime() + 125 * 60_000).toISOString();
    const r = await post(webhook("resolved", [amAlert(fp, "resolved", { endsAt })]), `Bearer ${SECRET}`).expect(202);
    expect(r.body).toEqual({ queued: 1, deduplicated: 0, ignored: 0 });
    const resolved = (await rowsOf(fp)).filter((m) => m.templateCode === "alerta_operacion_resuelta");
    expect(resolved.map((m) => m.dedupeKey)).toEqual([`ops:${fp}:resolved:${startsAt.toISOString()}:email`, `ops:${fp}:resolved:${startsAt.toISOString()}:wa`]);
    expect(resolved.find((m) => m.channel === "whatsapp")?.body).toBe("Resuelta (pruebas): El servicio mesa no responde. Duró 2 h 5 min.");
    expect(resolved.find((m) => m.channel === "email")?.subject).toBe("[Vijor pruebas] Resuelta: El servicio mesa no responde.");
    const again = await post(webhook("resolved", [amAlert(fp, "resolved", { endsAt })]), `Bearer ${SECRET}`).expect(202);
    expect(again.body).toEqual({ queued: 0, deduplicated: 1, ignored: 0 });
  });

  it("T-OA11 the payloads captured from a real Alertmanager 0.28.1 (firing, then resolved) are accepted end to end", async () => {
    const fp = `${FP}c`;
    const load = (name: string) => {
      const p = JSON.parse(readFileSync(fileURLToPath(new URL(`../../../infra/grafana/prod/fixtures/${name}`, import.meta.url)), "utf8")) as {
        alerts: Array<{ fingerprint: string }>;
      };
      for (const a of p.alerts) a.fingerprint = fp; // this run's own key; everything else is the captured payload
      return p;
    };
    const firing = await post(load("alertmanager-webhook.captured.json"), `Bearer ${SECRET}`).expect(202);
    expect(firing.body).toEqual({ queued: 1, deduplicated: 0, ignored: 0 });
    const resolvedRes = await post(load("alertmanager-webhook-resolved.captured.json"), `Bearer ${SECRET}`).expect(202);
    expect(resolvedRes.body).toEqual({ queued: 1, deduplicated: 0, ignored: 0 });
    const rows = await rowsOf(fp);
    expect(rows).toHaveLength(4);
    expect(rows.filter((m) => m.templateCode === "alerta_operacion").map((m) => m.channel).sort()).toEqual(["email", "whatsapp"]);
    const wa = rows.find((m) => m.templateCode === "alerta_operacion_resuelta" && m.channel === "whatsapp");
    expect(wa?.body).toBe("Resuelta (pruebas): El servicio mesa no responde. Duró menos de 1 min.");
    expect(rows.find((m) => m.templateCode === "alerta_operacion" && m.channel === "whatsapp")?.body).toBe(
      "Alerta de operación (pruebas): El servicio mesa no responde. Empezó: 08/11/2026 06:21 (hora de Panamá). Qué hacer: https://example.com/runbooks/incident.md#vijorserviciocaido",
    );
  });

  it("25 alerts → 20 queued + 5 ignored; the last e-mail mentions the 5 left out", async () => {
    const alerts = Array.from({ length: 25 }, (_, i) => amAlert(`${FP}m${String(i).padStart(2, "0")}`, "firing", { summary: `Alerta de prueba ${i}.` }));
    const r = await post(webhook("firing", alerts), `Bearer ${SECRET}`).expect(202);
    expect(r.body).toEqual({ queued: 20, deduplicated: 0, ignored: 5 });
    const rows = await db.select().from(schema.messages).where(like(schema.messages.dedupeKey, `ops:${FP}m%`));
    expect(rows).toHaveLength(40);
    // m20–m24 are never written
    for (const i of [20, 21, 22, 23, 24]) expect(await rowsOf(`${FP}m${i}`)).toHaveLength(0);
    const last = rows.find((m) => m.channel === "email" && m.dedupeKey?.startsWith(`ops:${FP}m19:`));
    expect(last?.body.endsWith("\n\nY 5 alertas más en este grupo.")).toBe(true);
    const others = rows.filter((m) => m.channel === "email" && !m.dedupeKey?.startsWith(`ops:${FP}m19:`));
    expect(others).toHaveLength(19);
    for (const m of others) expect(m.body).not.toContain("alertas más");
  });
});
