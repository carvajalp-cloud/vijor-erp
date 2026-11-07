import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { AgendaCupos, VisitaConfirmada, VisitaExtraAnulada, VisitaExtraRequerida, VisitaRechazada } from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import { LeadsService, type VentasTx } from "../application/leads.service.js";
import { QuotesService } from "../application/quotes.service.js";

/**
 * The visit saga, ventas side, plus the SLOT_RM read model of mesa's free slots.
 * A1 (D10): a billable extra visit becomes an automatic one-time quote; a voided extra visit voids its quote.
 */
@Injectable()
export class MesaConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(LeadsService) private readonly leads: LeadsService,
    @Inject(QuotesService) private readonly quotes: QuotesService,
  ) {}

  onModuleInit() {
    this.bus.subscribe(VisitaConfirmada, async (event, { tx }) => {
      await this.leads.applyVisitConfirmed(tx as unknown as VentasTx, event.payload);
    });
    this.bus.subscribe(VisitaRechazada, async (event, { tx }) => {
      await this.leads.applyVisitRejected(tx as unknown as VentasTx, event.payload);
    });
    this.bus.subscribe(AgendaCupos, async (event, { tx }) => {
      await this.leads.applySlotsSnapshot(tx as unknown as VentasTx, event.payload);
    });
    this.bus.subscribe(VisitaExtraRequerida, async (e, { tx, log }) => {
      await this.quotes.fromExtraVisit(tx as unknown as VentasTx, e.payload, { correlationId: e.correlationId, causationId: e.id, occurredAt: e.occurredAt }, log);
    });
    this.bus.subscribe(VisitaExtraAnulada, async (e, { tx, log }) => {
      await this.quotes.voidExtraVisit(tx as unknown as VentasTx, e.payload, { correlationId: e.correlationId, causationId: e.id, occurredAt: e.occurredAt }, log);
    });
  }
}
