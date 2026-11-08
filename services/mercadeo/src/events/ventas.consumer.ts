import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { ContratoFirmado, CotizacionAceptada, CotizacionEnviada, LeadActualizado, LeadCreado, VisitaSolicitada } from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import { ReadModelsService } from "../application/read-models.service.js";

import { ctxOf } from "./meta.js";

/** ventas → mercadeo (durable `mercadeo-on-ventas`, §3.7): leads, visit requests, quotes and signed contracts. */
@Injectable()
export class VentasConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(ReadModelsService) private readonly rm: ReadModelsService,
  ) {}

  onModuleInit(): void {
    this.bus.subscribe(LeadCreado, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.rm.onLeadCreated(tx, e.payload, meta);
    });
    this.bus.subscribe(LeadActualizado, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.rm.onLeadUpdated(tx, e.payload, meta);
    });
    this.bus.subscribe(VisitaSolicitada, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.rm.onVisitRequested(tx, e.payload, meta);
    });
    this.bus.subscribe(CotizacionEnviada, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.rm.onQuoteSent(tx, e.payload, meta);
    });
    this.bus.subscribe(CotizacionAceptada, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.rm.onQuoteAccepted(tx, e.payload, meta);
    });
    this.bus.subscribe(ContratoFirmado, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.rm.onContractSigned(tx, e.payload, meta);
    });
  }
}
