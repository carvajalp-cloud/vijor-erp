import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import type { AsientoPendiente, PayloadOf, PeriodoCerrado, PeriodoReabierto } from "@vijor/events";
import { ENV, LOGGER, type Logger } from "@vijor/service-kit";

import { ACCOUNTING_KIND_LABEL, accountingLink, dayLabel, fmtAmount, pendingReasonText, periodLabel } from "../domain/templates.js";
import type { NotificacionesEnv } from "../infrastructure/adapters.js";

import type { EventMeta } from "./event-meta.js";
import { type NotifTx, NotifyService } from "./notify.service.js";

/** settings key of the contabilidad replay cutover (§3.7): the new durable replays its stream once. */
export const CONTABILIDAD_EVENTS_SINCE = "contabilidad_events_since";

/**
 * contabilidad → notificaciones (CONTRACT D4, D10, D11, O8, §12.2): internal alerts on both staff channels
 * (`queueInternal`, no accountId) plus an e-mail copy to the external accountant (`NOTIF_ACCOUNTANT_EMAIL`; unset → that
 * copy is skipped with a warn, the internal copy still goes). Every message has a business dedupe key, so a replay or a
 * redelivery writes nothing more.
 */
@Injectable()
export class AccountingNotifier implements OnModuleInit {
  constructor(
    @Inject(NotifyService) private readonly notify: NotifyService,
    @Inject(ENV) private readonly env: NotificacionesEnv,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  async onModuleInit() {
    await this.notify.ensureCutover(CONTABILIDAD_EVENTS_SINCE, new Date());
  }

  /** contabilidad.asiento.pendiente → contabilidad_asiento_pendiente (internal WhatsApp + e-mail, accountant e-mail). */
  async onPendingEntry(tx: NotifTx, p: PayloadOf<typeof AsientoPendiente>, meta: EventMeta): Promise<void> {
    if (await this.beforeCutover(tx, meta, p.sourceDocumentId)) return;
    const variables = {
      kindLabel: ACCOUNTING_KIND_LABEL[p.kind],
      document: p.documentNumber ?? p.businessKey,
      date: dayLabel(p.documentDate),
      reason: pendingReasonText(p.code, p.missingRoles),
      link: accountingLink(this.env.ERP_URL, "pendientes"),
    };
    const base = `contabilidad_asiento_pendiente:${p.sourceDocumentId}`;
    await this.notify.queueInternal(tx, "contabilidad_asiento_pendiente", variables, (ch) => `${base}:${ch}`, {});
    await this.toAccountant(tx, "contabilidad_asiento_pendiente", variables, `${base}:contador`);
  }

  /** contabilidad.periodo.cerrado → contabilidad_periodo_cerrado, e-mail only, to the accountant and the internal mailbox. */
  async onPeriodClosed(tx: NotifTx, p: PayloadOf<typeof PeriodoCerrado>, meta: EventMeta): Promise<void> {
    if (await this.beforeCutover(tx, meta, p.period)) return;
    const variables = {
      periodLabel: periodLabel(p.period),
      entries: p.entries,
      debit: fmtAmount(p.debit.amount),
      credit: fmtAmount(p.credit.amount),
      link: accountingLink(this.env.ERP_URL, `exportar&periodo=${p.period}`),
    };
    const base = `contabilidad_periodo_cerrado:${p.period}:${p.closeCount}`;
    await this.toAccountant(tx, "contabilidad_periodo_cerrado", variables, `${base}:contador`);
    await this.notify.queueInternal(tx, "contabilidad_periodo_cerrado", variables, () => `${base}:interno`, {}, ["email"]);
  }

  /** contabilidad.periodo.reabierto → contabilidad_periodo_reabierto (internal WhatsApp + e-mail, accountant e-mail). */
  async onPeriodReopened(tx: NotifTx, p: PayloadOf<typeof PeriodoReabierto>, meta: EventMeta): Promise<void> {
    if (await this.beforeCutover(tx, meta, p.period)) return;
    const variables = {
      who: p.reopenedBy.name ?? p.reopenedBy.sub,
      periodLabel: periodLabel(p.period),
      reason: p.reason,
      link: accountingLink(this.env.ERP_URL, "periodos"),
    };
    const base = `contabilidad_periodo_reabierto:${p.period}:${p.reopenedAt}`;
    await this.notify.queueInternal(tx, "contabilidad_periodo_reabierto", variables, (ch) => `${base}:${ch}`, {});
    await this.toAccountant(tx, "contabilidad_periodo_reabierto", variables, `${base}:contador`);
  }

  private async toAccountant(tx: NotifTx, templateCode: string, variables: Record<string, string | number>, dedupeKey: string): Promise<void> {
    const to = this.env.NOTIF_ACCOUNTANT_EMAIL;
    if (!to) {
      this.log.warn({ template: templateCode }, "NOTIF_ACCOUNTANT_EMAIL not configured; accountant copy skipped");
      return;
    }
    await this.notify.queue(tx, { channel: "email", to, templateCode, variables, correlation: {}, dedupeKey });
  }

  private async beforeCutover(tx: NotifTx, meta: EventMeta, ref: string): Promise<boolean> {
    const since = await this.notify.cutover(tx, CONTABILIDAD_EVENTS_SINCE);
    if (!since || Date.parse(meta.occurredAt) >= since.getTime()) return false;
    this.log.info({ occurredAt: meta.occurredAt, ref }, "pre-cutover contabilidad event skipped");
    return true;
  }
}
