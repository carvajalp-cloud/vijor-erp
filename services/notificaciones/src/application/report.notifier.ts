import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import type { PayloadOf, ReporteMensualFallido, ReporteMensualGenerado } from "@vijor/events";
import { ENV, LOGGER, type Logger } from "@vijor/service-kit";

import {
  accountReportsLink,
  firstText,
  fmtAmount,
  fmtDate,
  periodLabel,
  reportTestNote,
  slaText,
  technicalLine,
} from "../domain/templates.js";
import type { NotificacionesEnv } from "../infrastructure/adapters.js";

import type { EventMeta } from "./event-meta.js";
import { type Correlation, type NotifTx, NotifyService } from "./notify.service.js";

/** settings key of the reportes replay cutover (CONTRACT §11.3, N2 pattern): the new durable replays its stream once. */
export const REPORTES_EVENTS_SINCE = "reportes_events_since";

/** `Correlation` plus the Phase-5 `reportId` (accepted by `correlationRefsSchema`, §3.5). */
type ReportCorrelation = Correlation & { reportId: string };

/**
 * Monthly report delivery (CONTRACT D22, D23, §11): `reportes.reporte_mensual.generado` → `reporte_mensual` to the
 * account's WhatsApp and billing e-mail (dedupe `reporte_mensual:<reportId>:<channel>`, correlation
 * `{ accountId, reportId }`, `templateCode` `reporte_mensual`; `link` and `portalUrl` taken from the event as is;
 * reportes marks the delivery from `mensaje.enviado` by `correlation.reportId` + that template code);
 * `reportes.reporte_mensual.fallido` → internal `reporte_mensual_fallido` (no `accountId`, correlation `{ reportId }`).
 * Phase 8: the report is commercial; the e-mail (v2) adds `technicalLine` (link to the NetOps technical report, optional
 * `technicalReport` of the event) and no longer carries `backupText`; the WhatsApp row stays v1 until Meta approves v2.
 * A missing account_rm row or recipient logs a `warn` and returns (never throws: the event would loop to the DLQ).
 */
@Injectable()
export class ReportNotifier implements OnModuleInit {
  constructor(
    @Inject(NotifyService) private readonly notify: NotifyService,
    @Inject(ENV) private readonly env: NotificacionesEnv,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  async onModuleInit() {
    await this.notify.ensureCutover(REPORTES_EVENTS_SINCE, new Date());
  }

  /** reportes.reporte_mensual.generado → reporte_mensual (WhatsApp + e-mail). */
  async onReportGenerated(tx: NotifTx, p: PayloadOf<typeof ReporteMensualGenerado>, meta: EventMeta): Promise<void> {
    if (await this.beforeCutover(tx, meta, p.reportId)) return;
    const account = await this.notify.account(tx, p.accountId);
    if (!account) {
      this.log.warn({ accountId: p.accountId, reportId: p.reportId, template: "reporte_mensual" }, "monthly report for an account without account_rm row; customer message skipped");
      return;
    }
    const s = p.summary;
    const variables: Record<string, string | number> = {
      company: firstText(p.company, account.company) ?? "cliente",
      periodLabel: p.periodLabel,
      ticketsResolved: s.ticketsResolved,
      visitsDone: s.visitsDone,
      slaText: slaText(s.slaMetPercent),
      // §19 M11: only what is already overdue, never the not-yet-due day-1 invoice
      overdueBalance: fmtAmount(s.overdueBalance.amount),
      // both customer links come from the event as is: reportes builds them from its PORTAL_URL
      // (`link.url` = `${PORTAL_URL}/r/<id>?token=…`, `portalUrl` = `${PORTAL_URL}/reportes`)
      link: p.link.url,
      expires: fmtDate(p.link.expiresAt),
      portalUrl: p.portalUrl,
      testNote: reportTestNote(p.testData),
      // Phase 8: e-mail v2 links the NetOps technical report when reportes has one; the WhatsApp row (v1) has no such slot
      technicalLine: technicalLine(p.technicalReport?.url),
    };
    const correlation: ReportCorrelation = { accountId: p.accountId, reportId: p.reportId };
    const base = `reporte_mensual:${p.reportId}`;
    if (account.whatsapp) {
      await this.notify.queue(tx, { channel: "whatsapp", to: account.whatsapp, templateCode: "reporte_mensual", variables, correlation, dedupeKey: `${base}:whatsapp` });
    } else {
      this.log.warn({ accountId: p.accountId, reportId: p.reportId, channel: "whatsapp" }, "account without WhatsApp; monthly report channel skipped");
    }
    if (account.billingEmail) {
      await this.notify.queue(tx, { channel: "email", to: account.billingEmail, templateCode: "reporte_mensual", variables, correlation, dedupeKey: `${base}:email` });
    } else {
      this.log.warn({ accountId: p.accountId, reportId: p.reportId, channel: "email" }, "account without billing e-mail; monthly report channel skipped");
    }
  }

  /** reportes.reporte_mensual.fallido → internal reporte_mensual_fallido on both staff channels. */
  async onReportFailed(tx: NotifTx, p: PayloadOf<typeof ReporteMensualFallido>, meta: EventMeta): Promise<void> {
    if (await this.beforeCutover(tx, meta, p.reportId)) return;
    const correlation: ReportCorrelation = { reportId: p.reportId };
    await this.notify.queueInternal(
      tx,
      "reporte_mensual_fallido",
      { periodLabel: periodLabel(p.period), company: p.company, attempts: p.attempts, error: p.error, link: accountReportsLink(this.env.ERP_URL, p.accountId) },
      (ch) => `reporte_mensual_fallido:${p.reportId}:${ch}`,
      correlation,
    );
  }

  /** Events older than this service's first boot with the reportes consumer are skipped (the new durable replays once). */
  private async beforeCutover(tx: NotifTx, meta: EventMeta, ref: string): Promise<boolean> {
    const since = await this.notify.cutover(tx, REPORTES_EVENTS_SINCE);
    if (!since || Date.parse(meta.occurredAt) >= since.getTime()) return false;
    this.log.info({ occurredAt: meta.occurredAt, ref }, "pre-cutover reportes event skipped");
    return true;
  }
}
