import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { WhatsappRecibido } from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import type { MesaTx } from "../application/agenda.service.js";
import { metaOf } from "../application/support.js";
import { TicketsService } from "../application/tickets.service.js";

/**
 * notificaciones → mesa (durable `mesa-on-notificaciones`, C14): a WhatsApp message of a known
 * customer creates or updates a ticket (F1.3). Messages received before the
 * `whatsapp_tickets_since` cutover are skipped inside `fromWhatsapp` (N2).
 */
@Injectable()
export class NotificacionesConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(TicketsService) private readonly tickets: TicketsService,
  ) {}

  onModuleInit(): void {
    this.bus.subscribe(WhatsappRecibido, async (e, { tx, log }) => {
      const r = await this.tickets.fromWhatsapp(tx as unknown as MesaTx, e.payload, metaOf(e));
      if (r.action !== "ignored") log.info({ action: r.action, ticketId: r.ticketId, messageId: e.payload.messageId }, "whatsapp message handled");
    });
  }
}
