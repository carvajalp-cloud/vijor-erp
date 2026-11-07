import { Inject, Injectable } from "@nestjs/common";
import type {
  EnlaceCaido,
  EnlaceRecuperado,
  PayloadOf,
  SlaEscalado,
  SlaIncumplido,
  SondeoEstado,
  TicketActualizado,
  TicketCerrado,
  TicketCreado,
  TicketResuelto,
  VisitaConfirmada,
  VisitaSinCheckin,
} from "@vijor/events";
import { ENV, LOGGER, type Logger } from "@vijor/service-kit";

import {
  NO_CARRIER_EMAIL_PREFIX,
  PRIORITY_LABEL,
  SLA_KIND_LABEL,
  ackHoursNote,
  firstText,
  fmtDay,
  fmtDuration,
  fmtRange,
  fmtWhen,
  openedHoursNote,
  summaryLine,
  ticketLink,
} from "../domain/templates.js";
import type { NotificacionesEnv } from "../infrastructure/adapters.js";

import type { EventMeta } from "./event-meta.js";
import { type AccountRmRow, type Correlation, MONITOREO_EVENTS_SINCE, type NotifTx, NotifyService, contactsOf } from "./notify.service.js";

type Channel = "whatsapp" | "email";
type Vars = Record<string, string | number>;

const OPEN_STATUSES: ReadonlySet<string> = new Set(["nuevo", "asignado", "en_proceso", "esperando_cliente", "en_sitio"]);

/** Customer messages carry the ticket and, when known, the account (REQ-21: UUIDs only). */
function customerCorrelation(ticketId: string, accountId: string | undefined): Correlation {
  return { ticketId, ...(accountId ? { accountId } : {}) };
}

/**
 * Every Phase-3 message (CONTRACT §8): help-desk notices to the customer, link-monitor notices and the carrier claim,
 * and the internal alerts. Each message has a business dedupe key, so a redelivered or replayed event writes nothing new.
 * A missing account_rm row or recipient → `warn` and return, never throw (the event would loop to the DLQ).
 * Internal messages never carry an accountId, so the staff number is never linked to a customer conversation.
 */
@Injectable()
export class HelpdeskNotifier {
  constructor(
    @Inject(NotifyService) private readonly notify: NotifyService,
    @Inject(ENV) private readonly env: NotificacionesEnv,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  // ── tickets (customer) ──────────────────────────────────────────────────────

  /** F1.4: binds the WhatsApp thread to the ticket and answers with the number (`notifyCustomer`, N16). */
  async onTicketCreated(tx: NotifTx, p: PayloadOf<typeof TicketCreado>, _meta: EventMeta): Promise<void> {
    if (p.conversationId) await this.notify.bindTicket(tx, p.conversationId, p.ticketId);
    if (!p.notifyCustomer) return;
    if (!p.customerWhatsapp) {
      this.log.warn({ ticketId: p.ticketId, template: "ticket_abierto" }, "ticket without a customer WhatsApp; nothing sent");
      return;
    }
    const account = p.accountId ? await this.notify.account(tx, p.accountId) : undefined;
    await this.notify.queue(tx, {
      channel: "whatsapp",
      to: p.customerWhatsapp,
      templateCode: "ticket_abierto",
      variables: { name: this.customerName(p.requester?.name, account, p.company), number: p.number, hoursNote: openedHoursNote(p.openedAt, p.slaClockStartsAt) },
      correlation: customerCorrelation(p.ticketId, p.accountId),
      dedupeKey: `ticket_abierto:${p.ticketId}`,
    });
  }

  /** F1.5 / F1.7: staff reply (always delivered, N16) and the throttled follow-up acknowledgement (N17). */
  async onTicketUpdated(tx: NotifTx, p: PayloadOf<typeof TicketActualizado>, _meta: EventMeta): Promise<void> {
    // a customer follow-up (also the adoption of a conversation, N41) or a reopening rebinds the thread
    const rebinds = p.change === "mensaje_cliente" || p.change === "reapertura";
    if (rebinds && p.conversationId && OPEN_STATUSES.has(p.status)) await this.notify.bindTicket(tx, p.conversationId, p.ticketId);
    const ref = p.eventRef ?? `${p.ticketId}:${p.at}`;
    if (p.change === "respuesta") {
      if (!p.customerWhatsapp || !p.replyText) {
        this.log.warn({ ticketId: p.ticketId, template: "ticket_respuesta" }, "staff reply without destination or text; nothing sent");
        return;
      }
      await this.notify.queue(tx, {
        channel: "whatsapp",
        to: p.customerWhatsapp,
        templateCode: "ticket_respuesta",
        variables: { body: p.replyText, agent: firstText(p.replyAuthor) ?? "Soporte", number: p.number },
        correlation: customerCorrelation(p.ticketId, p.accountId),
        dedupeKey: `ticket_respuesta:${ref}`,
      });
      return;
    }
    if (p.change !== "mensaje_cliente" || p.ackCustomer !== true || !p.notifyCustomer) return;
    if (!p.customerWhatsapp) {
      this.log.warn({ ticketId: p.ticketId, template: "ticket_mensaje_agregado" }, "ticket without a customer WhatsApp; nothing sent");
      return;
    }
    await this.notify.queue(tx, {
      channel: "whatsapp",
      to: p.customerWhatsapp,
      templateCode: "ticket_mensaje_agregado",
      variables: { number: p.number, hoursNote: ackHoursNote(p.withinBusinessHours) },
      correlation: customerCorrelation(p.ticketId, p.accountId),
      dedupeKey: `ticket_mensaje_agregado:${ref}`,
    });
  }

  /** F1.8: frees the thread and tells the customer, with the customer summary only (N33). */
  async onTicketResolved(tx: NotifTx, p: PayloadOf<typeof TicketResuelto>, _meta: EventMeta): Promise<void> {
    await this.notify.unbindTicket(tx, p.ticketId);
    if (!p.notifyCustomer) return;
    if (!p.customerWhatsapp) {
      this.log.warn({ ticketId: p.ticketId, template: "ticket_resuelto" }, "ticket without a customer WhatsApp; nothing sent");
      return;
    }
    const account = p.accountId ? await this.notify.account(tx, p.accountId) : undefined;
    await this.notify.queue(tx, {
      channel: "whatsapp",
      to: p.customerWhatsapp,
      templateCode: "ticket_resuelto",
      variables: { name: this.customerName(p.requesterName, account, p.company), number: p.number, summaryLine: summaryLine(p.customerSummary) },
      correlation: customerCorrelation(p.ticketId, p.accountId),
      dedupeKey: `ticket_resuelto:${p.ticketId}:${p.resolvedAt}`,
    });
  }

  /** F1.9: idempotent; no message. */
  async onTicketClosed(tx: NotifTx, p: PayloadOf<typeof TicketCerrado>, _meta: EventMeta): Promise<void> {
    await this.notify.unbindTicket(tx, p.ticketId);
  }

  // ── SLA and visits (internal) ───────────────────────────────────────────────

  /** F3.4: the first level (coordinador) by internal WhatsApp; later levels (admin) by WhatsApp + email (decision 32). */
  async onEscalated(tx: NotifTx, p: PayloadOf<typeof SlaEscalado>, _meta: EventMeta): Promise<void> {
    const channels: Channel[] = p.escalatedTo === "coordinador" ? ["whatsapp"] : ["whatsapp", "email"];
    await this.internal(tx, "ticket_escalado", channels, `ticket_escalado:${p.ticketId}:${p.level}`, { ticketId: p.ticketId }, {
      number: p.number,
      company: await this.companyOf(tx, p.company, p.accountId, "cliente sin cuenta"),
      priority: PRIORITY_LABEL[p.priority],
      elapsed: p.elapsedBusinessMin,
      level: p.level,
      due: fmtWhen(p.dueAt),
      subject: p.subject,
      assignee: firstText(p.assigneeName) ?? "sin asignar",
      link: ticketLink(this.env.ERP_URL, p.ticketId),
    });
  }

  /** F3.4: administración by internal WhatsApp + email. */
  async onBreached(tx: NotifTx, p: PayloadOf<typeof SlaIncumplido>, _meta: EventMeta): Promise<void> {
    await this.internal(tx, "sla_incumplido", ["whatsapp", "email"], `sla_incumplido:${p.ticketId}:${p.kind}`, { ticketId: p.ticketId }, {
      number: p.number,
      company: await this.companyOf(tx, p.company, p.accountId, "cliente sin cuenta"),
      kindLabel: SLA_KIND_LABEL[p.kind],
      due: fmtWhen(p.dueAt),
      link: ticketLink(this.env.ERP_URL, p.ticketId),
    });
  }

  /** F5.8: no check-in `graceMin` minutes after the scheduled start. */
  async onMissingCheckin(tx: NotifTx, p: PayloadOf<typeof VisitaSinCheckin>, _meta: EventMeta): Promise<void> {
    const correlation: Correlation = { visitId: p.visitId, ...(p.ticketId ? { ticketId: p.ticketId } : {}) };
    await this.internal(tx, "visita_sin_checkin", ["whatsapp", "email"], `visita_sin_checkin:${p.visitId}`, correlation, {
      technician: p.technicianName,
      company: await this.companyOf(tx, p.company, p.accountId, "sin cliente"),
      address: p.address,
      when: fmtWhen(p.expectedAt),
      grace: p.graceMin,
      number: firstText(p.ticketNumber) ?? "—",
    });
  }

  /** F4.3 / F7: a support or preventive visit of an account (the lead path stays in Consumers). */
  async onVisitConfirmedForAccount(tx: NotifTx, p: PayloadOf<typeof VisitaConfirmada>, _meta: EventMeta): Promise<void> {
    if (!p.accountId) return;
    const account = await this.notify.account(tx, p.accountId);
    if (!account) {
      this.log.warn({ visitId: p.visitId, accountId: p.accountId }, "visit confirmed for an account without account_rm row; nothing sent");
      return;
    }
    const to = firstText(p.customerWhatsapp, account.whatsapp);
    if (!to) {
      this.log.warn({ visitId: p.visitId, accountId: p.accountId }, "visit confirmed for an account without WhatsApp; nothing sent");
      return;
    }
    const preventive = p.kind === "preventiva";
    const vars: Vars = {
      name: this.customerName(p.contactName, account, undefined),
      day: fmtDay(p.at),
      range: fmtRange(p.at, p.durationMin),
      address: p.address,
      technician: p.technicianName,
    };
    await this.notify.queue(tx, {
      channel: "whatsapp",
      to,
      templateCode: preventive ? "visita_preventiva_agendada" : "visita_soporte_confirmada",
      variables: preventive ? vars : { ...vars, number: firstText(p.ticketNumber) ?? "—" },
      correlation: { visitId: p.visitId, accountId: p.accountId, ...(p.ticketId ? { ticketId: p.ticketId } : {}) },
      dedupeKey: `visita_confirmada:${p.visitId}`,
    });
  }

  // ── link monitor ────────────────────────────────────────────────────────────

  /** F11.5: customer notice + carrier claim for a new incident; a reopened incident (flap) sends nothing (N19). */
  async onLinkDown(tx: NotifTx, p: PayloadOf<typeof EnlaceCaido>, meta: EventMeta): Promise<void> {
    if (await this.beforeCutover(tx, meta, p.incidentId)) return;
    if (p.reopened) return;
    const correlation = customerCorrelation(p.ticketId, p.accountId);
    const since = fmtWhen(p.downAt);
    const account = await this.notify.account(tx, p.accountId);
    if (!account?.whatsapp) {
      this.log.warn({ incidentId: p.incidentId, accountId: p.accountId, template: "enlace_caido" }, "no account_rm row or WhatsApp for the account; customer notice skipped");
    } else {
      await this.notify.queue(tx, {
        channel: "whatsapp",
        to: account.whatsapp,
        templateCode: "enlace_caido",
        variables: { name: this.customerName(undefined, account, p.company), site: p.siteName, since },
        correlation,
        dedupeKey: `enlace_caido:${p.incidentId}`,
      });
    }
    const carrierEmail = firstText(p.carrier?.email);
    const to = carrierEmail ?? this.env.NOTIF_INTERNAL_EMAIL;
    if (!to) {
      this.log.warn({ template: "reclamo_operador", incidentId: p.incidentId }, "internal recipient not configured");
      return;
    }
    await this.notify.queue(tx, {
      channel: "email",
      to,
      templateCode: "reclamo_operador",
      variables: {
        prefix: carrierEmail ? "" : NO_CARRIER_EMAIL_PREFIX,
        carrier: firstText(p.carrier?.name) ?? "el operador",
        company: firstText(p.company, account?.company) ?? "nuestro cliente",
        circuit: firstText(p.carrier?.circuitId) ?? "sin dato",
        site: p.siteName,
        address: firstText(p.siteAddress) ?? "sin dato",
        since,
        target: p.target,
      },
      correlation,
      dedupeKey: `reclamo_operador:${p.incidentId}`,
    });
  }

  /** F11.8: after a flap the second recovery deduplicates on the same incident. */
  async onLinkRecovered(tx: NotifTx, p: PayloadOf<typeof EnlaceRecuperado>, meta: EventMeta): Promise<void> {
    if (await this.beforeCutover(tx, meta, p.incidentId)) return;
    const account = await this.notify.account(tx, p.accountId);
    if (!account?.whatsapp) {
      this.log.warn({ incidentId: p.incidentId, accountId: p.accountId, template: "enlace_recuperado" }, "no account_rm row or WhatsApp for the account; nothing sent");
      return;
    }
    await this.notify.queue(tx, {
      channel: "whatsapp",
      to: account.whatsapp,
      templateCode: "enlace_recuperado",
      variables: { name: this.customerName(undefined, account, undefined), site: p.siteName, at: fmtWhen(p.upAt), downtime: fmtDuration(p.downtimeMin) },
      correlation: customerCorrelation(p.ticketId, p.accountId),
      dedupeKey: `enlace_recuperado:${p.incidentId}`,
    });
  }

  /** F11.9 (N20): the probe control target is blind (ok=false) or answers again (ok=true); internal only. */
  async onControlState(tx: NotifTx, p: PayloadOf<typeof SondeoEstado>, meta: EventMeta): Promise<void> {
    if (await this.beforeCutover(tx, meta, undefined)) return;
    if (!p.ok) {
      await this.internal(tx, "monitoreo_sin_control", ["whatsapp", "email"], `monitoreo_sin_control:${p.since}`, {}, { target: p.controlTarget, since: fmtWhen(p.since) });
      return;
    }
    const blindMinutes = p.blindMinutes ?? Math.max(0, Math.round((Date.parse(meta.occurredAt) - Date.parse(p.since)) / 60_000));
    await this.internal(tx, "monitoreo_control_restablecido", ["whatsapp", "email"], `monitoreo_control_restablecido:${p.since}`, {}, {
      at: fmtWhen(meta.occurredAt),
      downtime: fmtDuration(blindMinutes),
    });
  }

  // ── helpers ─────────────────────────────────────────────────────────────────

  /** Internal recipients (decision 10): an unset one skips that channel with a warn and writes no row. */
  private async internal(tx: NotifTx, templateCode: string, channels: Channel[], dedupeBase: string, correlation: Correlation, variables: Vars): Promise<void> {
    for (const channel of channels) {
      const to = channel === "whatsapp" ? this.env.NOTIF_INTERNAL_WHATSAPP : this.env.NOTIF_INTERNAL_EMAIL;
      if (!to) {
        this.log.warn({ template: templateCode, channel }, "internal recipient not configured");
        continue;
      }
      await this.notify.queue(tx, { channel, to, templateCode, variables, correlation, dedupeKey: `${dedupeBase}:${channel}` });
    }
  }

  /** N2: monitoreo events older than this service's cutover are skipped (the new durable replays the stream once). */
  private async beforeCutover(tx: NotifTx, meta: EventMeta, incidentId: string | undefined): Promise<boolean> {
    const since = await this.notify.cutover(tx, MONITOREO_EVENTS_SINCE);
    if (!since || Date.parse(meta.occurredAt) >= since.getTime()) return false;
    this.log.info({ occurredAt: meta.occurredAt, incidentId }, "pre-cutover monitoreo event skipped");
    return true;
  }

  private async companyOf(tx: NotifTx, company: string | undefined, accountId: string | undefined, fallback: string): Promise<string> {
    const given = firstText(company);
    if (given) return given;
    const account = accountId ? await this.notify.account(tx, accountId) : undefined;
    return firstText(account?.company) ?? fallback;
  }

  /** §8.1 `name`: the requester/contact name, else the account's first contact, else the company. */
  private customerName(personName: string | undefined, account: AccountRmRow | undefined, company: string | undefined): string {
    return firstText(personName, contactsOf(account?.contacts)[0]?.name, company, account?.company) ?? "cliente";
  }
}
