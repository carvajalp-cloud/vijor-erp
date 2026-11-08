import { createHash } from "node:crypto";

import { Inject, Injectable } from "@nestjs/common";
import { type MensajeEnviado, type MensajeFallido, type PayloadOf, ReporteMensualFallido, ReporteMensualGenerado } from "@vijor/events";
import { DB, ENV, LOGGER, type Logger, OUTBOX, type OutboxWriter, PdfService, StorageService } from "@vijor/service-kit";
import { type SQL, and, asc, desc, eq, gte, inArray, isNull, lt, lte, notInArray, or, sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { v7 as uuidv7 } from "uuid";

import { eligibleForPeriod } from "../domain/eligibility.js";
import { buildReport } from "../domain/report.js";
import { type ReportDue, backoffMinutes } from "../domain/schedule.js";
import { panamaDay, periodBounds } from "../domain/time.js";
import type { Freshness, ReportInput, ReportModel } from "../domain/types.js";
import * as schema from "../infrastructure/db/index.js";
import { renderReportHtml } from "../infrastructure/pdf/report.html.js";

import { DAY, MINUTE, NOT_FOUND, type RepDb, type RepEnv, type RepTx, errorText, fail, tokenMatches, newToken } from "./support.js";
import { portalReportView, staffListView, staffReportView } from "./views.js";

type ReportRow = typeof schema.monthlyReports.$inferSelect;

/** Which accounts a run may touch: one account (dev run) or every account except the dev holds (D29). */
export interface Scope {
  only?: string | undefined;
  excluded: readonly string[];
  /** Integration tests only: restricts an interval-style run to these accounts (the shared dev DB holds other accounts). */
  within?: readonly string[] | undefined;
}

export interface Skipped {
  accountId: string | null;
  reason: string;
}

export type Outcome = "generado" | "reintento" | "fallido";

/** Lease of a claimed row (§10): 5 minutes, compared with the real clock (simulated runs move only `at`). */
export const LEASE_MS = 5 * MINUTE;

/**
 * The monthly report (D18–D24, F6): row creation per eligible account (`onConflictDoNothing` on the unique
 * `(tenant_id, account_id, period)`), claims `FOR UPDATE SKIP LOCKED` + lease, generation outside any transaction
 * (Gotenberg, Garage), then one short transaction that stores the result and enqueues the event. No session advisory
 * lock anywhere (§19 B6).
 */
@Injectable()
export class ReportsService {
  constructor(
    @Inject(DB) private readonly db: RepDb,
    @Inject(ENV) private readonly env: RepEnv,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(OUTBOX) private readonly outbox: OutboxWriter,
    @Inject(StorageService) private readonly storage: StorageService,
    @Inject(PdfService) private readonly pdf: PdfService,
  ) {}

  private get tenant(): string {
    return this.env.TENANT_ID;
  }

  // ── eligibility and row creation ───────────────────────────────────────────
  /** Accounts of the tenant (`account_rm`) with a contract in force at some instant of `period` (D19), within the scope. */
  async eligibleAccounts(period: string, scope: Scope): Promise<string[]> {
    const where: (SQL | undefined)[] = [eq(schema.contractRm.tenantId, this.tenant)];
    if (scope.only) where.push(eq(schema.contractRm.accountId, scope.only));
    else if (scope.excluded.length > 0) where.push(notInArray(schema.contractRm.accountId, [...scope.excluded]));
    if (scope.within) where.push(inArray(schema.contractRm.accountId, scope.within.length > 0 ? [...scope.within] : ["00000000-0000-0000-0000-000000000000"]));
    const rows = await this.db
      .select({ accountId: schema.contractRm.accountId, startAt: schema.contractRm.startAt, endAt: schema.contractRm.endAt, effectiveEndAt: schema.contractRm.effectiveEndAt, status: schema.contractRm.status })
      .from(schema.contractRm)
      .innerJoin(schema.accountRm, and(eq(schema.accountRm.accountId, schema.contractRm.accountId), eq(schema.accountRm.tenantId, this.tenant)))
      .where(and(...where));
    const byAccount = new Map<string, typeof rows>();
    for (const r of rows) byAccount.set(r.accountId, [...(byAccount.get(r.accountId) ?? []), r]);
    return [...byAccount.entries()].filter(([, cs]) => eligibleForPeriod(cs, period)).map(([id]) => id);
  }

  /** F6.2: one `pendiente` row per eligible account without a row for the period. Returns how many were created. */
  async createDue(due: ReportDue, scope: Scope, now: Date, skipped: Skipped[]): Promise<number> {
    const eligible = await this.eligibleAccounts(due.period, scope);
    if (scope.only && !eligible.includes(scope.only)) skipped.push({ accountId: scope.only, reason: "sin_contrato_en_el_periodo" });
    let created = 0;
    for (const accountId of eligible) {
      const res = await this.db
        .insert(schema.monthlyReports)
        .values({
          id: uuidv7(),
          tenantId: this.tenant,
          accountId,
          period: due.period,
          status: "pendiente",
          dueAt: due.dueAt,
          late: due.late,
          nextAttemptAt: now,
          publicToken: newToken(),
          tokenExpiresAt: new Date(due.dueAt.getTime() + this.env.REPORT_LINK_DAYS * DAY),
          correlationId: uuidv7(),
          createdBy: "system",
          updatedBy: "system",
        })
        .onConflictDoNothing()
        .returning({ id: schema.monthlyReports.id });
      created += res.length;
    }
    if (scope.only && eligible.includes(scope.only) && created === 0) {
      const [row] = await this.db.select().from(schema.monthlyReports).where(this.rowOfPeriod(scope.only, due.period));
      if (row && (row.status === "generado" || row.status === "fallido")) skipped.push({ accountId: scope.only, reason: row.status === "generado" ? "ya_generado" : "fallido" });
    }
    return created;
  }

  private rowOfPeriod(accountId: string, period: string): SQL | undefined {
    return and(eq(schema.monthlyReports.tenantId, this.tenant), eq(schema.monthlyReports.accountId, accountId), eq(schema.monthlyReports.period, period));
  }

  /** F6.3: the next claimable row (`pendiente`|`reintento`, `next_attempt_at <= now`, lease free), leased and counted. */
  async claimNext(now: Date, scope: Scope): Promise<ReportRow | null> {
    const t = schema.monthlyReports;
    return this.db.transaction(async (tx) => {
      const real = new Date();
      const where: (SQL | undefined)[] = [
        eq(t.tenantId, this.tenant),
        inArray(t.status, ["pendiente", "reintento"]),
        lte(t.nextAttemptAt, now),
        or(isNull(t.leaseUntil), lt(t.leaseUntil, real)),
      ];
      if (scope.only) where.push(eq(t.accountId, scope.only));
      else if (scope.excluded.length > 0) where.push(notInArray(t.accountId, [...scope.excluded]));
      if (scope.within) where.push(inArray(t.accountId, scope.within.length > 0 ? [...scope.within] : ["00000000-0000-0000-0000-000000000000"]));
      const [row] = await tx
        .select()
        .from(t)
        .where(and(...where))
        .orderBy(asc(t.nextAttemptAt), asc(t.id))
        .limit(1)
        .for("update", { skipLocked: true });
      if (!row) return null;
      const [claimed] = await tx
        .update(t)
        .set({ leaseUntil: new Date(real.getTime() + LEASE_MS), attempts: row.attempts + 1, updatedAt: real, updatedBy: "system" })
        .where(eq(t.id, row.id))
        .returning();
      return claimed ?? null;
    });
  }

  // ── input and generation ───────────────────────────────────────────────────
  async account(accountId: string) {
    const [a] = await this.db.select().from(schema.accountRm).where(and(eq(schema.accountRm.accountId, accountId), eq(schema.accountRm.tenantId, this.tenant)));
    return a ?? null;
  }

  /** `ReportInput` from the read models (row scopes as documented on the type); null when the account is unknown. */
  async loadInput(accountId: string, period: string, x: { generatedAt: Date; late: boolean; freshness: Freshness }): Promise<ReportInput | null> {
    const account = await this.account(accountId);
    if (!account) return null;
    const b = periodBounds(period);
    const T = this.tenant;
    const s = schema;
    const inPeriod = (col: PgColumn) => and(gte(col, b.start), lt(col, b.end));
    const [contracts, tickets, visits, alerts, linkIncidents, backupDays, deviceRows, equipment, invoices, creditNotes, m365Changes, accessEntries] = await Promise.all([
      this.db.select().from(s.contractRm).where(and(eq(s.contractRm.tenantId, T), eq(s.contractRm.accountId, accountId))),
      this.db.select().from(s.ticketRm).where(and(eq(s.ticketRm.tenantId, T), eq(s.ticketRm.accountId, accountId), lt(s.ticketRm.openedAt, b.end))),
      this.db
        .select()
        .from(s.visitRm)
        .where(and(eq(s.visitRm.tenantId, T), eq(s.visitRm.accountId, accountId), or(and(gte(s.visitRm.checkoutAt, b.start), lt(s.visitRm.checkoutAt, b.end)), and(gte(s.visitRm.checkinAt, b.start), lt(s.visitRm.checkinAt, b.end))))),
      this.db.select().from(s.alertRm).where(and(eq(s.alertRm.tenantId, T), eq(s.alertRm.accountId, accountId), inPeriod(s.alertRm.at))),
      this.db.select().from(s.linkIncidentRm).where(and(eq(s.linkIncidentRm.tenantId, T), eq(s.linkIncidentRm.accountId, accountId), lt(s.linkIncidentRm.downAt, b.end))),
      this.db
        .select()
        .from(s.backupDayRm)
        .where(and(eq(s.backupDayRm.tenantId, T), eq(s.backupDayRm.accountId, accountId), gte(s.backupDayRm.day, panamaDay(b.start)), lte(s.backupDayRm.day, panamaDay(new Date(b.end.getTime() - 1))))),
      this.db.select().from(s.deviceCountRm).where(and(eq(s.deviceCountRm.tenantId, T), eq(s.deviceCountRm.accountId, accountId), eq(s.deviceCountRm.period, period))),
      this.db.select().from(s.equipmentRm).where(and(eq(s.equipmentRm.tenantId, T), eq(s.equipmentRm.accountId, accountId))),
      this.db.select().from(s.invoiceRm).where(and(eq(s.invoiceRm.tenantId, T), eq(s.invoiceRm.accountId, accountId))),
      this.db.select().from(s.creditNoteRm).where(and(eq(s.creditNoteRm.tenantId, T), eq(s.creditNoteRm.accountId, accountId), inPeriod(s.creditNoteRm.issuedAt))),
      this.db.select().from(s.m365ChangeRm).where(and(eq(s.m365ChangeRm.tenantId, T), eq(s.m365ChangeRm.accountId, accountId), lt(s.m365ChangeRm.at, b.end))).orderBy(asc(s.m365ChangeRm.at)),
      this.db
        .select({ id: s.accessLog.id, at: s.accessLog.at, source: s.accessLog.source, actorKind: s.accessLog.actorKind })
        .from(s.accessLog)
        .where(and(eq(s.accessLog.tenantId, T), eq(s.accessLog.accountId, accountId), inPeriod(s.accessLog.at))),
    ]);
    return {
      account: { accountId: account.accountId, company: account.company, ruc: account.ruc, dv: account.dv, status: account.status },
      period,
      generatedAt: x.generatedAt,
      envName: this.env.ENV_NAME,
      late: x.late,
      freshness: x.freshness,
      issuer: { whatsappDisplay: this.env.VIJOR_WHATSAPP_DISPLAY, name: this.env.ISSUER_NAME, ruc: this.env.ISSUER_RUC, dv: this.env.ISSUER_DV },
      contracts,
      tickets,
      visits,
      alerts,
      linkIncidents,
      backupDays,
      deviceCount: deviceRows[0]?.count ?? null,
      equipment,
      invoices,
      creditNotes,
      m365Changes,
      accessEntries,
    };
  }

  /** `GET /dev/reports/preview`: the model computed now, nothing stored. */
  async preview(accountId: string, period: string, now = new Date()): Promise<ReportModel> {
    const input = await this.loadInput(accountId, period, { generatedAt: now, late: false, freshness: "ok" });
    if (!input) throw fail.notFound(NOT_FOUND.account);
    return buildReport(input);
  }

  /**
   * F6.4–F6.7 for one claimed row: model → HTML → Gotenberg → Garage (outside any transaction), then one transaction
   * with the stored result and `reportes.reporte_mensual.generado`; any failure → backoff, or `fallido` + event after
   * REPORT_MAX_ATTEMPTS. `simulateFailure` (dev only, demo step 11) makes the render step throw.
   */
  async generate(row: ReportRow, now: Date, freshness: Freshness, opts: { simulateFailure?: boolean | undefined } = {}): Promise<Outcome> {
    const account = await this.account(row.accountId);
    const company = account?.company ?? "Cliente";
    try {
      const input = await this.loadInput(row.accountId, row.period, { generatedAt: now, late: row.late, freshness });
      if (!input) throw new Error("account_rm missing");
      const model = buildReport(input);
      const html = renderReportHtml(model);
      if (opts.simulateFailure) throw new Error("Falla simulada al generar el PDF (desarrollo)");
      const pdf = await this.pdf.fromHtml(html);
      const key = `${row.accountId}/${row.period}/${row.id}.pdf`;
      await this.storage.put("reportes", key, pdf, "application/pdf");
      const sha256 = createHash("sha256").update(pdf).digest("hex");
      const stored = await this.db.transaction(async (tx) => {
        const [done] = await tx
          .update(schema.monthlyReports)
          .set({
            status: "generado",
            pdfKey: key,
            sha256,
            bytes: pdf.length,
            summary: model.summary,
            data: model,
            generatedAt: now,
            leaseUntil: null,
            lastError: null,
            updatedAt: new Date(),
            updatedBy: "system",
          })
          .where(and(eq(schema.monthlyReports.id, row.id), inArray(schema.monthlyReports.status, ["pendiente", "reintento"])))
          .returning();
        if (!done) return false;
        await this.outbox.enqueue(
          tx,
          ReporteMensualGenerado,
          {
            reportId: done.id,
            accountId: done.accountId,
            company,
            period: done.period,
            periodLabel: model.periodLabel,
            dueAt: done.dueAt.toISOString(),
            generatedAt: now.toISOString(),
            late: done.late,
            pdfKey: key,
            sha256,
            link: { url: this.linkUrl(done), expiresAt: done.tokenExpiresAt.toISOString() },
            portalUrl: `${this.env.PORTAL_URL}/reportes`,
            summary: model.summary,
            testData: model.testData,
          },
          { correlationId: done.correlationId, actor: { kind: "system" } },
        );
        return true;
      });
      return stored ? "generado" : "reintento";
    } catch (err) {
      this.log.warn({ err, reportId: row.id, accountId: row.accountId, attempt: row.attempts }, "monthly report not generated");
      return this.recordFailure(row, now, company, errorText(err));
    }
  }

  linkUrl(r: Pick<ReportRow, "id" | "publicToken">): string {
    return `${this.env.PORTAL_URL}/r/${r.id}?token=${r.publicToken}`;
  }

  private async recordFailure(row: ReportRow, now: Date, company: string, error: string): Promise<Outcome> {
    const final = row.attempts >= this.env.REPORT_MAX_ATTEMPTS;
    return this.db.transaction(async (tx) => {
      const [upd] = await tx
        .update(schema.monthlyReports)
        .set({
          status: final ? "fallido" : "reintento",
          lastError: error,
          leaseUntil: null,
          nextAttemptAt: final ? row.nextAttemptAt : new Date(now.getTime() + backoffMinutes(row.attempts) * MINUTE),
          updatedAt: new Date(),
          updatedBy: "system",
        })
        .where(and(eq(schema.monthlyReports.id, row.id), inArray(schema.monthlyReports.status, ["pendiente", "reintento"])))
        .returning();
      if (upd && final) {
        await this.outbox.enqueue(
          tx,
          ReporteMensualFallido,
          { reportId: row.id, accountId: row.accountId, company, period: row.period, attempts: row.attempts, error, at: now.toISOString() },
          { correlationId: row.correlationId, actor: { kind: "system" } },
        );
      }
      return final ? "fallido" : "reintento";
    });
  }

  // ── delivery (notificaciones → reportes) ──────────────────────────────────
  /** D22: `mensaje.enviado` of the customer template with `correlation.reportId` → `delivered_<channel>_at` (first wins). */
  async onMessageSent(tx: RepTx, p: PayloadOf<typeof MensajeEnviado>, at: Date): Promise<void> {
    const reportId = p.correlation.reportId;
    if (!reportId || (p.templateCode !== undefined && p.templateCode !== "reporte_mensual")) return;
    const t = schema.monthlyReports;
    const where = and(eq(t.id, reportId), eq(t.tenantId, this.tenant));
    if (p.channel === "whatsapp") await tx.update(t).set({ deliveredWhatsappAt: sql`coalesce(${t.deliveredWhatsappAt}, ${at})`, updatedAt: new Date() }).where(where);
    else await tx.update(t).set({ deliveredEmailAt: sql`coalesce(${t.deliveredEmailAt}, ${at})`, updatedAt: new Date() }).where(where);
  }

  /** `mensaje.fallido` of a customer report message (internal alerts carry no `accountId`) → `delivery_errors[channel]`. */
  async onMessageFailed(tx: RepTx, p: PayloadOf<typeof MensajeFallido>): Promise<void> {
    const reportId = p.correlation.reportId;
    if (!reportId || !p.correlation.accountId) return;
    const t = schema.monthlyReports;
    const patch = JSON.stringify({ [p.channel]: p.error.slice(0, 300) });
    await tx
      .update(t)
      .set({ deliveryErrors: sql`${t.deliveryErrors} || ${patch}::jsonb`, updatedAt: new Date() })
      .where(and(eq(t.id, reportId), eq(t.tenantId, this.tenant)));
  }

  // ── reads ──────────────────────────────────────────────────────────────────
  async portalList(accountId: string) {
    const rows = await this.db
      .select()
      .from(schema.monthlyReports)
      .where(and(eq(schema.monthlyReports.tenantId, this.tenant), eq(schema.monthlyReports.accountId, accountId), eq(schema.monthlyReports.status, "generado")))
      .orderBy(desc(schema.monthlyReports.period));
    return rows.map(portalReportView);
  }

  async accountReports(accountId: string) {
    const [rows, account] = await Promise.all([
      this.db
        .select()
        .from(schema.monthlyReports)
        .where(and(eq(schema.monthlyReports.tenantId, this.tenant), eq(schema.monthlyReports.accountId, accountId)))
        .orderBy(desc(schema.monthlyReports.period)),
      this.account(accountId),
    ]);
    return rows.map((r) => staffReportView(r, account));
  }

  async list(q: { period?: string | undefined; status?: ReportRow["status"] | undefined }) {
    const t = schema.monthlyReports;
    const where: (SQL | undefined)[] = [eq(t.tenantId, this.tenant)];
    if (q.period) where.push(eq(t.period, q.period));
    if (q.status) where.push(eq(t.status, q.status));
    const rows = await this.db
      .select({ r: t, a: schema.accountRm })
      .from(t)
      .leftJoin(schema.accountRm, and(eq(schema.accountRm.accountId, t.accountId), eq(schema.accountRm.tenantId, this.tenant)))
      .where(and(...where))
      .orderBy(desc(t.period), desc(t.createdAt))
      .limit(500);
    return rows.map(({ r, a }) => staffListView(r, a));
  }

  /** A generated report of the tenant (and of `accountId` when given); null otherwise. */
  async findGenerated(id: string, accountId?: string): Promise<ReportRow | null> {
    const t = schema.monthlyReports;
    const [row] = await this.db
      .select()
      .from(t)
      .where(and(eq(t.id, id), eq(t.tenantId, this.tenant), eq(t.status, "generado"), accountId ? eq(t.accountId, accountId) : undefined));
    return row?.pdfKey ? row : null;
  }

  async pdfOf(row: ReportRow): Promise<Buffer> {
    if (!row.pdfKey) throw fail.notFound(NOT_FOUND.report);
    return this.storage.get("reportes", row.pdfKey);
  }

  /** `GET /public/reports/:id/pdf?token=` (F6.8): 404 on a wrong token, an expired link or a report not generated. */
  async publicReport(id: string, token: string | undefined, now = new Date()): Promise<ReportRow> {
    const row = await this.findGenerated(id);
    if (!row || !tokenMatches(token, row.publicToken) || row.tokenExpiresAt.getTime() <= now.getTime()) throw fail.notFound(NOT_FOUND.report);
    return row;
  }

  async counts(): Promise<{ pending: number; failed: number }> {
    const t = schema.monthlyReports;
    const rows = await this.db
      .select({ status: t.status, n: sql<number>`count(*)::int` })
      .from(t)
      .where(and(eq(t.tenantId, this.tenant), inArray(t.status, ["pendiente", "reintento", "fallido"])))
      .groupBy(t.status);
    const n = (s: string) => rows.filter((r) => r.status === s).reduce((a, r) => a + Number(r.n), 0);
    return { pending: n("pendiente") + n("reintento"), failed: n("fallido") };
  }
}
