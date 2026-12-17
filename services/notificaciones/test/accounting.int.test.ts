import "reflect-metadata";

import type { INestApplication } from "@nestjs/common";
import { AsientoPendiente, PeriodoCerrado, PeriodoReabierto } from "@vijor/events";
import { DB, type Database, ENV, EventBus, LOGGER, type Logger, bootstrapService, loadEnv, outbox } from "@vijor/service-kit";
import { and, eq, gte, inArray, isNull } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AccountingNotifier, CONTABILIDAD_EVENTS_SINCE } from "../src/application/accounting.notifier.js";
import type { EventMeta } from "../src/application/event-meta.js";
import { type NotifTx, NotifyService } from "../src/application/notify.service.js";
import type { NotificacionesEnv } from "../src/infrastructure/adapters.js";
import * as schema from "../src/infrastructure/db/index.js";

/**
 * CONTRACT D4, D10, D11, O8, §12.2, §17.2 (notificaciones): the three contabilidad messages — internal staff channels
 * (`queueInternal`, no accountId) plus the accountant's e-mail copy (`NOTIF_ACCOUNTANT_EMAIL`; unset → skipped with a
 * warn) — with the exact texts, business dedupe keys and the replay cutover. Only `2001-xx` periods are used.
 */
const INTERNAL_WA = "50769990000";
const INTERNAL_EMAIL = "soporte@vijor.test";
const ACCOUNTANT = "contador@vijor.test";
const ERP = "http://localhost:3101";

process.env["SERVICE_NAME"] ??= "notificaciones";
process.env["ENV_NAME"] = "test";
process.env["AUTH_DISABLED"] = "true";
process.env["WHATSAPP_MODE"] = "simulated";
process.env["EMAIL_MODE"] = "simulated";
process.env["WHATSAPP_VERIFY_TOKEN"] = "test-verify";
process.env["NOTIF_INTERNAL_WHATSAPP"] = INTERNAL_WA;
process.env["NOTIF_INTERNAL_EMAIL"] = INTERNAL_EMAIL;
process.env["NOTIF_ACCOUNTANT_EMAIL"] = ACCOUNTANT;
process.env["ERP_URL"] = ERP;
delete process.env["WHATSAPP_APP_SECRET"];
delete process.env["REDIS_URL"];
process.env["DATABASE_URL"] ??= "postgresql://notificaciones:notificaciones_dev_password@localhost:5432/vijor_notificaciones";
process.env["NATS_URL"] ??= "nats://localhost:4222";

const testStart = new Date();
const RUN = Number(String(Date.now()).slice(-6)) || 1;

let app: INestApplication;
let db: Database<typeof schema>;
let notify: NotifyService;
let accounting: AccountingNotifier;
const dedupeKeys: string[] = [];

const meta = (occurredAt = new Date().toISOString()): EventMeta => ({ correlationId: uuidv7(), causationId: uuidv7(), occurredAt });
const inTx = <T>(fn: (t: NotifTx) => Promise<T>): Promise<T> => notify.inTransaction(fn);
const usd = (amount: string) => ({ amount, currency: "USD" as const });

async function byKey(...keys: string[]) {
  dedupeKeys.push(...keys);
  return db.select().from(schema.messages).where(inArray(schema.messages.dedupeKey, keys));
}

function pending(over: Record<string, unknown> = {}) {
  return AsientoPendiente.payload.parse({
    sourceDocumentId: uuidv7(),
    businessKey: `factura:${uuidv7()}`,
    kind: "factura",
    documentNumber: "FAC-2001-000123",
    documentDate: "2001-11-20",
    code: "rol_sin_cuenta",
    missingRoles: ["nc_garantia", "itbms_por_pagar"],
    detail: "TEST rol sin cuenta",
    at: new Date().toISOString(),
    ...over,
  });
}

beforeAll(async () => {
  const baseEnv = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env: baseEnv, openapi: { title: "test", description: "" }, listen: false });
  db = app.get<Database<typeof schema>>(DB);
  notify = app.get(NotifyService);
  accounting = app.get(AccountingNotifier);
});

afterAll(async () => {
  if (db) {
    if (dedupeKeys.length > 0) await db.delete(schema.messages).where(inArray(schema.messages.dedupeKey, dedupeKeys));
    await db.update(outbox).set({ publishedAt: new Date() }).where(and(isNull(outbox.publishedAt), gte(outbox.occurredAt, testStart)));
  }
  await app?.close();
});

describe("contabilidad messages (CONTRACT §12.2)", () => {
  it("A0 subscribes the three contabilidad subjects (durable notificaciones-on-contabilidad) and writes the cutover", async () => {
    const subjects = [...app.get(EventBus).subjects].filter((s) => s.startsWith("contabilidad."));
    expect(subjects.sort()).toEqual(["contabilidad.asiento.pendiente.v1", "contabilidad.aviso.operacion.v1", "contabilidad.periodo.cerrado.v1", "contabilidad.periodo.reabierto.v1"]);
    const [row] = await db.select().from(schema.settings).where(eq(schema.settings.key, CONTABILIDAD_EVENTS_SINCE));
    expect(typeof row?.value).toBe("string");
  });

  it("A1 asiento.pendiente (rol_sin_cuenta) → internal WhatsApp + e-mail and the accountant's e-mail, exact texts, no accountId; a replay adds nothing", async () => {
    const p = pending();
    await inTx((t) => accounting.onPendingEntry(t, p, meta()));
    await inTx((t) => accounting.onPendingEntry(t, p, meta()));
    const base = `contabilidad_asiento_pendiente:${p.sourceDocumentId}`;
    const rows = await byKey(`${base}:whatsapp`, `${base}:email`, `${base}:contador`);
    expect(rows).toHaveLength(3);
    const link = `${ERP}/contabilidad?tab=pendientes`;
    const reason = "falta asignar una cuenta a: Notas de crédito por garantía, ITBMS de ventas";
    const wa = rows.find((r) => r.dedupeKey === `${base}:whatsapp`);
    expect(wa).toMatchObject({ channel: "whatsapp", toAddr: INTERNAL_WA, templateCode: "contabilidad_asiento_pendiente", correlation: {} });
    expect(wa?.body).toBe(`Contabilidad — Factura FAC-2001-000123 sin asiento: ${reason}. Revísalo en el ERP: ${link}`);
    const body = `Factura FAC-2001-000123 del 20 de noviembre de 2001 quedó sin asiento contable.\n\nMotivo: ${reason}\n\nRevísalo en el ERP: ${link}\n\nVijor Networks`;
    for (const [key, to] of [
      [`${base}:email`, INTERNAL_EMAIL],
      [`${base}:contador`, ACCOUNTANT],
    ] as const) {
      const mail = rows.find((r) => r.dedupeKey === key);
      expect(mail, key).toMatchObject({ channel: "email", toAddr: to, subject: "Asiento pendiente: Factura FAC-2001-000123", body, correlation: {} });
    }
  });

  it("A2 the other reasons: payment of an unknown invoice (factura_desconocida, \"Pago de\"), refund, credit note", async () => {
    const cases = [
      { kind: "pago", code: "factura_desconocida", label: "Pago de", reason: "no encontramos la factura de este documento" },
      { kind: "reembolso", code: "datos_invalidos", label: "Reembolso de", reason: "los montos del documento no coinciden entre sí" },
      { kind: "nota_credito", code: "descuadre", label: "Nota de crédito", reason: "el asiento no cuadra" },
      { kind: "factura", code: "documento_simulado", label: "Factura", reason: "es un documento de prueba y este ambiente es producción" },
    ] as const;
    for (const c of cases) {
      const p = pending({ kind: c.kind, code: c.code, missingRoles: undefined, documentNumber: "FAC-2001-000124" });
      await inTx((t) => accounting.onPendingEntry(t, p, meta()));
      const [wa] = await byKey(`contabilidad_asiento_pendiente:${p.sourceDocumentId}:whatsapp`);
      expect(wa?.body, c.code).toBe(`Contabilidad — ${c.label} FAC-2001-000124 sin asiento: ${c.reason}. Revísalo en el ERP: ${ERP}/contabilidad?tab=pendientes`);
      dedupeKeys.push(`contabilidad_asiento_pendiente:${p.sourceDocumentId}:email`, `contabilidad_asiento_pendiente:${p.sourceDocumentId}:contador`);
    }
    // no document number → the business key
    const q = pending({ documentNumber: undefined, code: "descuadre", missingRoles: undefined });
    await inTx((t) => accounting.onPendingEntry(t, q, meta()));
    const [mail] = await byKey(`contabilidad_asiento_pendiente:${q.sourceDocumentId}:email`);
    expect(mail?.subject).toBe(`Asiento pendiente: Factura ${q.businessKey}`);
    dedupeKeys.push(`contabilidad_asiento_pendiente:${q.sourceDocumentId}:whatsapp`, `contabilidad_asiento_pendiente:${q.sourceDocumentId}:contador`);
  });

  it("A3 periodo.cerrado → e-mail only, to the accountant and the internal mailbox, exact text with thousands separators; a replay adds nothing", async () => {
    const p = PeriodoCerrado.payload.parse({
      period: "2001-03",
      closedAt: new Date().toISOString(),
      closedBy: { sub: "test-contador", name: "Contador Prueba" },
      entries: 42,
      debit: usd("12345.60"),
      credit: usd("12345.60"),
      closeCount: RUN,
    });
    await inTx((t) => accounting.onPeriodClosed(t, p, meta()));
    await inTx((t) => accounting.onPeriodClosed(t, p, meta()));
    const base = `contabilidad_periodo_cerrado:2001-03:${RUN}`;
    const rows = await byKey(`${base}:contador`, `${base}:interno`);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.toAddr).sort()).toEqual([ACCOUNTANT, INTERNAL_EMAIL].sort());
    for (const r of rows) {
      expect(r).toMatchObject({ channel: "email", templateCode: "contabilidad_periodo_cerrado", subject: "Cierre contable de marzo de 2001 — Vijor Networks", correlation: {} });
      expect(r.body).toBe(
        `Hola:\n\nCerramos el período contable de marzo de 2001: 42 asientos, débitos $12,345.60 y créditos $12,345.60.\n\nYa puedes descargar el diario, el balance de comprobación, el mayor y el resumen de ITBMS en el ERP: ${ERP}/contabilidad?tab=exportar&periodo=2001-03\n\nLo que llegue después se registra en el siguiente período abierto.\n\nVijor Networks`,
      );
    }
    // no WhatsApp for a close
    expect(await byKey(`${base}:whatsapp`)).toHaveLength(0);
  });

  it("A4 periodo.reabierto → internal WhatsApp + e-mail and the accountant's e-mail, exact texts", async () => {
    const reopenedAt = new Date().toISOString();
    const p = PeriodoReabierto.payload.parse({ period: "2001-03", reopenedAt, reopenedBy: { sub: "test-admin", name: "Admin Vijor" }, reason: "Falta registrar una factura del proveedor" });
    await inTx((t) => accounting.onPeriodReopened(t, p, meta()));
    await inTx((t) => accounting.onPeriodReopened(t, p, meta()));
    const base = `contabilidad_periodo_reabierto:2001-03:${reopenedAt}`;
    const rows = await byKey(`${base}:whatsapp`, `${base}:email`, `${base}:contador`);
    expect(rows).toHaveLength(3);
    const link = `${ERP}/contabilidad?tab=periodos`;
    expect(rows.find((r) => r.channel === "whatsapp")?.body).toBe(`Contabilidad — Admin Vijor reabrió el período marzo de 2001. Motivo: Falta registrar una factura del proveedor. ${link}`);
    for (const r of rows.filter((x) => x.channel === "email")) {
      expect(r.subject).toBe("Período marzo de 2001 reabierto — Vijor Networks");
      expect(r.body).toBe(
        `Admin Vijor reabrió el período contable de marzo de 2001.\n\nMotivo: Falta registrar una factura del proveedor\n\nLos archivos que descargaste de ese mes pueden cambiar cuando se vuelva a cerrar. Revísalo en el ERP: ${link}\n\nVijor Networks`,
      );
    }
    expect(rows.find((r) => r.dedupeKey === `${base}:contador`)?.toAddr).toBe(ACCOUNTANT);
    // without a display name the subject of the token is shown
    const q = PeriodoReabierto.payload.parse({ period: "2001-04", reopenedAt, reopenedBy: { sub: "admin-sub" }, reason: "Reapertura de prueba del período" });
    await inTx((t) => accounting.onPeriodReopened(t, q, meta()));
    const [wa] = await byKey(`contabilidad_periodo_reabierto:2001-04:${reopenedAt}:whatsapp`);
    expect(wa?.body.startsWith("Contabilidad — admin-sub reabrió el período abril de 2001.")).toBe(true);
    dedupeKeys.push(`contabilidad_periodo_reabierto:2001-04:${reopenedAt}:email`, `contabilidad_periodo_reabierto:2001-04:${reopenedAt}:contador`);
  });

  it("A5 NOTIF_ACCOUNTANT_EMAIL unset → the accountant copy is skipped with a warn; the internal copy still goes", async () => {
    const env = app.get<NotificacionesEnv>(ENV);
    const warns: unknown[] = [];
    const base = app.get<Logger>(LOGGER);
    const log = { ...base, warn: (...args: unknown[]) => void warns.push(args), info: () => undefined, debug: () => undefined } as unknown as Logger;
    const noAccountant = new AccountingNotifier(notify, { ...env, NOTIF_ACCOUNTANT_EMAIL: undefined }, log);
    const p = pending();
    await inTx((t) => noAccountant.onPendingEntry(t, p, meta()));
    const k = `contabilidad_asiento_pendiente:${p.sourceDocumentId}`;
    expect((await byKey(`${k}:whatsapp`, `${k}:email`)).map((r) => r.channel).sort()).toEqual(["email", "whatsapp"]);
    expect(await byKey(`${k}:contador`)).toHaveLength(0);
    expect(JSON.stringify(warns)).toContain("NOTIF_ACCOUNTANT_EMAIL not configured");
  });

  it("A6 events older than the contabilidad cutover send nothing", async () => {
    const p = pending();
    await inTx((t) => accounting.onPendingEntry(t, p, meta("2020-01-01T00:00:00.000Z")));
    const k = `contabilidad_asiento_pendiente:${p.sourceDocumentId}`;
    expect(await byKey(`${k}:whatsapp`, `${k}:email`, `${k}:contador`)).toHaveLength(0);
    const c = PeriodoCerrado.payload.parse({ period: "2001-05", closedAt: new Date().toISOString(), closedBy: { sub: "x" }, entries: 1, debit: usd("1.00"), credit: usd("1.00"), closeCount: RUN });
    await inTx((t) => accounting.onPeriodClosed(t, c, meta("2020-01-01T00:00:00.000Z")));
    expect(await byKey(`contabilidad_periodo_cerrado:2001-05:${RUN}:contador`, `contabilidad_periodo_cerrado:2001-05:${RUN}:interno`)).toHaveLength(0);
  });
});
