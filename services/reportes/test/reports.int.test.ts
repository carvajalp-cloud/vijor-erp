import "reflect-metadata";

import { createHash } from "node:crypto";

import { PdfService, StorageService } from "@vijor/service-kit";
import { eq } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { type MockInstance, afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { AccessLogService } from "../src/application/access-log.service.js";
import { LagService, consumerLag } from "../src/application/lag.service.js";
import { ReportsService } from "../src/application/reports.service.js";
import { SETTING_LAST_PURGE_DAY, SettingsService } from "../src/application/settings.service.js";
import { nextDue } from "../src/http/status.controller.js";
import * as schema from "../src/infrastructure/db/index.js";

import { type Booted, TEST_ISSUER, bootRep, cleanup, forAccount, outboxPayloads, pa, reportRows, seedAccount, stamp } from "./support.js";

/**
 * §16.2 reportes: the sweep (due / not due, eligibility, idempotency under concurrent runs, freshness, backoff →
 * fallido, holds, REPORTS_ENABLED, per-tick cap), one real PDF through Gotenberg + Garage, public token, purge,
 * "sin destinatario", status. Periods 2030-11 / 2030-12 (due 2030-12-01 / 2031-01-01 08:00 Panamá).
 */
let b: Booted;
let reports: ReportsService;
let settings: SettingsService;
let lag: LagService;
const accounts: string[] = [];
let lagSpy: MockInstance<LagService["dataLag"]>;
const DUE_NOV = pa(2030, 12, 1, 8);
const GEN = "reportes.reporte_mensual.generado.v1";
const FAIL = "reportes.reporte_mensual.fallido.v1";

beforeAll(async () => {
  b = await bootRep();
  reports = b.app.get(ReportsService);
  settings = b.app.get(SettingsService);
  lag = b.app.get(LagService);
});

afterAll(async () => {
  if (b) {
    await cleanup(b.db, accounts, b.since);
    await b.app.close();
  }
});

beforeEach(() => {
  vi.restoreAllMocks();
  b.env.REPORTS_ENABLED = true;
  b.env.REPORTS_MAX_PER_TICK = 20;
  b.sweep.restrictTo = undefined;
  lagSpy = vi.spyOn(lag, "dataLag").mockResolvedValue(0);
});

async function account(opts: Parameters<typeof seedAccount>[1] = {}) {
  const a = await seedAccount(b, opts);
  accounts.push(a.accountId);
  return a;
}

function stubPdfAndStore() {
  vi.spyOn(b.app.get(PdfService), "fromHtml").mockResolvedValue(Buffer.from("%PDF-1.4 TEST reportes"));
  vi.spyOn(b.app.get(StorageService), "put").mockImplementation((bucket, key) => Promise.resolve({ bucket, key }));
  vi.spyOn(b.app.get(StorageService), "get").mockResolvedValue(Buffer.from("%PDF-1.4 TEST reportes"));
}

describe("schedule and eligibility", () => {
  it("07:59 Panamá on day 1 is not due; 08:00 is, for the previous month", async () => {
    const a = await account();
    const r = await b.sweep.run(pa(2030, 12, 1, 7, 59), { accountId: a.accountId });
    expect(r).toMatchObject({ due: null, created: 0, generated: [] });
    expect(await reportRows(b.db, a.accountId)).toHaveLength(0);
  });

  it("an account whose contract starts after the period is skipped", async () => {
    const a = await account({ start: pa(2030, 12, 1, 0) });
    const r = await b.sweep.run(DUE_NOV, { accountId: a.accountId });
    expect(r.created).toBe(0);
    expect(r.skipped).toEqual([{ accountId: a.accountId, reason: "sin_contrato_en_el_periodo" }]);
  });
});

describe("generation", () => {
  it("one real PDF through Gotenberg + Garage; footer from env; event with link; a second run creates nothing", async () => {
    const a = await account();
    const pdf = b.app.get(PdfService);
    const htmlSpy = vi.spyOn(pdf, "fromHtml");
    const r = await b.sweep.run(DUE_NOV, { accountId: a.accountId });
    expect(r.created).toBe(1);
    expect(r.generated).toHaveLength(1);
    const [row] = await reportRows(b.db, a.accountId);
    expect(row).toMatchObject({ status: "generado", period: "2030-11", late: false, attempts: 1 });
    const html = String(htmlSpy.mock.calls[0]?.[0] ?? "");
    expect(html).toContain(TEST_ISSUER.whatsapp);
    expect(html).toContain(TEST_ISSUER.name);
    expect(html).not.toContain("6112-4242");
    expect(html).not.toContain("155586305");
    const stored = await b.app.get(StorageService).get("reportes", row?.pdfKey ?? "");
    expect(stored.subarray(0, 4).toString()).toBe("%PDF");
    expect(createHash("sha256").update(stored).digest("hex")).toBe(row?.sha256);
    expect(row?.bytes).toBe(stored.length);

    const events = await outboxPayloads(b.db, GEN, b.since, forAccount(a.accountId));
    expect(events).toHaveLength(1);
    const ev = events[0] as { reportId: string; link: { url: string }; portalUrl: string; summary: Record<string, unknown>; testData: boolean; periodLabel: string };
    expect(ev.reportId).toBe(row?.id);
    expect(ev.link.url).toBe(`http://localhost:3102/r/${row?.id}?token=${row?.publicToken}`);
    expect(ev.portalUrl).toBe("http://localhost:3102/reportes");
    expect(ev.testData).toBe(true);
    expect(ev.periodLabel).toBe("noviembre de 2030");
    expect(ev.summary).toMatchObject({ balanceDue: { amount: "0.00", currency: "USD" }, overdueBalance: { amount: "0.00", currency: "USD" } });

    const again = await b.sweep.run(DUE_NOV, { accountId: a.accountId });
    expect(again).toMatchObject({ created: 0, generated: [] });
    expect(again.skipped).toEqual([{ accountId: a.accountId, reason: "ya_generado" }]);
    expect(await reportRows(b.db, a.accountId)).toHaveLength(1);
    expect(await outboxPayloads(b.db, GEN, b.since, forAccount(a.accountId))).toHaveLength(1);

    // public token (F6.8): right token → PDF + one `sistema` access row; wrong / other report / expired → 404
    const http = request(b.app.getHttpServer());
    const ok = await http.get(`/api/v1/public/reports/${row?.id}/pdf?token=${row?.publicToken}`).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => cb(null, Buffer.concat(chunks)));
    });
    expect(ok.status).toBe(200);
    expect((ok.body as Buffer).subarray(0, 4).toString()).toBe("%PDF");
    await http.get(`/api/v1/public/reports/${row?.id}/pdf?token=${"0".repeat(48)}`).expect(404);
    await http.get(`/api/v1/public/reports/${row?.id}/pdf`).expect(404);
    await http.get(`/api/v1/public/reports/${uuidv7()}/pdf?token=${row?.publicToken}`).expect(404);
    const sys = await b.db.select().from(schema.accessLog).where(eq(schema.accessLog.accountId, a.accountId));
    expect(sys.filter((s) => s.actorKind === "sistema")).toHaveLength(1);
    expect(sys[0]).toMatchObject({ actorSub: "enlace", actorName: "Enlace de descarga", app: "api", resource: "reporte", action: "descarga", resourceLabel: "noviembre de 2030" });
    await b.db.update(schema.monthlyReports).set({ tokenExpiresAt: new Date(Date.now() - 1000) }).where(eq(schema.monthlyReports.id, row?.id ?? ""));
    await http.get(`/api/v1/public/reports/${row?.id}/pdf?token=${row?.publicToken}`).expect(404);
  });

  it("two concurrent runs for the same account → one row, one generation, one event (no advisory lock)", async () => {
    stubPdfAndStore();
    const a = await account();
    const [r1, r2] = await Promise.all([b.sweep.run(DUE_NOV, { accountId: a.accountId }), b.sweep.run(DUE_NOV, { accountId: a.accountId })]);
    expect(r1.generated.length + r2.generated.length).toBe(1);
    expect(r1.created + r2.created).toBe(1);
    expect(await reportRows(b.db, a.accountId)).toHaveLength(1);
    expect(await outboxPayloads(b.db, GEN, b.since, forAccount(a.accountId))).toHaveLength(1);
  });

  it("failures back off 5/15/30/60 min and end `fallido` + reportes.reporte_mensual.fallido after REPORT_MAX_ATTEMPTS", async () => {
    stubPdfAndStore();
    const a = await account();
    let at = DUE_NOV;
    const waits = [5, 15, 30, 60];
    for (let i = 0; i < 5; i++) {
      const r = await b.sweep.run(at, { accountId: a.accountId, simulateFailure: true });
      expect(r.failed).toHaveLength(1);
      // too early for the next attempt: nothing is claimed
      if (i < 4) expect((await b.sweep.run(new Date(at.getTime() + 60_000), { accountId: a.accountId, simulateFailure: true })).failed).toHaveLength(0);
      at = new Date(at.getTime() + (waits[i] ?? 60) * 60_000);
    }
    const [row] = await reportRows(b.db, a.accountId);
    expect(row).toMatchObject({ status: "fallido", attempts: 5 });
    expect(row?.lastError).toContain("Falla simulada");
    const ev = await outboxPayloads(b.db, FAIL, b.since, forAccount(a.accountId));
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ attempts: 5, period: "2030-11", company: a.company });
    expect(await outboxPayloads(b.db, GEN, b.since, forAccount(a.accountId))).toHaveLength(0);
  });

  it("freshness: lag > 0 waits until REPORT_FRESHNESS_WAIT_MIN after dueAt, then generates `con_retraso`", async () => {
    stubPdfAndStore();
    const a = await account();
    lagSpy.mockResolvedValue(7);
    const early = await b.sweep.run(new Date(DUE_NOV.getTime() + 60 * 60_000), { accountId: a.accountId });
    expect(early.generated).toHaveLength(0);
    expect(early.skipped).toContainEqual({ accountId: a.accountId, reason: "esperando_datos" });
    const late = await b.sweep.run(new Date(DUE_NOV.getTime() + 121 * 60_000), { accountId: a.accountId });
    expect(late.generated).toHaveLength(1);
    const [row] = await reportRows(b.db, a.accountId);
    expect((row?.data as { freshness: string }).freshness).toBe("con_retraso");
  });

  it("Phase 8: model v2 with the NetOps report link → event technicalReport; without a NetOps report → no field, pending text", async () => {
    const htmlSpy = vi.spyOn(b.app.get(PdfService), "fromHtml").mockResolvedValue(Buffer.from("%PDF-1.4 TEST reportes"));
    vi.spyOn(b.app.get(StorageService), "put").mockImplementation((bucket, key) => Promise.resolve({ bucket, key }));
    const withLink = await account();
    const without = await account();
    const url = `https://netops.example.test/r/${withLink.accountId}/2030-11`;
    await b.db.transaction((t) =>
      b.rm.onTechnicalReport(t, { accountId: withLink.accountId, period: "2030-11", url, publishedAt: pa(2030, 11, 30, 20).toISOString(), simulated: true }, { correlationId: uuidv7(), causationId: uuidv7(), occurredAt: new Date().toISOString() }),
    );
    // a NetOps ticket and a link ticket of the period are counted as "avisos técnicos"
    for (const [kind, subject] of [["alerta_rmm", "TEST Disco casi lleno"], ["enlace", "TEST Internet caído en Sede"]] as const) {
      await b.db.insert(schema.ticketRm).values({
        ticketId: uuidv7(),
        accountId: withLink.accountId,
        number: `TK-2030-${stamp()}`,
        channel: "monitor",
        kind,
        priority: "alta",
        subject,
        status: "nuevo",
        openedAt: pa(2030, 11, 20, 10),
        lastEventAt: new Date(),
        tenantId: b.env.TENANT_ID,
      });
    }
    expect((await b.sweep.run(DUE_NOV, { accountId: withLink.accountId })).generated).toHaveLength(1);
    expect((await b.sweep.run(DUE_NOV, { accountId: without.accountId })).generated).toHaveLength(1);

    const [rowWith] = await reportRows(b.db, withLink.accountId);
    const data = rowWith?.data as { version: number; technical: unknown; alerts?: unknown; backups?: unknown };
    expect(data.version).toBe(2);
    expect(data.technical).toEqual({ netopsTickets: 1, linkTickets: 1, report: { url } });
    expect(data.alerts).toBeUndefined();
    expect(data.backups).toBeUndefined();
    expect(rowWith?.summary).toMatchObject({ criticalAlerts: 1, linkOutages: 1, backupOkPercent: null });
    const [evWith] = await outboxPayloads(b.db, GEN, b.since, forAccount(withLink.accountId));
    expect(evWith?.["technicalReport"]).toEqual({ url, period: "2030-11" });
    const [evWithout] = await outboxPayloads(b.db, GEN, b.since, forAccount(without.accountId));
    expect(evWithout).toBeDefined();
    expect(evWithout).not.toHaveProperty("technicalReport");

    const htmls = htmlSpy.mock.calls.map((c) => String(c[0]));
    expect(htmls.find((h) => h.includes(withLink.company.replace(/&/g, "&amp;")))).toContain(`<a href="${url}">`);
    expect(htmls.find((h) => h.includes(without.company))).toContain("el de este mes todavía no está disponible.");
    expect(htmls.join("\n")).not.toContain("Respaldos al día");
  });

  it("an account without WhatsApp / billing e-mail still gets its report; the ERP view says sin_destinatario", async () => {
    stubPdfAndStore();
    const a = await account({ whatsapp: null, billingEmail: null });
    expect((await b.sweep.run(DUE_NOV, { accountId: a.accountId })).generated).toHaveLength(1);
    const [view] = await reports.accountReports(a.accountId);
    expect(view).toMatchObject({ status: "generado", deliveryErrors: { whatsapp: "sin_destinatario", email: "sin_destinatario" } });
  });
});

describe("interval run: holds, REPORTS_ENABLED, per-tick cap", () => {
  it("held accounts are skipped by the interval run and generated by /dev/reports/run; prefix holds resolve by company", async () => {
    stubPdfAndStore();
    const held = await account();
    const free = await account();
    b.sweep.restrictTo = [held.accountId, free.accountId];
    const holdsSpy = vi.spyOn(settings, "holds").mockResolvedValue({ accounts: [held.accountId], prefixes: [] });
    const r = await b.sweep.run(DUE_NOV, { honourEnabled: true });
    expect(r.created).toBe(1);
    expect(await reportRows(b.db, held.accountId)).toHaveLength(0);
    expect(await reportRows(b.db, free.accountId)).toHaveLength(1);
    const dev = await request(b.app.getHttpServer()).post("/api/v1/dev/reports/run").send({ at: DUE_NOV.toISOString(), accountId: held.accountId }).expect(200);
    expect(dev.body.generated).toHaveLength(1);
    holdsSpy.mockRestore();

    // the real hold store: a prefix hold resolves accounts by `account_rm.company`
    const prefix = `TEST WP Hold ${stamp()}`;
    const p = await account({ company: `${prefix} S.A.` });
    const http = request(b.app.getHttpServer());
    const h = await http.post("/api/v1/dev/reports/hold").send({ prefix }).expect(200);
    expect(h.body.holds.prefixes).toContain(prefix);
    expect(await settings.heldAccountIds(b.db)).toContain(p.accountId);
    const rel = await http.post("/api/v1/dev/reports/release").send({ prefix }).expect(200);
    expect(rel.body.holds.prefixes).not.toContain(prefix);
    expect(rel.body.holds.prefixes).toContain("TEST "); // the dev/test seed stays
    await http.post("/api/v1/dev/reports/hold").send({ prefix, accountId: p.accountId }).expect(400);
    await http.post("/api/v1/dev/reports/hold").send({ prefix: "NO TEST" }).expect(400);
  });

  it("REPORTS_ENABLED=false: the interval run creates nothing (a dev run for one account still works)", async () => {
    stubPdfAndStore();
    const a = await account();
    b.sweep.restrictTo = [a.accountId];
    vi.spyOn(settings, "holds").mockResolvedValue({ accounts: [], prefixes: [] });
    b.env.REPORTS_ENABLED = false;
    const r = await b.sweep.run(DUE_NOV, { honourEnabled: true });
    expect(r).toMatchObject({ created: 0, generated: [] });
    expect(r.skipped).toEqual([{ accountId: null, reason: "reportes_desactivados" }]);
    expect(await reportRows(b.db, a.accountId)).toHaveLength(0);
    await request(b.app.getHttpServer()).post("/api/v1/jobs/reports").send({ at: DUE_NOV.toISOString() }).expect(200);
    expect(await reportRows(b.db, a.accountId)).toHaveLength(0);
  });

  it("at most REPORTS_MAX_PER_TICK generations per run", async () => {
    stubPdfAndStore();
    const xs = [await account(), await account(), await account()];
    b.sweep.restrictTo = xs.map((x) => x.accountId);
    vi.spyOn(settings, "holds").mockResolvedValue({ accounts: [], prefixes: [] });
    b.env.REPORTS_MAX_PER_TICK = 1;
    const r1 = await b.sweep.run(DUE_NOV, { honourEnabled: true });
    expect(r1.created).toBe(3);
    expect(r1.generated).toHaveLength(1);
    const r2 = await b.sweep.run(DUE_NOV, { honourEnabled: true });
    expect(r2).toMatchObject({ created: 0 });
    expect(r2.generated).toHaveLength(1);
  });
});

describe("retention, status", () => {
  it("purges access_log rows older than ACCESS_LOG_RETENTION_DAYS once per Panamá day", async () => {
    const a = await account();
    const old = `test-old-${uuidv7()}`;
    const fresh = `test-new-${uuidv7()}`;
    const row = (id: string, at: Date) => ({ id, tenantId: b.env.TENANT_ID, accountId: a.accountId, at, source: "consulta" as const, producer: "mesa", actorKind: "staff" as const, actorSub: "x", app: "erp" as const, resource: "ticket", action: "consulta" as const });
    await b.db.insert(schema.accessLog).values([row(old, new Date(Date.now() - 731 * 86_400_000)), row(fresh, new Date(Date.now() - 700 * 86_400_000))]);
    await settings.set(b.db, SETTING_LAST_PURGE_DAY, "2000-01-01");
    const accessLog = b.app.get(AccessLogService);
    const n = await accessLog.purgeOnce(new Date());
    expect(n).toBeGreaterThanOrEqual(1);
    expect(await accessLog.purgeOnce(new Date())).toBeNull();
    const left = (await b.db.select().from(schema.accessLog).where(eq(schema.accessLog.accountId, a.accountId))).map((r) => r.id);
    expect(left).toEqual([fresh]);
  });

  it("GET /status: shape, lag per durable (pending + ack-pending), next due", async () => {
    lagSpy.mockRestore();
    const res = await request(b.app.getHttpServer()).get("/api/v1/status").expect(200);
    expect(res.body).toMatchObject({ envName: "test", reportsEnabled: true, sendHour: 8 });
    // Phase 8 (CONTRACT §4.3): integraciones replaces the retired monitoreo
    expect(Object.keys(res.body.lag).sort()).toEqual(["clientes", "facturacion", "integraciones", "mesa", "notificaciones"]);
    expect(Object.keys(res.body.oldestEventAt).sort()).toEqual(["clientes", "facturacion", "integraciones", "mesa"]);
    expect(typeof res.body.storageOk).toBe("boolean");
    expect(typeof res.body.gotenbergOk).toBe("boolean");
    expect(consumerLag({ num_pending: 3, num_ack_pending: 2 })).toBe(5);
    expect(nextDue(pa(2030, 12, 1, 7, 59), 8)).toEqual({ period: "2030-11", dueAt: DUE_NOV.toISOString() });
    expect(nextDue(DUE_NOV, 8)).toEqual({ period: "2030-12", dueAt: pa(2031, 1, 1, 8).toISOString() });
    expect(nextDue(pa(2030, 12, 31, 23), 8)).toEqual({ period: "2030-12", dueAt: pa(2031, 1, 1, 8).toISOString() });
  });

  it("dev endpoints: preview answers for a known account and 404 for an unknown one", async () => {
    const a = await account();
    const http = request(b.app.getHttpServer());
    const p = await http.get(`/api/v1/dev/reports/preview?accountId=${a.accountId}&period=2030-11`).expect(200);
    expect(p.body).toMatchObject({ period: "2030-11", account: { accountId: a.accountId } });
    await http.get(`/api/v1/dev/reports/preview?accountId=${uuidv7()}&period=2030-11`).expect(404);
    const out = await http.get(`/api/v1/dev/outbox?subject=${GEN}`).expect(200);
    expect(Array.isArray(out.body)).toBe(true);
    expect(await http.get("/api/v1/dev/outbox?subject=mesa.ticket.creado.v1").expect(200)).toMatchObject({ body: [] });
  });
});
