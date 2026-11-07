import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { CotizacionAceptada, CotizacionEnviada, VisitaCancelada, VisitaExtraRechazada, VisitaSolicitada } from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import { AgendaService, type MesaTx } from "../application/agenda.service.js";
import { metaOf } from "../application/support.js";
import { VisitsService } from "../application/visits.service.js";

/**
 * ventas → mesa (durable `mesa-on-ventas`). The visit saga (proposal §4): a request reserves a real
 * slot; a cancellation frees it. A1 (D10): the outcome of an automatic extra-visit quote — sent,
 * accepted, rejected — is recorded on the visit; plan quotes are not mesa's business.
 */
@Injectable()
export class VentasConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(AgendaService) private readonly agenda: AgendaService,
    @Inject(VisitsService) private readonly visits: VisitsService,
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
    this.bus.subscribe(CotizacionEnviada, async (e, { tx }) => {
      if (e.payload.kind !== "visita_extra" || !e.payload.extraVisit) return;
      await this.visits.onExtraQuoteSent(tx as unknown as MesaTx, e.payload, metaOf(e));
    });
    this.bus.subscribe(CotizacionAceptada, async (e, { tx }) => {
      if (e.payload.kind !== "visita_extra" || !e.payload.extraVisit) return;
      await this.visits.onExtraQuoteAccepted(tx as unknown as MesaTx, e.payload, metaOf(e));
    });
    this.bus.subscribe(VisitaExtraRechazada, async (e, { tx }) => {
      await this.visits.onExtraQuoteRejected(tx as unknown as MesaTx, e.payload, metaOf(e));
    });
  }
}
