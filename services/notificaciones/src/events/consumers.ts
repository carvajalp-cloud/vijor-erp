import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import {
  ContratoEnviado,
  CotizacionEnviada,
  CuentaActualizada,
  CuentaCreada,
  FirmaOtpGenerado,
  LeadActualizado,
  LeadCreado,
  SlaEscalado,
  SlaIncumplido,
  TicketActualizado,
  TicketCerrado,
  TicketCreado,
  TicketResuelto,
  VisitaCancelada,
  VisitaConfirmada,
  VisitaSinCheckin,
} from "@vijor/events";
import { ENV, EventBus, JobsService } from "@vijor/service-kit";

import { metaOf } from "../application/event-meta.js";
import { HelpdeskNotifier } from "../application/helpdesk.notifier.js";
import { type NotifTx, NotifyService } from "../application/notify.service.js";
import { fmtDate, fmtDay, fmtRange } from "../domain/templates.js";
import type { NotificacionesEnv } from "../infrastructure/adapters.js";
import { safely } from "../infrastructure/jobs.js";

const CHANNEL_LABEL: Record<string, string> = {
  formulario_cobertura: " de cobertura de internet",
  formulario_planes: " sobre los planes de soporte",
  formulario_cotizacion: " de cotización",
  formulario_contacto: "",
};

/**
 * Every outbound message driven by ventas, mesa and clientes events (one class per service for these producers, C14;
 * monitoreo has its own MonitoreoConsumer). Phase-3 handlers delegate to HelpdeskNotifier; BullMQ is never awaited
 * inside a handler (C6).
 */
@Injectable()
export class Consumers implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(NotifyService) private readonly notify: NotifyService,
    @Inject(HelpdeskNotifier) private readonly helpdesk: HelpdeskNotifier,
    @Inject(JobsService) private readonly jobs: JobsService,
    @Inject(ENV) private readonly env: NotificacionesEnv,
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

    this.bus.subscribe(VisitaCancelada, (e, { log }) => {
      safely(log, "visit-reminder cancel", () => this.jobs.cancel(`reminder:${e.payload.visitRequestId}`));
      return Promise.resolve();
    });

    this.bus.subscribe(CotizacionEnviada, async (e, { tx }) => {
      const p = e.payload;
      const vars = { name: p.contact.name, number: p.number, link: p.link.url, monthlyTotal: p.monthlyTotal.amount, validUntil: fmtDate(p.validUntil) };
      const correlation = { leadId: p.leadId, quoteId: p.quoteId };
      const t = tx as unknown as NotifTx;
      if (p.contact.phone) await this.notify.queue(t, { channel: "whatsapp", to: p.contact.phone, templateCode: "cotizacion_enviada", variables: vars, correlation });
      if (p.contact.email) await this.notify.queue(t, { channel: "email", to: p.contact.email, templateCode: "cotizacion_enviada", variables: vars, correlation });
    });

    this.bus.subscribe(ContratoEnviado, async (e, { tx }) => {
      const p = e.payload;
      const vars = { name: p.contact.name, number: p.number, link: p.link.url };
      const correlation = { leadId: p.leadId, contractId: p.contractId };
      const t = tx as unknown as NotifTx;
      if (p.contact.phone) await this.notify.queue(t, { channel: "whatsapp", to: p.contact.phone, templateCode: "contrato_para_firma", variables: vars, correlation });
      if (p.contact.email) await this.notify.queue(t, { channel: "email", to: p.contact.email, templateCode: "contrato_para_firma", variables: vars, correlation });
    });

    this.bus.subscribe(FirmaOtpGenerado, async (e, { tx }) => {
      const p = e.payload;
      await this.notify.queue(tx as unknown as NotifTx, { channel: p.channel, to: p.to, templateCode: "firma_otp", variables: { code: p.code }, correlation: { leadId: p.leadId, contractId: p.contractId } });
    });

    this.bus.subscribe(CuentaCreada, async (e, { tx }) => {
      const p = e.payload;
      const t = tx as unknown as NotifTx;
      await this.notify.upsertAccountRm(t, { accountId: p.accountId, company: p.company, whatsapp: p.whatsapp, billingEmail: p.billingEmail, contacts: p.contacts.map((c) => ({ name: c.name, phone: c.phone, email: c.email })) });
      const correlation = { accountId: p.accountId, ...(p.leadId ? { leadId: p.leadId } : {}) };
      await this.notify.queue(t, { channel: "whatsapp", to: p.whatsapp, templateCode: "bienvenida_cliente", variables: { company: p.company }, correlation });
      await this.notify.queue(t, { channel: "email", to: p.billingEmail, templateCode: "bienvenida_cliente", variables: { company: p.company }, correlation });
      for (const c of p.contacts) {
        if (!c.temporaryPassword || !c.email) continue;
        const vars = { name: c.name, email: c.email, password: c.temporaryPassword, portalUrl: this.env.PORTAL_URL };
        await this.notify.queue(t, { channel: "email", to: c.email, templateCode: "bienvenida_portal", variables: vars, correlation });
        if (c.phone) await this.notify.queue(t, { channel: "whatsapp", to: c.phone, templateCode: "bienvenida_portal", variables: vars, correlation });
      }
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

    this.bus.subscribe(VisitaSinCheckin, async (e, { tx }) => {
      await this.helpdesk.onMissingCheckin(tx as unknown as NotifTx, e.payload, metaOf(e));
    });
  }
}
