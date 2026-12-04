import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { CorreoRecibido, CuentaCreada, WhatsappRecibido } from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import type { VentasTx } from "../application/catalog-rm.service.js";
import { PipelineService } from "../application/pipeline.service.js";

/** clientes.cuenta.creada → lead won; notificaciones.whatsapp.recibido / correo.recibido → timeline or new lead. */
@Injectable()
export class PipelineConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(PipelineService) private readonly pipeline: PipelineService,
  ) {}

  onModuleInit() {
    this.bus.subscribe(CuentaCreada, async (e, { tx }) => this.pipeline.applyAccountCreated(tx as unknown as VentasTx, e.payload));
    this.bus.subscribe(WhatsappRecibido, async (e, { tx }) => this.pipeline.applyWhatsappInbound(tx as unknown as VentasTx, e.payload));
    this.bus.subscribe(CorreoRecibido, async (e, { tx }) => this.pipeline.applyEmailInbound(tx as unknown as VentasTx, e.payload));
  }
}
