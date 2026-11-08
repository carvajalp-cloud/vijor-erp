import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import type { ConsentimientoCambiado, MensajeSolicitado, PayloadOf } from "@vijor/events";
import { LOGGER, type Logger } from "@vijor/service-kit";

import { marketingEmailHeaders, suppressionAddress } from "../domain/optout.js";
import { MARKETING_TEMPLATE_CODE } from "../domain/templates.js";

import type { EventMeta } from "./event-meta.js";
import { type Correlation, type NotifTx, NotifyService, SUPPRESSED } from "./notify.service.js";

/** settings key of the mercadeo replay cutover (§3.7, §18.1): only `mensaje.solicitado` honours it. */
export const MERCADEO_EVENTS_SINCE = "mercadeo_events_since";

/** Subject of a mercadeo e-mail sent without one (the schema allows it; an e-mail always has a subject). */
export const MARKETING_DEFAULT_SUBJECT = "Vijor Networks";

/**
 * mercadeo → notificaciones (CONTRACT D18, D25–D27, §6, §7.3, §12.2). notificaciones is the only sender of marketing
 * messages: it applies `WHATSAPP_MODE` / `EMAIL_MODE` (simulated outside prod) and its suppression list, which only ever
 * applies to `mercadeo_mensaje` (transactional messages are never suppressed).
 */
@Injectable()
export class MarketingNotifier implements OnModuleInit {
  constructor(
    @Inject(NotifyService) private readonly notify: NotifyService,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  async onModuleInit() {
    await this.notify.ensureCutover(MERCADEO_EVENTS_SINCE, new Date());
  }

  /**
   * mercadeo.mensaje.solicitado → one `mercadeo_mensaje` row (dedupe `mercadeo:<sendId>:<channel>`, correlation
   * `{ leadId?, accountId?, sendId }`). A suppressed address gets a `failed` row (error `baja`) and `mensaje.fallido`
   * at once, so mercadeo records the outcome of the send. Pre-cutover events (the durable's first replay) send nothing.
   */
  async onMessageRequested(tx: NotifTx, p: PayloadOf<typeof MensajeSolicitado>, meta: EventMeta): Promise<void> {
    const since = await this.notify.cutover(tx, MERCADEO_EVENTS_SINCE);
    if (since && Date.parse(meta.occurredAt) < since.getTime()) {
      this.log.info({ occurredAt: meta.occurredAt, sendId: p.sendId }, "pre-cutover mercadeo message skipped");
      return;
    }
    const dedupeKey = `mercadeo:${p.sendId}:${p.channel}`;
    if (await this.notify.findByDedupe(tx, dedupeKey)) return;
    const to = suppressionAddress(p.channel, p.to);
    const suppressed = await this.notify.isSuppressed(tx, p.channel, to);
    const email = p.channel === "email";
    // channel-specific fields (agreed with mercadeo): subject + unsubscribeUrl only on e-mail, waTemplate only on WhatsApp
    const variables: Record<string, string> = {
      body: p.body,
      purpose: p.purpose,
      ...(email ? { subject: p.subject ?? MARKETING_DEFAULT_SUBJECT } : {}),
      ...(email && p.unsubscribeUrl ? { unsubscribeUrl: p.unsubscribeUrl } : {}),
      ...(p.campaignId ? { campaignId: p.campaignId } : {}),
      ...(p.sequenceCode ? { sequenceCode: p.sequenceCode } : {}),
    };
    const extra: Record<string, unknown> = {
      ...(!email && p.waTemplate ? { waTemplate: p.waTemplate } : {}),
      // what the dispatcher will send, kept on the row (simulated mode sends no header)
      ...(email ? { headers: marketingEmailHeaders(p.unsubscribeUrl, this.notify.marketingReplyTo()) } : {}),
    };
    const correlation: Correlation = {
      ...(p.correlation.leadId ? { leadId: p.correlation.leadId } : {}),
      ...(p.correlation.accountId ? { accountId: p.correlation.accountId } : {}),
      sendId: p.sendId,
    };
    await this.notify.queue(tx, {
      channel: p.channel,
      to,
      templateCode: MARKETING_TEMPLATE_CODE,
      variables,
      extra,
      correlation,
      dedupeKey,
      ...(suppressed ? { failWith: SUPPRESSED } : {}),
    });
    if (suppressed) this.log.info({ sendId: p.sendId, channel: p.channel }, "mercadeo message to a suppressed address; failed baja");
  }

  /**
   * mercadeo.consentimiento.cambiado (no cutover: a replay always converges): `baja` → suppression upsert guarded by
   * `last_event_at`; `aceptado` → the suppression is removed when this event is not older than its last event.
   */
  async onConsentChanged(tx: NotifTx, p: PayloadOf<typeof ConsentimientoCambiado>, _meta: EventMeta): Promise<void> {
    const at = new Date(p.at);
    if (p.status === "baja") {
      await this.notify.suppress(tx, { channel: p.channel, address: p.address, source: p.source, at });
    } else {
      await this.notify.unsuppress(tx, { channel: p.channel, address: p.address, at });
    }
  }
}
