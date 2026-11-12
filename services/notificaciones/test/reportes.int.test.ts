import "reflect-metadata";

import type { INestApplication } from "@nestjs/common";
import { ReporteMensualFallido, ReporteMensualGenerado } from "@vijor/events";
import { DB, type Database, EventBus, bootstrapService, loadEnv, outbox } from "@vijor/service-kit";
import { and, eq, gte, inArray, isNull, or, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { EventMeta } from "../src/application/event-meta.js";
import { type NotifTx, NotifyService } from "../src/application/notify.service.js";
import { REPORTES_EVENTS_SINCE, ReportNotifier } from "../src/application/report.notifier.js";
import { waId } from "../src/domain/templates.js";
import * as schema from "../src/infrastructure/db/index.js";

/**
 * CONTRACT D22, D23, §11, §16.2 (notificaciones): reportes.reporte_mensual.generado → reporte_mensual on WhatsApp +
 * e-mail exactly once per report and channel, correlation { accountId, reportId }; the dispatcher's mensaje.enviado
 * carries correlation.reportId; replay and pre-cutover events send nothing; reporte_mensual.fallido → internal
 * reporte_mensual_fallido without accountId. Handlers are called inside a transaction (consumers never run with
 * listen:false). Shared dev database: TEST data tracked by id, the run's outbox rows marked published in afterAll (the
 * running service is stopped while this runs).
 */
const INTERNAL_WA = "50769990000";
const INTERNAL_EMAIL = "soporte@vijor.test";
const ERP = "http://localhost:3101";
const PORTAL = "http://localhost:3102";

process.env["SERVICE_NAME"] ??= "notificaciones";
process.env["ENV_NAME"] = "test";
process.env["AUTH_DISABLED"] = "true";
process.env["WHATSAPP_MODE"] = "simulated";
process.env["EMAIL_MODE"] = "simulated";
process.env["WHATSAPP_VERIFY_TOKEN"] = "test-verify";
process.env["NOTIF_INTERNAL_WHATSAPP"] = INTERNAL_WA;
process.env["NOTIF_INTERNAL_EMAIL"] = INTERNAL_EMAIL;
process.env["ERP_URL"] = ERP;
process.env["PORTAL_URL"] = PORTAL;
delete process.env["WHATSAPP_APP_SECRET"];
delete process.env["REDIS_URL"];
process.env["DATABASE_URL"] ??= "postgresql://notificaciones:notificaciones_dev_password@localhost:5432/vijor_notificaciones";
process.env["NATS_URL"] ??= "nats://localhost:4222";

const testStart = new Date();
const RUN = String(Date.now()).slice(-6);

let app: INestApplication;
let db: Database<typeof schema>;
let notify: NotifyService;
let reports: ReportNotifier;

const accounts: string[] = [];
const phones: string[] = [];
const emails: string[] = [];
const dedupeKeys: string[] = [];
const taken = new Set<string>(["61124242", "69990000", "69990001"]);

const usd = (amount: string) => ({ amount, currency: "USD" as const });
const meta = (occurredAt = new Date().toISOString()): EventMeta => ({ correlationId: uuidv7(), causationId: uuidv7(), occurredAt });
const inTx = <T>(fn: (t: NotifTx) => Promise<T>): Promise<T> => notify.inTransaction(fn);

function testPhone(): string {
  for (;;) {
    const local = `6${String(Math.floor(Math.random() * 10_000_000)).padStart(7, "0")}`;
    if (!taken.has(local)) {
      taken.add(local);
      phones.push(waId(local));
      return local;
    }
  }
}

async function byKey(...keys: string[]) {
  dedupeKeys.push(...keys);
  return db.select().from(schema.messages).where(inArray(schema.messages.dedupeKey, keys));
}

function byReport(reportId: string) {
  return db.select().from(schema.messages).where(sql`${schema.messages.correlation}->>'reportId' = ${reportId}`);
}

interface TestAccount {
  accountId: string;
  company: string;
  wa: string;
  email: string;
}

async function seedAccount(label: string, recipients: { whatsapp?: boolean; email?: boolean } = {}): Promise<TestAccount> {
  const accountId = uuidv7();
  accounts.push(accountId);
  const local = testPhone();
  const email = `reportes+${label.toLowerCase()}${RUN}@cliente.test`;
  emails.push(email);
  const company = `TEST Reportes ${label} ${RUN}, S.A.`;
  await inTx((t) =>
    notify.upsertAccountRm(t, {
      accountId,
      company,
      ...(recipients.whatsapp === false ? {} : { whatsapp: local }),
      ...(recipients.email === false ? {} : { billingEmail: email }),
      contacts: [{ name: "Ana Prueba", phone: local }],
      status: "activo",
    }),
  );
  return { accountId, company, wa: waId(local), email };
}

function generated(a: { accountId: string; company: string }, over: Record<string, unknown> = {}, summary: Record<string, unknown> = {}) {
  const reportId = uuidv7();
  return ReporteMensualGenerado.payload.parse({
    reportId,
    accountId: a.accountId,
    company: a.company,
    period: "2026-10",
    periodLabel: "octubre de 2026",
    dueAt: "2026-11-01T13:00:00.000Z",
    generatedAt: "2026-11-01T13:02:00.000Z",
    late: false,
    pdfKey: `reportes/2026-10/${a.accountId}.pdf`,
    sha256: "a".repeat(64),
    link: { url: `${PORTAL}/r/${reportId}?token=${"c".repeat(48)}`, expiresAt: "2026-12-16T13:00:00.000Z" },
    // the producer sends `${PORTAL_URL}/reportes` (reportes ReportsService); notificaciones uses it as is
    portalUrl: `${PORTAL}/reportes`,
    summary: {
      ticketsOpened: 9,
      ticketsResolved: 7,
      ticketsOpenAtEnd: 2,
      slaMetPercent: 85.7,
      visitsDone: 2,
      onsiteOnTimePercent: 100,
      criticalAlerts: 1,
      linkOutages: 0,
      backupOkPercent: 96.8,
      devicesManaged: 14,
      invoicesIssued: 1,
      balanceDue: usd("1605.00"),
      overdueBalance: usd("1204.50"),
      m365LicensedUsers: null,
      vijorAccesses: 3,
      ...summary,
    },
    testData: true,
    ...over,
  });
}

beforeAll(async () => {
  const baseEnv = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env: baseEnv, openapi: { title: "test", description: "" }, listen: false });
  db = app.get<Database<typeof schema>>(DB);
  notify = app.get(NotifyService);
  reports = app.get(ReportNotifier);
});

afterAll(async () => {
  if (db) {
    const mine = or(
      ...(dedupeKeys.length > 0 ? [inArray(schema.messages.dedupeKey, dedupeKeys)] : []),
      ...(phones.length > 0 ? [inArray(schema.messages.toAddr, phones)] : []),
      ...(emails.length > 0 ? [inArray(schema.messages.toAddr, emails)] : []),
      ...(accounts.length > 0 ? [inArray(sql`${schema.messages.correlation}->>'accountId'`, accounts)] : []),
    );
    if (mine) await db.delete(schema.messages).where(mine);
    if (accounts.length > 0) await db.update(schema.conversations).set({ accountId: null }).where(inArray(schema.conversations.accountId, accounts));
    const addrs = [...phones, ...emails];
    if (addrs.length > 0) await db.delete(schema.conversations).where(inArray(schema.conversations.waId, addrs));
    if (accounts.length > 0) await db.delete(schema.accountRm).where(inArray(schema.accountRm.accountId, accounts));
    // C10: nothing this run wrote may reach NATS when the service starts again
    await db.update(outbox).set({ publishedAt: new Date() }).where(and(isNull(outbox.publishedAt), gte(outbox.occurredAt, testStart)));
  }
  await app?.close();
});

describe("monthly report delivery (CONTRACT §11)", () => {
  it("R0 subscribes both reportes subjects (durable notificaciones-on-reportes) and writes the replay cutover", async () => {
    const subjects = [...app.get(EventBus).subjects].filter((s) => s.startsWith("reportes."));
    expect(subjects.sort()).toEqual(["reportes.reporte_mensual.fallido.v1", "reportes.reporte_mensual.generado.v1"]);
    const [row] = await db.select().from(schema.settings).where(eq(schema.settings.key, REPORTES_EVENTS_SINCE));
    expect(typeof row?.value).toBe("string");
  });

  it("R1 generado → reporte_mensual on WhatsApp (v1) + e-mail (Phase-8 v2, commercial), byte-exact, correlation { accountId, reportId }; a replay sends nothing more", async () => {
    const a = await seedAccount("Uno");
    const p = generated(a);
    await inTx((t) => reports.onReportGenerated(t, p, meta()));
    await inTx((t) => reports.onReportGenerated(t, p, meta()));
    const rows = await byKey(`reporte_mensual:${p.reportId}:whatsapp`, `reporte_mensual:${p.reportId}:email`);
    expect(rows).toHaveLength(2);
    expect(await byReport(p.reportId)).toHaveLength(2);
    const wa = rows.find((r) => r.channel === "whatsapp");
    const mail = rows.find((r) => r.channel === "email");
    for (const r of rows) expect(r.correlation).toEqual({ accountId: a.accountId, reportId: p.reportId });
    expect(wa).toMatchObject({ toAddr: a.wa, status: "queued", templateCode: "reporte_mensual" });
    expect(wa?.body).toBe(
      `Hola, ${a.company}: ya está tu reporte de octubre de 2026 con tus tickets, visitas, alertas, respaldos, equipos y facturas.\nTickets atendidos: 7 · Respuesta a tiempo: 85.7 % · Visitas en sitio: 2\nDescárgalo aquí: ${p.link.url} (el enlace vence el 16 de diciembre de 2026). También lo encuentras en tu portal: ${PORTAL}/reportes\n(Reporte de prueba: puede contener datos simulados.)`,
    );
    expect(mail).toMatchObject({ toAddr: a.email, subject: "Tu reporte de octubre de 2026 — Vijor Networks" });
    expect(mail?.body).toBe(
      `Hola, ${a.company}:\n\nYa está tu reporte mensual de octubre de 2026, con tus tickets, visitas y facturas.\n\n- Tickets atendidos: 7\n- Respuesta a tiempo: 85.7 %\n- Visitas en sitio: 2\n- Saldo vencido: $1,204.50\n\nDescárgalo aquí: ${p.link.url}\nEl enlace vence el 16 de diciembre de 2026. También lo encuentras en tu portal: ${PORTAL}/reportes\n(Reporte de prueba: puede contener datos simulados.)\n\nVijor Networks`,
    );
    // §19 M11: the not-yet-due part of balanceDue (1605.00) is never shown as owed
    expect(mail?.body).not.toContain("1,605.00");
  });

  it("R1b Phase 8: with technicalReport the e-mail links the NetOps technical report; the WhatsApp row (v1) is unchanged", async () => {
    const a = await seedAccount("Tecnico");
    const url = "https://netops.vijor.test/informes/2026-10/cliente";
    const p = generated(a, { technicalReport: { url, period: "2026-10" } });
    await inTx((t) => reports.onReportGenerated(t, p, meta()));
    const [mail] = await byKey(`reporte_mensual:${p.reportId}:email`);
    expect(mail?.body).toContain(`- Saldo vencido: $1,204.50\n- Informe técnico del mes (equipos, respaldos y enlaces): ${url}\n\nDescárgalo aquí: ${p.link.url}`);
    const [wa] = await byKey(`reporte_mensual:${p.reportId}:whatsapp`);
    expect(wa?.body).not.toContain(url);
    expect(wa?.body).toContain("con tus tickets, visitas, alertas, respaldos, equipos y facturas.");
  });

  it("R2 the dispatcher sends both and publishes mensaje.enviado with correlation.reportId (reportes marks the delivery)", async () => {
    const a = await seedAccount("Envio");
    const p = generated(a);
    await inTx((t) => reports.onReportGenerated(t, p, meta()));
    const rows = await byKey(`reporte_mensual:${p.reportId}:whatsapp`, `reporte_mensual:${p.reportId}:email`);
    expect(rows).toHaveLength(2);
    const ids = rows.map((r) => r.id);
    for (let pass = 0; pass < 20; pass++) {
      await notify.tick();
      const sent = await db.select({ status: schema.messages.status }).from(schema.messages).where(inArray(schema.messages.id, ids));
      if (sent.every((s) => s.status === "sent")) break;
    }
    const after = await db.select().from(schema.messages).where(inArray(schema.messages.id, ids));
    expect(after.map((r) => r.status)).toEqual(["sent", "sent"]);
    const events = await db
      .select({ envelope: outbox.envelope })
      .from(outbox)
      .where(and(eq(outbox.subject, "notificaciones.mensaje.enviado.v1"), gte(outbox.occurredAt, testStart), sql`${outbox.envelope}->'payload'->'correlation'->>'reportId' = ${p.reportId}`));
    expect(events).toHaveLength(2);
    for (const e of events) {
      const payload = (e.envelope as { payload: { channel: string; templateCode?: string; correlation: Record<string, string> } }).payload;
      expect(payload.templateCode).toBe("reporte_mensual");
      expect(payload.correlation).toEqual({ accountId: a.accountId, reportId: p.reportId });
    }
    expect(events.map((e) => (e.envelope as { payload: { channel: string } }).payload.channel).sort()).toEqual(["email", "whatsapp"]);
  });

  it("R3 an event older than the reportes cutover is skipped (the new durable replays its stream once)", async () => {
    const a = await seedAccount("Viejo");
    const p = generated(a);
    await inTx((t) => reports.onReportGenerated(t, p, meta("2020-01-01T00:00:00.000Z")));
    expect(await byReport(p.reportId)).toHaveLength(0);
    const f = ReporteMensualFallido.payload.parse({ reportId: uuidv7(), accountId: a.accountId, company: a.company, period: "2026-10", attempts: 5, error: "Gotenberg no respondió", at: new Date().toISOString() });
    await inTx((t) => reports.onReportFailed(t, f, meta("2020-01-01T00:00:00.000Z")));
    expect(await byReport(f.reportId)).toHaveLength(0);
  });

  it("R4 production data, no SLA data, no NetOps report: no test note, the no-data text and no technical line", async () => {
    const a = await seedAccount("Prod");
    const p = generated(a, { testData: false }, { slaMetPercent: null, backupOkPercent: null, overdueBalance: usd("0.00") });
    await inTx((t) => reports.onReportGenerated(t, p, meta()));
    const [mail] = await byKey(`reporte_mensual:${p.reportId}:email`);
    expect(mail?.body).toContain("- Respuesta a tiempo: sin tickets con tiempo de respuesta\n");
    expect(mail?.body).not.toContain("Respaldos");
    expect(mail?.body).not.toContain("Informe técnico");
    expect(mail?.body).toContain("- Saldo vencido: $0.00\n\nDescárgalo aquí: ");
    expect(mail?.body).not.toContain("Reporte de prueba");
    const [wa] = await byKey(`reporte_mensual:${p.reportId}:whatsapp`);
    expect(wa?.body.endsWith(`También lo encuentras en tu portal: ${PORTAL}/reportes`)).toBe(true);
    expect(wa?.body).toContain("Respuesta a tiempo: sin tickets con tiempo de respuesta ·");
  });

  it("R4b both customer links come from the event as is (portalUrl and link.url), never rebuilt from this service's PORTAL_URL", async () => {
    const a = await seedAccount("Enlaces");
    const other = "https://portal.vijor.test";
    const reportId = uuidv7();
    const url = `${other}/r/${reportId}?token=${"d".repeat(48)}`;
    const p = generated(a, { reportId, link: { url, expiresAt: "2026-12-16T13:00:00.000Z" }, portalUrl: `${other}/reportes` });
    await inTx((t) => reports.onReportGenerated(t, p, meta()));
    const rows = await byKey(`reporte_mensual:${reportId}:whatsapp`, `reporte_mensual:${reportId}:email`);
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r.body).toContain(`Descárgalo aquí: ${url}`);
      expect(r.body).toContain(`También lo encuentras en tu portal: ${other}/reportes\n`);
      expect(r.body).not.toContain(PORTAL);
      expect(r.templateCode).toBe("reporte_mensual");
      expect(r.correlation).toEqual({ accountId: a.accountId, reportId });
    }
  });

  it("R5 a missing recipient skips that channel; an account without account_rm row sends nothing and never throws", async () => {
    const noWa = await seedAccount("SinWa", { whatsapp: false });
    const p = generated(noWa);
    await inTx((t) => reports.onReportGenerated(t, p, meta()));
    const rows = await byReport(p.reportId);
    dedupeKeys.push(`reporte_mensual:${p.reportId}:email`);
    expect(rows.map((r) => r.channel)).toEqual(["email"]);

    const noMail = await seedAccount("SinCorreo", { email: false });
    const q = generated(noMail);
    await inTx((t) => reports.onReportGenerated(t, q, meta()));
    dedupeKeys.push(`reporte_mensual:${q.reportId}:whatsapp`);
    expect((await byReport(q.reportId)).map((r) => r.channel)).toEqual(["whatsapp"]);

    const ghost = { accountId: uuidv7(), company: `TEST Reportes Fantasma ${RUN}` };
    const g = generated(ghost);
    await expect(inTx((t) => reports.onReportGenerated(t, g, meta()))).resolves.toBeUndefined();
    expect(await byReport(g.reportId)).toHaveLength(0);
  });

  it("R6 fallido → internal reporte_mensual_fallido on both staff channels, correlation { reportId } only (no accountId), ERP reports tab link; replay none", async () => {
    const a = await seedAccount("Falla");
    const f = ReporteMensualFallido.payload.parse({ reportId: uuidv7(), accountId: a.accountId, company: a.company, period: "2026-10", attempts: 5, error: "Gotenberg no respondió", at: new Date().toISOString() });
    await inTx((t) => reports.onReportFailed(t, f, meta()));
    await inTx((t) => reports.onReportFailed(t, f, meta()));
    const rows = await byKey(`reporte_mensual_fallido:${f.reportId}:whatsapp`, `reporte_mensual_fallido:${f.reportId}:email`);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.toAddr).sort()).toEqual([INTERNAL_EMAIL, INTERNAL_WA].sort());
    for (const r of rows) {
      expect(r.correlation).toEqual({ reportId: f.reportId });
      expect(r.templateCode).toBe("reporte_mensual_fallido");
    }
    const link = `${ERP}/clientes/${a.accountId}?tab=reportes`;
    expect(rows.find((r) => r.channel === "whatsapp")?.body).toBe(
      `No se pudo generar el reporte de octubre de 2026 de ${a.company} después de 5 intentos: Gotenberg no respondió. Revísalo en el ERP: ${link}`,
    );
    const mail = rows.find((r) => r.channel === "email");
    expect(mail?.subject).toBe(`Reporte mensual no generado: ${a.company}`);
    expect(mail?.body).toBe(`No se pudo generar el reporte de octubre de 2026 de ${a.company} después de 5 intentos.\n\nError: Gotenberg no respondió\n\nRevísalo en el ERP: ${link}\n\nVijor Networks`);
    // internal alerts never touch the customer's account
    expect(await db.select().from(schema.messages).where(and(sql`${schema.messages.correlation}->>'accountId' = ${a.accountId}`, eq(schema.messages.templateCode, "reporte_mensual_fallido")))).toHaveLength(0);
  });
});
