import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import {
  EquipoInventariado,
  MesaConsultaRegistrada,
  SlaIncumplido,
  TicketActualizado,
  TicketCerrado,
  TicketCreado,
  TicketResuelto,
  VisitaCheckin,
  VisitaCheckout,
} from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import { AccessLogService } from "../application/access-log.service.js";
import { ReadModelsService } from "../application/read-models.service.js";

import { ctxOf } from "./meta.js";

/** mesa → reportes (durable `reportes-on-mesa`): tickets, SLA breaches, visits (check-in + check-out), equipment, accesses. */
@Injectable()
export class MesaConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(ReadModelsService) private readonly rm: ReadModelsService,
    @Inject(AccessLogService) private readonly access: AccessLogService,
  ) {}

  onModuleInit(): void {
    this.bus.subscribe(TicketCreado, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.rm.onTicketCreated(tx, e.payload, meta);
    });
    this.bus.subscribe(TicketActualizado, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.rm.onTicketUpdated(tx, e.payload, meta);
    });
    this.bus.subscribe(TicketResuelto, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.rm.onTicketResolved(tx, e.payload, meta);
    });
    this.bus.subscribe(TicketCerrado, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.rm.onTicketClosed(tx, e.payload, meta);
    });
    this.bus.subscribe(SlaIncumplido, async (e, c) => {
      const { tx } = ctxOf(e, c);
      await this.rm.onSlaBreached(tx, e.payload);
    });
    this.bus.subscribe(VisitaCheckin, async (e, c) => {
      const { tx } = ctxOf(e, c);
      await this.rm.onVisitCheckin(tx, e.payload);
    });
    this.bus.subscribe(VisitaCheckout, async (e, c) => {
      const { tx } = ctxOf(e, c);
      await this.rm.onVisitCheckout(tx, e.payload);
    });
    this.bus.subscribe(EquipoInventariado, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.rm.onEquipment(tx, e.payload, meta);
    });
    this.bus.subscribe(MesaConsultaRegistrada, async (e, c) => {
      const { tx } = ctxOf(e, c);
      await this.access.onConsulta(tx, e.payload, "mesa");
    });
  }
}
