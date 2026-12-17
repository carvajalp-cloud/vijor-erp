import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import {
  ClientesAvisoOperacion,
  ContabilidadAvisoOperacion,
  ContratoCancelado,
  ContratoEnviado,
  FacturacionAvisoOperacion,
  ContratoFirmado,
  ContratoPorVencer,
  CotizacionEnviada,
  CuentaActualizada,
  CuentaCreada,
  FirmaOtpGenerado,
  IncidenteSeguridadAviso,
  LeadActualizado,
  LeadCreado,
  type PayloadOf,
  ReclamoAviso,
  SlaEscalado,
  SlaIncumplido,
  TicketActualizado,
  TicketCerrado,
  TicketCreado,
  TicketResuelto,
  RecordatorioVentas,
  VisitaCancelada,
  VisitaConfirmada,
  VisitaAnulada,
  VisitaEnCamino,
  VisitaFormularioListo,
  VisitaExtraAnulada,
  VisitaSinCheckin,
} from "@vijor/events";
import { ENV, EventBus, JobsService, LOGGER, type Logger } from "@vijor/service-kit";

import { type EventMeta, metaOf } from "../application/event-meta.js";
import { HelpdeskNotifier } from "../application/helpdesk.notifier.js";
import { type Correlation, type NotifTx, NotifyService, contactsOf } from "../application/notify.service.js";
import { TerminationNotifier } from "../application/termination.notifier.js";
import { deadlineText, firstText, fmtDate, fmtDay, fmtRange, fmtWhen } from "../domain/templates.js";
import { adminApproval } from "../domain/whatsapp.js";
import type { NotificacionesEnv } from "../infrastructure/adapters.js";
import { safely } from "../infrastructure/jobs.js";

/** Pablo 17-12: accounts welcomed in 24 h before the next ones wait for him. */
const WELCOME_DAILY_CAP = 5;

const SERVICE_LABEL: Record<string, string> = { instalacion: "instalación nueva", soporte: "soporte en sitio", preventiva: "mantenimiento preventivo", preventa: "visita técnica" };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function firstEmail(...values: (string | null | undefined)[]): string | undefined {
  for (const v of values) if (v && EMAIL.test(v.trim())) return v.trim();
  return undefined;
}

const CHANNEL_LABEL: Record<string, string> = {
  formulario_cobertura: " para Conecta (gestión de tu internet)",
  formulario_planes: " sobre los planes de soporte",
  formulario_cotizacion: " de cotización",
  formulario_contacto: "",
};

/**
 * Every outbound message driven by ventas, mesa and clientes events (one class per service for these producers, C14;
 * facturacion has its own FacturacionConsumer → BillingNotifier, Phase 4, registered in app.module.ts; the Phase-3
 * MonitoreoConsumer was retired in Phase 8, ADR-0016). Phase-3 handlers delegate to HelpdeskNotifier; BullMQ is never awaited inside a handler (C6).
 */
@Injectable()
export class Consumers implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(NotifyService) private readonly notify: NotifyService,
    @Inject(HelpdeskNotifier) private readonly helpdesk: HelpdeskNotifier,
    @Inject(TerminationNotifier) private readonly termination: TerminationNotifier,
    @Inject(JobsService) private readonly jobs: JobsService,
    @Inject(ENV) private readonly env: NotificacionesEnv,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  onModuleInit() {
    this.jobs.define<{ visitId: string; to: string; day: string; range: string; address: string; leadId?: string }>("visit-reminder", async (d) => {
      await this.notify.inTransaction((tx) =>
        this.notify.queue(tx, {
          channel: "whatsapp",
          to: d.to,
          templateCode: "visita_recordatorio",
          variables: { day: d.day, range: d.range, address: d.address },
          correlation: { visitId: d.visitId, ...(d.leadId ? { leadId: d.leadId } : {}) },
          dedupeKey: `visita_recordatorio:${d.visitId}`,
        }),
      );
    });

    this.bus.subscribe(LeadCreado, async (e, { tx }) => {
      const p = e.payload;
      const t = tx as unknown as NotifTx;
      await this.notify.upsertLeadRm(t, { leadId: p.leadId, name: p.contact.name, phone: p.contact.phone, email: p.contact.email, company: p.company, stage: "nuevo" });
      if (p.source === "web" && p.channel.startsWith("formulario_") && p.contact.phone) {
        await this.notify.queue(t, { channel: "whatsapp", to: p.contact.phone, templateCode: "lead_recibido", variables: { name: p.contact.name, what: CHANNEL_LABEL[p.channel] ?? "" }, correlation: { leadId: p.leadId } });
      }
    });

    this.bus.subscribe(LeadActualizado, async (e, { tx }) => {
      await this.notify.setLeadStage(tx as unknown as NotifTx, e.payload.leadId, e.payload.stage);
    });

    // One handler per subject (C14): the Phase-2 lead path, else the Phase-3 account path (support / preventive visits).
    this.bus.subscribe(VisitaConfirmada, async (e, { tx, log }) => {
      const p = e.payload;
      const t = tx as unknown as NotifTx;
      if (!p.leadId) {
        await this.helpdesk.onVisitConfirmedForAccount(t, p, metaOf(e));
        return;
      }
      const lead = await this.notify.lead(p.leadId);
      if (!lead?.phone) {
        log.warn({ leadId: p.leadId }, "visit confirmed but the lead has no phone");
        return;
      }
      const vars = { name: lead.name, day: fmtDay(p.at), range: fmtRange(p.at, p.durationMin), address: p.address, technician: p.technicianName };
      await this.notify.queue(t, { channel: "whatsapp", to: lead.phone, templateCode: "visita_confirmada", variables: vars, correlation: { visitId: p.visitId, leadId: p.leadId } });
      const remindAt = new Date(new Date(p.at).getTime() - 24 * 3600 * 1000);
      const reminder = { visitId: p.visitId, to: lead.phone, day: vars.day, range: vars.range, address: p.address, leadId: p.leadId };
      if (remindAt > new Date()) safely(log, "visit-reminder", () => this.jobs.schedule("visit-reminder", reminder, remindAt, `reminder:${p.visitRequestId ?? p.visitId}`));
    });

    this.bus.subscribe(VisitaEnCamino, async (e, { tx }) => {
      await this.helpdesk.onVisitEnRoute(tx as unknown as NotifTx, e.payload, metaOf(e));
    });

    this.bus.subscribe(VisitaAnulada, async (e, { tx }) => {
      await this.helpdesk.onVisitCancelled(tx as unknown as NotifTx, e.payload, metaOf(e));
    });

    this.bus.subscribe(VisitaCancelada, (e, { log }) => {
      safely(log, "visit-reminder cancel", () => this.jobs.cancel(`reminder:${e.payload.visitRequestId}`));
      return Promise.resolve();
    });

    this.bus.subscribe(CotizacionEnviada, async (e, { tx }) => {
      await this.onQuoteSent(tx as unknown as NotifTx, e.payload, metaOf(e));
    });

    this.bus.subscribe(ContratoEnviado, async (e, { tx }) => {
      const p = e.payload;
      const vars = { name: p.contact.name, number: p.number, link: p.link.url };
      const correlation = { leadId: p.leadId, contractId: p.contractId };
      const t = tx as unknown as NotifTx;
      if (p.contact.phone) await this.notify.queue(t, { channel: "whatsapp", to: p.contact.phone, templateCode: "contrato_para_firma", variables: vars, correlation });
      if (p.contact.email) await this.notify.queue(t, { channel: "email", to: p.contact.email, templateCode: "contrato_para_firma", variables: vars, correlation });
    });

    // Plan A (Pablo 16-12): reminders of a quote / contract that waits for the customer, by e-mail only
    this.bus.subscribe(RecordatorioVentas, async (e, { tx }) => {
      const p = e.payload;
      if (!p.contact.email) return;
      const templateCode = p.kind === "cotizacion" ? "recordatorio_cotizacion" : "recordatorio_contrato";
      const correlation = p.kind === "cotizacion" ? { leadId: p.leadId, quoteId: p.id } : { leadId: p.leadId, contractId: p.id };
      await this.notify.queue(tx as unknown as NotifTx, { channel: "email", to: p.contact.email, templateCode, variables: { name: p.contact.name, number: p.number, link: p.link.url }, correlation, dedupeKey: `${templateCode}:${p.id}:${p.day}` });
    });

    this.bus.subscribe(FirmaOtpGenerado, async (e, { tx }) => {
      const p = e.payload;
      await this.notify.queue(tx as unknown as NotifTx, { channel: p.channel, to: p.to, templateCode: "firma_otp", variables: { code: p.code }, correlation: { leadId: p.leadId, contractId: p.contractId } });
    });

    this.bus.subscribe(CuentaCreada, async (e, { tx }) => {
      const p = e.payload;
      const t = tx as unknown as NotifTx;
      await this.notify.upsertAccountRm(t, { accountId: p.accountId, company: p.company, whatsapp: p.whatsapp, billingEmail: p.billingEmail, contacts: p.contacts.map((c) => ({ name: c.name, role: c.role, phone: c.phone, email: c.email })) });
      const correlation = { accountId: p.accountId, ...(p.leadId ? { leadId: p.leadId } : {}) };
      // Pablo 17-12 (brake): one welcome per number / e-mail ever, and past WELCOME_DAILY_CAP accounts in 24 h the rest wait
      // in Mensajes for his OK (a self-quote → accept → sign loop cannot flood anyone).
      const busy = (await this.notify.welcomedAccountsSince(t, new Date(Date.now() - 24 * 3600_000), p.accountId)) >= WELCOME_DAILY_CAP;
      const hold = busy ? "tope_bienvenidas_24h" : undefined;
      const once = (code: string, channel: string, to: string) => `${code}:${channel}:${channel === "whatsapp" ? to.replace(/\D/g, "") : to.trim().toLowerCase()}`;
      // a customer registered by hand may already be one for years: the ERP user chooses whether to welcome them
      if (p.welcome !== false) {
        await this.notify.queue(t, { channel: "whatsapp", to: p.whatsapp, templateCode: "bienvenida_cliente", variables: { company: p.company }, correlation, dedupeKey: once("bienvenida_cliente", "whatsapp", p.whatsapp), hold });
        await this.notify.queue(t, { channel: "email", to: p.billingEmail, templateCode: "bienvenida_cliente", variables: { company: p.company }, correlation, dedupeKey: once("bienvenida_cliente", "email", p.billingEmail), hold });
      }
      for (const c of p.contacts) {
        if (!c.temporaryPassword || !c.email) continue;
        const vars = { name: c.name, email: c.email, password: c.temporaryPassword, portalUrl: this.env.PORTAL_URL };
        await this.notify.queue(t, { channel: "email", to: c.email, templateCode: "bienvenida_portal", variables: vars, correlation, dedupeKey: once("bienvenida_portal", "email", c.email), hold });
        if (c.phone) await this.notify.queue(t, { channel: "whatsapp", to: c.phone, templateCode: "bienvenida_portal", variables: vars, correlation, dedupeKey: once("bienvenida_portal", "whatsapp", c.phone), hold });
      }
    });

    // Plan B (Pablo 17-12): operations notices of clientes / facturacion / contabilidad → Pablo (WhatsApp + e-mail)
    for (const def of [ClientesAvisoOperacion, FacturacionAvisoOperacion, ContabilidadAvisoOperacion]) {
      this.bus.subscribe(def, async (e, { tx }) => {
        const p = e.payload;
        const link = p.path ? `${this.env.ERP_URL.replace(/\/$/, "")}${p.path}` : "";
        await this.notify.queueInternal(tx as unknown as NotifTx, "aviso_operacion", { text: p.text, link: link ? ` ${link}` : "" }, (ch) => `aviso:${p.key}:${ch}`, {});
      });
    }

    // Plan B: a contract ended → termination notice (PDF) by e-mail
    this.bus.subscribe(ContratoCancelado, async (e, { tx }) => {
      await this.termination.onCancelled(tx as unknown as NotifTx, e.payload);
    });

    // ── Phase 3 ─────────────────────────────────────────────────────────────────

    // Republish / status change / new contract: upsert with the status, never a welcome (trap #40, #45).
    this.bus.subscribe(CuentaActualizada, async (e, { tx }) => {
      await this.notify.applyAccountSnapshot(tx as unknown as NotifTx, e.payload, metaOf(e));
    });

    this.bus.subscribe(TicketCreado, async (e, { tx }) => {
      await this.helpdesk.onTicketCreated(tx as unknown as NotifTx, e.payload, metaOf(e));
    });

    this.bus.subscribe(TicketActualizado, async (e, { tx }) => {
      await this.helpdesk.onTicketUpdated(tx as unknown as NotifTx, e.payload, metaOf(e));
    });

    this.bus.subscribe(TicketResuelto, async (e, { tx }) => {
      await this.helpdesk.onTicketResolved(tx as unknown as NotifTx, e.payload, metaOf(e));
    });

    this.bus.subscribe(TicketCerrado, async (e, { tx }) => {
      await this.helpdesk.onTicketClosed(tx as unknown as NotifTx, e.payload, metaOf(e));
    });

    this.bus.subscribe(SlaEscalado, async (e, { tx }) => {
      await this.helpdesk.onEscalated(tx as unknown as NotifTx, e.payload, metaOf(e));
    });

    this.bus.subscribe(SlaIncumplido, async (e, { tx }) => {
      await this.helpdesk.onBreached(tx as unknown as NotifTx, e.payload, metaOf(e));
    });

    // O4: the service form of a finished visit, attached, to the customer's e-mail (requester, contact, billing or lead)
    this.bus.subscribe(VisitaFormularioListo, async (e, { tx, log }) => {
      const p = e.payload;
      const t = tx as unknown as NotifTx;
      const account = p.accountId ? await this.notify.account(t, p.accountId) : undefined;
      const lead = p.leadId ? await this.notify.lead(p.leadId) : undefined;
      const contacts = contactsOf(account?.contacts);
      const to = firstEmail(p.customerEmail, ...contacts.map((c) => (c as { email?: string | null }).email), account?.billingEmail, lead?.email);
      if (!to) {
        log.warn({ visitId: p.visitId }, "service form ready but the customer has no e-mail; nothing sent");
        return;
      }
      const name = firstText(contacts[0]?.name, p.customerName, lead?.name) ?? "cliente";
      const acta = p.kind === "instalacion";
      const number = p.ticketNumber ?? p.filename.replace(/^(formulario-atencion|acta-instalacion)-|\.pdf$/g, "");
      // Plan B: a WhatsApp that the document is in the mailbox (visit message: leaves without authorization)
      const wa = firstText(account?.whatsapp ?? undefined, lead?.phone ?? undefined);
      if (wa) {
        await this.notify.queue(t, {
          channel: "whatsapp",
          to: wa,
          templateCode: "visita_documento",
          variables: { name, doc: acta ? "acta de instalación y recepción del servicio" : "formulario de atención", day: fmtDay(p.at), number },
          correlation: { visitId: p.visitId, ...(p.accountId ? { accountId: p.accountId } : {}), ...(p.leadId ? { leadId: p.leadId } : {}) },
          dedupeKey: `visita_documento:${p.visitId}`,
        });
      }
      await this.notify.queue(t, {
        channel: "email",
        to,
        templateCode: acta ? "acta_instalacion" : "visita_formulario",
        variables: { name, day: fmtDay(p.at), service: SERVICE_LABEL[p.kind] ?? "servicio", technician: p.technicianName, number },
        extra: { attachment: { bucket: "reportes", key: p.pdfKey, filename: p.filename, contentType: "application/pdf" } },
        correlation: { visitId: p.visitId, ...(p.accountId ? { accountId: p.accountId } : {}), ...(p.ticketId ? { ticketId: p.ticketId } : {}), ...(p.leadId ? { leadId: p.leadId } : {}) },
        dedupeKey: `visita_formulario:${p.visitId}`,
      });
    });

    this.bus.subscribe(VisitaSinCheckin, async (e, { tx }) => {
      await this.helpdesk.onMissingCheckin(tx as unknown as NotifTx, e.payload, metaOf(e));
    });

    // ── Amendment A1 (CONTRACT A1 §5.6) ─────────────────────────────────────────

    this.bus.subscribe(ContratoFirmado, async (e, { tx }) => {
      await this.onContractSigned(tx as unknown as NotifTx, e.payload, metaOf(e));
    });

    this.bus.subscribe(ContratoPorVencer, async (e, { tx }) => {
      await this.onContractExpiring(tx as unknown as NotifTx, e.payload, metaOf(e));
    });

    this.bus.subscribe(IncidenteSeguridadAviso, async (e, { tx }) => {
      await this.helpdesk.onSecurityNotice(tx as unknown as NotifTx, e.payload, metaOf(e));
    });

    // A2: the customer-claim clock (internal alerts only)
    this.bus.subscribe(ReclamoAviso, async (e, { tx }) => {
      await this.helpdesk.onClaimNotice(tx as unknown as NotifTx, e.payload, metaOf(e));
    });

    this.bus.subscribe(VisitaExtraAnulada, async (e, { tx }) => {
      await this.onExtraVisitVoided(tx as unknown as NotifTx, e.payload, metaOf(e));
    });
  }

  /** Plan quote → cotizacion_enviada (Phase 2); A1 extra-visit quote → cotizacion_visita_extra with its deadline (never cotizacion_enviada). */
  async onQuoteSent(tx: NotifTx, p: PayloadOf<typeof CotizacionEnviada>, _meta: EventMeta): Promise<void> {
    if (p.kind === "visita_extra") {
      const x = p.extraVisit;
      if (!x) {
        this.log.warn({ quoteId: p.quoteId, template: "cotizacion_visita_extra" }, "extra-visit quote without extraVisit; nothing sent");
        return;
      }
      const vars = {
        name: p.contact.name,
        ticket: firstText(x.ticketNumber) ?? "de soporte",
        when: fmtWhen(x.scheduledAt),
        included: x.visitsIncluded,
        price: p.lines[0]?.unitPrice.amount ?? p.subtotal.amount,
        total: p.total.amount,
        number: p.number,
        deadline: deadlineText(p.validUntil),
        link: p.link.url,
      };
      const correlation: Correlation = { leadId: p.leadId, quoteId: p.quoteId, accountId: x.accountId, ticketId: x.ticketId, visitId: x.visitId };
      if (p.contact.phone) await this.notify.queue(tx, { channel: "whatsapp", to: p.contact.phone, templateCode: "cotizacion_visita_extra", variables: vars, correlation, dedupeKey: `cotizacion_visita_extra:${p.quoteId}:whatsapp` });
      if (p.contact.email) await this.notify.queue(tx, { channel: "email", to: p.contact.email, templateCode: "cotizacion_visita_extra", variables: vars, correlation, dedupeKey: `cotizacion_visita_extra:${p.quoteId}:email` });
      if (!p.contact.phone && !p.contact.email) this.log.warn({ quoteId: p.quoteId }, "extra-visit quote without a contact phone or e-mail; nothing sent");
      return;
    }
    const correlation = { leadId: p.leadId, quoteId: p.quoteId };
    const approval = p.approvedBy ? adminApproval(p.approvedBy) : {};
    // A4 (Phase 9): a services proposal gets its own text (two fixed lines) and goes only by the channel the salesperson chose
    if (p.services) {
      const s = p.services;
      const sv = { name: p.contact.name, number: s.proposalNumber, link: p.link.url, mrcTotal: s.mrcTotal.amount, nrcTotal: s.nrcTotal.amount, validUntil: fmtDate(p.validUntil), seller: s.sellerName ?? "el equipo de Vijor Networks" };
      const want = new Set(p.channels ?? ["whatsapp", "email"]);
      const sent = { whatsapp: false, email: false };
      if (want.has("whatsapp") && p.contact.phone) {
        await this.notify.queue(tx, { channel: "whatsapp", to: p.contact.phone, templateCode: "propuesta_servicios", variables: { ...sv, ...approval }, correlation, dedupeKey: `propuesta_servicios:${p.quoteId}:whatsapp` });
        sent.whatsapp = true;
      }
      if (want.has("email") && p.contact.email) {
        await this.notify.queue(tx, { channel: "email", to: p.contact.email, templateCode: "propuesta_servicios", variables: sv, correlation, dedupeKey: `propuesta_servicios:${p.quoteId}:email` });
        sent.email = true;
      }
      if (!sent.whatsapp && !sent.email) this.log.warn({ quoteId: p.quoteId, channels: [...want] }, "services proposal without a contact for the chosen channel; nothing sent");
      return;
    }
    const vars = { name: p.contact.name, number: p.number, link: p.link.url, monthlyTotal: p.monthlyTotal.amount, validUntil: fmtDate(p.validUntil) };
    if (p.contact.phone) await this.notify.queue(tx, { channel: "whatsapp", to: p.contact.phone, templateCode: "cotizacion_enviada", variables: { ...vars, ...approval }, correlation });
    if (p.contact.email) await this.notify.queue(tx, { channel: "email", to: p.contact.email, templateCode: "cotizacion_enviada", variables: vars, correlation });
  }

  /** D22: the signed copy by link with its SHA-256 (WhatsApp + e-mail of the account draft); without a link (pre-A1 producer) nothing. */
  async onContractSigned(tx: NotifTx, p: PayloadOf<typeof ContratoFirmado>, _meta: EventMeta): Promise<void> {
    if (!p.link) return;
    const vars = {
      name: p.signature.signerName,
      number: p.number,
      when: fmtWhen(p.signature.at),
      link: p.link.url,
      sha256: p.signature.signedPdfSha256 ?? p.signature.pdfSha256,
    };
    const correlation: Correlation = { leadId: p.leadId, contractId: p.contractId };
    await this.notify.queue(tx, { channel: "whatsapp", to: p.account.whatsapp, templateCode: "contrato_firmado", variables: vars, correlation, dedupeKey: `contrato_firmado:${p.contractId}:whatsapp` });
    await this.notify.queue(tx, { channel: "email", to: p.account.billingEmail, templateCode: "contrato_firmado", variables: vars, correlation, dedupeKey: `contrato_firmado:${p.contractId}:email` });
  }

  /** D14 / D39: the 60-day renewal notice, once per signed contract number (soporte + internet rows share it); autoRenew false → nothing. */
  async onContractExpiring(tx: NotifTx, p: PayloadOf<typeof ContratoPorVencer>, _meta: EventMeta): Promise<void> {
    if (p.autoRenew === false) return;
    const account = await this.notify.account(tx, p.accountId);
    if (!account) {
      this.log.warn({ accountId: p.accountId, contractId: p.contractId, template: "contrato_por_vencer" }, "renewal notice for an account without account_rm row; nothing sent");
      return;
    }
    const endAt = new Date(p.endAt).toISOString();
    const vars = {
      name: firstText(contactsOf(account.contacts)[0]?.name, account.company) ?? "cliente",
      number: firstText(p.number) ?? "de servicios",
      endDate: fmtDate(p.endAt),
      termMonths: p.termMonths ?? 12,
    };
    const key = `contrato_por_vencer:${firstText(p.number) ?? p.contractId}:${endAt}`;
    const correlation: Correlation = { accountId: p.accountId, contractId: p.contractId };
    await this.toAccount(tx, account, "contrato_por_vencer", vars, correlation, key, { contractId: p.contractId });
  }

  /** D10: the customer is told that an extra visit not accepted in time will not happen; other void reasons send nothing. */
  async onExtraVisitVoided(tx: NotifTx, p: PayloadOf<typeof VisitaExtraAnulada>, _meta: EventMeta): Promise<void> {
    if (p.reason !== "sin_aceptar") return;
    const account = await this.notify.account(tx, p.accountId);
    if (!account) {
      this.log.warn({ accountId: p.accountId, visitId: p.visitId, template: "visita_extra_no_aceptada" }, "voided extra visit for an account without account_rm row; nothing sent");
      return;
    }
    const vars = {
      name: firstText(contactsOf(account.contacts)[0]?.name, account.company) ?? "cliente",
      ticket: firstText(p.ticketNumber) ?? "de soporte",
      when: fmtWhen(p.scheduledAt),
    };
    const correlation: Correlation = { accountId: p.accountId, visitId: p.visitId, ...(p.ticketId ? { ticketId: p.ticketId } : {}) };
    await this.toAccount(tx, account, "visita_extra_no_aceptada", vars, correlation, `visita_extra_no_aceptada:${p.visitId}`, { visitId: p.visitId });
  }

  /** The account's WhatsApp and billing e-mail; a missing one is skipped with a warn. Dedupe `<base>:<channel>`. */
  private async toAccount(
    tx: NotifTx,
    account: { whatsapp: string | null; billingEmail: string | null; accountId: string },
    templateCode: string,
    variables: Record<string, string | number>,
    correlation: Correlation,
    dedupeBase: string,
    ctx: Record<string, string>,
  ): Promise<void> {
    if (account.whatsapp) await this.notify.queue(tx, { channel: "whatsapp", to: account.whatsapp, templateCode, variables, correlation, dedupeKey: `${dedupeBase}:whatsapp` });
    else this.log.warn({ accountId: account.accountId, ...ctx, template: templateCode, channel: "whatsapp" }, "account without WhatsApp; channel skipped");
    if (account.billingEmail) await this.notify.queue(tx, { channel: "email", to: account.billingEmail, templateCode, variables, correlation, dedupeKey: `${dedupeBase}:email` });
    else this.log.warn({ accountId: account.accountId, ...ctx, template: templateCode, channel: "email" }, "account without billing e-mail; channel skipped");
  }
}
