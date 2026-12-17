import { Inject, Injectable } from "@nestjs/common";
import {
  type IncidenteSeguridadAviso,
  type PayloadOf,
  type ReclamoAviso,
  SECURITY_CONTACT_ROLE,
  type SlaEscalado,
  type SlaIncumplido,
  type TicketActualizado,
  type TicketCerrado,
  type TicketCreado,
  type TicketResuelto,
  type VisitaAnulada,
  type VisitaConfirmada,
  type VisitaEnCamino,
  type VisitaSinCheckin,
} from "@vijor/events";
import { ENV, LOGGER, type Logger } from "@vijor/service-kit";

import {
  MEASURES_FALLBACK,
  PERSONAL_DATA_LABEL,
  PRIORITY_LABEL,
  SECURITY_INTERNAL_STAGE_LABEL,
  SLA_KIND_LABEL,
  SUMMARY_FALLBACK,
  ackHoursNote,
  claimStageText,
  firstText,
  fmtDay,
  fmtRange,
  fmtWhen,
  openedHoursNote,
  securityPlazo,
  summaryLine,
  ticketLink,
  waId,
} from "../domain/templates.js";
import { replyExcerpt } from "../domain/whatsapp.js";
import type { NotificacionesEnv } from "../infrastructure/adapters.js";

import type { EventMeta } from "./event-meta.js";
import { type AccountRmRow, type Correlation, type NotifTx, NotifyService, contactsOf } from "./notify.service.js";

type Channel = "whatsapp" | "email";
type Vars = Record<string, string | number>;

const OPEN_STATUSES: ReadonlySet<string> = new Set(["nuevo", "asignado", "en_proceso", "esperando_cliente", "en_sitio"]);

/** Customer messages carry the ticket and, when known, the account (REQ-21: UUIDs only). */
function customerCorrelation(ticketId: string, accountId: string | undefined): Correlation {
  return { ticketId, ...(accountId ? { accountId } : {}) };
}

/**
 * Every Phase-3 message (CONTRACT §8): help-desk notices to the customer and the internal alerts. Each message has a
 * business dedupe key, so a redelivered or replayed event writes nothing new. Phase 8 (ADR-0016): link notices, carrier
 * claims and probe-control alerts left with the monitoreo service; Vijor NetOps sends them from its own WhatsApp.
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
    // A1 (D28): the security hint alerts the staff at any hour, independent of notifyCustomer
    const hint = p.classification?.suspectedSecurity;
    if (hint && p.kind !== "incidente_seguridad") await this.securityHint(tx, p.ticketId, p.number, p.company, p.accountId, hint);
    if (!p.notifyCustomer) return;
    if (!p.customerWhatsapp) {
      this.log.warn({ ticketId: p.ticketId, template: "ticket_abierto" }, "ticket without a customer WhatsApp; nothing sent");
      return;
    }
    const account = p.accountId ? await this.notify.account(tx, p.accountId) : undefined;
    const name = this.customerName(p.requester?.name, account, p.company);
    // Phase 4 (§7.4, P16): a suspended account is told the ticket waits for the payment (security incidents are attended as usual)
    const suspended = account?.status === "suspendido" && p.kind !== "incidente_seguridad";
    await this.notify.queue(tx, {
      channel: "whatsapp",
      to: p.customerWhatsapp,
      templateCode: suspended ? "ticket_abierto_suspendida" : "ticket_abierto",
      variables: suspended ? { name, number: p.number } : { name, number: p.number, hoursNote: openedHoursNote(p.openedAt, p.slaClockStartsAt) },
      correlation: customerCorrelation(p.ticketId, p.accountId),
      dedupeKey: `ticket_abierto:${p.ticketId}`,
    });
  }

  /** F1.5 / F1.7: staff reply (always delivered, N16) and the throttled follow-up acknowledgement (N17). */
  async onTicketUpdated(tx: NotifTx, p: PayloadOf<typeof TicketActualizado>, _meta: EventMeta): Promise<void> {
    // a customer follow-up (also the adoption of a conversation, N41) or a reopening rebinds the thread
    const rebinds = p.change === "mensaje_cliente" || p.change === "reapertura";
    if (rebinds && p.conversationId && OPEN_STATUSES.has(p.status)) await this.notify.bindTicket(tx, p.conversationId, p.ticketId);
    if (p.suspectedSecurity && p.kind !== "incidente_seguridad") await this.securityHint(tx, p.ticketId, p.number, undefined, p.accountId, p.suspectedSecurity);
    const ref = p.eventRef ?? `${p.ticketId}:${p.at}`;
    if (p.change === "respuesta") {
      if (!p.customerWhatsapp || !p.replyText) {
        this.log.warn({ ticketId: p.ticketId, template: "ticket_respuesta" }, "staff reply without destination or text; nothing sent");
        return;
      }
      // `name` and `excerpt` feed the Meta template outside the 24-hour window (TICKET_REPLY_WA_BODY); the free text uses body/agent/number
      const account = p.accountId ? await this.notify.account(tx, p.accountId) : undefined;
      await this.notify.queue(tx, {
        channel: "whatsapp",
        to: p.customerWhatsapp,
        templateCode: "ticket_respuesta",
        variables: { body: p.replyText, agent: firstText(p.replyAuthor) ?? "Soporte", number: p.number, name: this.customerName(undefined, account, undefined), excerpt: replyExcerpt(p.replyText) },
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
    // Plan B (CSAT, ITIL): one satisfaction question per ticket; the 1–5 answer is caught by NotifyService.inbound
    await this.notify.queue(tx, {
      channel: "whatsapp",
      to: p.customerWhatsapp,
      templateCode: "encuesta_satisfaccion",
      variables: { number: p.number },
      correlation: customerCorrelation(p.ticketId, p.accountId),
      dedupeKey: `encuesta_satisfaccion:${p.ticketId}`,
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

  /** O12: "Voy en camino" → the customer's WhatsApp (account or lead), sent without authorization (VISIT_AUTO_CODES). */
  async onVisitEnRoute(tx: NotifTx, p: PayloadOf<typeof VisitaEnCamino>, _meta: EventMeta): Promise<void> {
    let to: string | undefined;
    let name = "cliente";
    if (p.accountId) {
      const account = await this.notify.account(tx, p.accountId);
      to = firstText(account?.whatsapp ?? undefined);
      name = this.customerName(undefined, account, undefined);
    } else if (p.leadId) {
      const lead = await this.notify.lead(p.leadId);
      to = firstText(lead?.phone ?? undefined);
      name = firstText(lead?.name ?? undefined) ?? name;
    }
    if (!to) {
      this.log.warn({ visitId: p.visitId }, "technician on the way but the customer has no WhatsApp; nothing sent");
      return;
    }
    await this.notify.queue(tx, {
      channel: "whatsapp",
      to,
      templateCode: "visita_en_camino",
      variables: { name, technician: p.technicianName, address: p.address },
      correlation: { visitId: p.visitId, ...(p.accountId ? { accountId: p.accountId } : {}), ...(p.leadId ? { leadId: p.leadId } : {}), ...(p.ticketId ? { ticketId: p.ticketId } : {}) },
      dedupeKey: `visita_en_camino:${p.visitId}`,
    });
  }

  /** Plan B: a cancelled customer visit (a visit message: it leaves without the first-contact authorization). */
  async onVisitCancelled(tx: NotifTx, p: PayloadOf<typeof VisitaAnulada>, _meta: EventMeta): Promise<void> {
    if (new Date(p.scheduledAt).getTime() < Date.now() - 3_600_000) return; // a past visit closed late: nothing to tell
    const account = await this.notify.account(tx, p.accountId);
    const to = firstText(account?.whatsapp ?? undefined);
    if (!to) return;
    await this.notify.queue(tx, {
      channel: "whatsapp",
      to,
      templateCode: "visita_cancelada",
      variables: { name: this.customerName(undefined, account, undefined), day: fmtDay(p.scheduledAt) },
      correlation: { visitId: p.visitId, accountId: p.accountId, ...(p.ticketId ? { ticketId: p.ticketId } : {}) },
      dedupeKey: `visita_cancelada:${p.visitId}`,
    });
  }

  // ── security incidents (A1, D27–D29) ───────────────────────────────────────

  /**
   * One stage of the 72-hour clock: `confirmado` → the customer notice (WhatsApp + the billing e-mail and every security
   * contact) and the internal alert; `recordatorio_*` → the customer reminder; `alerta_66h` / `vencido` → internal only.
   * Sent at any hour and regardless of notify_customer; e-mail is the guaranteed channel.
   */
  async onSecurityNotice(tx: NotifTx, p: PayloadOf<typeof IncidenteSeguridadAviso>, meta: EventMeta): Promise<void> {
    const account = await this.notify.account(tx, p.accountId);
    const deadline = fmtWhen(p.deadlineAt);
    const reminder = p.stage === "recordatorio_24h" || p.stage === "recordatorio_48h";
    if (p.stage === "confirmado" || reminder) {
      const templateCode = reminder ? "incidente_seguridad_recordatorio" : "incidente_seguridad_aviso";
      const vars: Vars = {
        name: this.customerName(p.contactName, account, p.company),
        company: firstText(p.company, account?.company) ?? "tu empresa",
        number: p.number,
        knownAt: fmtWhen(p.knownAt),
        deadline,
        plazo: securityPlazo(p.deadlineAt, meta.occurredAt),
        hoursLeft: p.hoursLeft,
        summary: firstText(p.summary) ?? SUMMARY_FALLBACK,
        measures: firstText(p.measures) ?? MEASURES_FALLBACK,
        personalData: PERSONAL_DATA_LABEL[p.personalData],
      };
      const base = reminder ? `incidente_seguridad_recordatorio:${p.ticketId}:${p.stage}` : `incidente_seguridad_aviso:${p.ticketId}`;
      const correlation = customerCorrelation(p.ticketId, p.accountId);
      const wa = firstText(p.customerWhatsapp, account?.whatsapp);
      if (wa) {
        await this.notify.queue(tx, { channel: "whatsapp", to: wa, templateCode, variables: vars, correlation, dedupeKey: `${base}:whatsapp:${waId(wa)}` });
      } else {
        this.log.warn({ ticketId: p.ticketId, accountId: p.accountId, template: templateCode }, "security notice without a customer WhatsApp; e-mail only");
      }
      const emails = this.securityEmails(account);
      if (emails.length === 0) this.log.warn({ ticketId: p.ticketId, accountId: p.accountId, template: templateCode }, "security notice without a customer e-mail (no account_rm row or billing e-mail)");
      for (const to of emails) await this.notify.queue(tx, { channel: "email", to, templateCode, variables: vars, correlation, dedupeKey: `${base}:email:${to}` });
    }
    if (p.stage === "recordatorio_24h" || p.stage === "recordatorio_48h") return;
    const stage = p.stage;
    await this.notify.queueInternal(
      tx,
      "incidente_seguridad_interno",
      { number: p.number, company: firstText(p.company, account?.company) ?? "cliente sin cuenta", stage: SECURITY_INTERNAL_STAGE_LABEL[stage], deadline, link: ticketLink(this.env.ERP_URL, p.ticketId) },
      (ch) => `incidente_seguridad_interno:${p.ticketId}:${stage}:${ch}`,
      { ticketId: p.ticketId },
    );
  }

  /**
   * A2 `mesa.reclamo.aviso.v1`: por_vencer / ultimo_dia → the team (reclamo_por_vencer); vencido → the team and the owner
   * (reclamo_vencido). Internal only, never the customer; one message per stage and recipient (dedupe keys).
   */
  async onClaimNotice(tx: NotifTx, p: PayloadOf<typeof ReclamoAviso>, _meta: EventMeta): Promise<void> {
    const account = p.accountId ? await this.notify.account(tx, p.accountId) : undefined;
    const vars: Vars = {
      claimNumber: p.claimNumber,
      number: p.number,
      company: firstText(p.company, account?.company) ?? "cliente sin cuenta",
      due: fmtDay(new Date(new Date(p.dueAt).getTime() - 1).toISOString()),
      subject: firstText(p.subject) ?? "—",
      link: ticketLink(this.env.ERP_URL, p.ticketId),
      ...(p.stage === "vencido" ? {} : { stage: claimStageText(p.stage, p.businessDaysLeft) }),
    };
    const code = p.stage === "vencido" ? "reclamo_vencido" : "reclamo_por_vencer";
    const correlation: Correlation = { ticketId: p.ticketId };
    await this.notify.queueInternal(tx, code, vars, (ch) => `reclamo:${p.ticketId}:${p.stage}:${ch}`, correlation);
    if (p.stage !== "vencido") return;
    const owner: [Channel, string | undefined][] = [
      ["whatsapp", this.env.NOTIF_OWNER_WHATSAPP],
      ["email", this.env.NOTIF_OWNER_EMAIL],
    ];
    for (const [channel, to] of owner) {
      if (!to) {
        this.log.warn({ ticketId: p.ticketId, template: code, channel }, "owner recipient not configured (NOTIF_OWNER_*): only the team got the overdue claim");
        continue;
      }
      await this.notify.queue(tx, { channel, to, templateCode: code, variables: vars, correlation, dedupeKey: `reclamo:${p.ticketId}:vencido:dueno:${channel}` });
    }
  }

  /** The billing e-mail plus every contact e-mail with role SECURITY_CONTACT_ROLE, lowercased and deduplicated (D29). */
  private securityEmails(account: AccountRmRow | undefined): string[] {
    if (!account) return [];
    const all = [account.billingEmail, ...contactsOf(account.contacts).filter((c) => c.role === SECURITY_CONTACT_ROLE).map((c) => c.email)];
    const out: string[] = [];
    for (const e of all) {
      const t = e?.trim().toLowerCase();
      if (t && !out.includes(t)) out.push(t);
    }
    return out;
  }

  /** D28: the hint never changes the ticket; the staff are told once per ticket, at any hour. */
  private async securityHint(tx: NotifTx, ticketId: string, number: string, company: string | undefined, accountId: string | undefined, matched: string): Promise<void> {
    await this.notify.queueInternal(
      tx,
      "incidente_seguridad_posible",
      { number, company: await this.companyOf(tx, company, accountId, "cliente sin cuenta"), matched, link: ticketLink(this.env.ERP_URL, ticketId) },
      (ch) => `incidente_seguridad_posible:${ticketId}:${ch}`,
      { ticketId },
    );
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
