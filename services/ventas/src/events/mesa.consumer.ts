import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { AgendaCupos, VisitaConfirmada, VisitaRechazada } from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import { LeadsService, type VentasTx } from "../application/leads.service.js";

/** The visit saga, ventas side, plus the SLOT_RM read model of mesa's free slots. */
@Injectable()
export class MesaConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(LeadsService) private readonly leads: LeadsService,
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
  }
}
