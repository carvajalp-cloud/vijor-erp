import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { VisitaCancelada, VisitaSolicitada } from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import { AgendaService, type MesaTx } from "../application/agenda.service.js";

/** The visit saga, mesa side (proposal §4): a request reserves a real slot; a cancellation frees it. */
@Injectable()
export class VentasConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(AgendaService) private readonly agenda: AgendaService,
  ) {}

  onModuleInit() {
    this.bus.subscribe(VisitaSolicitada, async (event, { tx, log }) => {
      const p = event.payload;
      const result = await this.agenda.reserve(tx as unknown as MesaTx, {
        visitRequestId: p.visitRequestId,
        leadId: p.leadId,
        kind: p.kind,
        ...(p.wantedAt ? { wantedAt: new Date(p.wantedAt) } : {}),
        address: p.address,
        durationMin: p.durationMin,
      });
      log.info({ visitRequestId: p.visitRequestId, result: result.ok ? "confirmada" : result.reason }, "visit request handled");
    });
    this.bus.subscribe(VisitaCancelada, async (event, { tx }) => {
      await this.agenda.cancelByRequest(tx as unknown as MesaTx, event.payload.visitRequestId, event.payload.reason);
    });
  }
}
