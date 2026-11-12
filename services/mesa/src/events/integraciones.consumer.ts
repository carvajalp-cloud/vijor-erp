import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { IntegracionTicketActualizado, IntegracionTicketSolicitado } from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import type { MesaTx } from "../application/agenda.service.js";
import { metaOf } from "../application/support.js";
import { TicketsService } from "../application/tickets.service.js";

/**
 * integraciones → mesa (durable `mesa-on-integraciones`, Phase 8, ADR-0016): tickets requested by Vijor NetOps open in
 * the single queue with the id pre-allocated by integraciones (idempotent by that id and by `netops:<externalId>`);
 * their updates add a note or resolve them. mesa never sees a NetOps payload (D4). The stream is new, so its first
 * replay needs no cutover.
 */
@Injectable()
export class IntegracionesConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(TicketsService) private readonly tickets: TicketsService,
  ) {}

  onModuleInit(): void {
    this.bus.subscribe(IntegracionTicketSolicitado, async (e, { tx, log }) => {
      const r = await this.tickets.fromNetopsRequest(tx as unknown as MesaTx, e.payload, metaOf(e));
      log.info({ action: r.action, ticketId: r.ticketId, externalId: e.payload.externalId }, "NetOps ticket request handled");
    });
    this.bus.subscribe(IntegracionTicketActualizado, async (e, { tx, log }) => {
      const r = await this.tickets.fromNetopsUpdate(tx as unknown as MesaTx, e.payload, metaOf(e));
      log.info({ action: r.action, ticketId: e.payload.ticketId, externalId: e.payload.externalId, update: e.payload.action }, "NetOps ticket update handled");
    });
  }
}
