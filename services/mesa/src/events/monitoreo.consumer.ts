import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { AlertaCritica, AlertaResuelta, EnlaceCaido, EnlaceRecuperado, InventarioActualizado, RespaldoFallido } from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import type { MesaTx } from "../application/agenda.service.js";
import { EquipmentService } from "../application/equipment.service.js";
import { metaOf } from "../application/support.js";
import { TicketsService } from "../application/tickets.service.js";

/**
 * monitoreo → mesa (durable `mesa-on-monitoreo`, C14): critical alerts, backup failures and link
 * incidents become tickets with the id pre-allocated by monitoreo (N1); inventory snapshots feed
 * the equipment register. Events older than the `monitoreo_events_since` cutover are skipped inside
 * the application methods (N2).
 */
@Injectable()
export class MonitoreoConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(TicketsService) private readonly tickets: TicketsService,
    @Inject(EquipmentService) private readonly equipment: EquipmentService,
  ) {}

  onModuleInit(): void {
    this.bus.subscribe(AlertaCritica, async (e, { tx, log }) => {
      const r = await this.tickets.fromAlert(tx as unknown as MesaTx, e.payload, metaOf(e));
      log.info({ action: r.action, ticketId: r.ticketId, alertId: e.payload.alertId }, "critical alert handled");
    });
    this.bus.subscribe(AlertaResuelta, async (e, { tx, log }) => {
      const r = await this.tickets.fromAlertResolved(tx as unknown as MesaTx, e.payload, metaOf(e));
      log.info({ action: r.action, ticketId: e.payload.ticketId }, "resolved alert handled");
    });
    this.bus.subscribe(RespaldoFallido, async (e, { tx, log }) => {
      const r = await this.tickets.fromBackupFailure(tx as unknown as MesaTx, e.payload, metaOf(e));
      log.info({ action: r.action, ticketId: r.ticketId, agentId: e.payload.agentId }, "backup failure handled");
    });
    this.bus.subscribe(EnlaceCaido, async (e, { tx, log }) => {
      const r = await this.tickets.fromLinkDown(tx as unknown as MesaTx, e.payload, metaOf(e));
      log.info({ action: r.action, ticketId: r.ticketId, incidentId: e.payload.incidentId }, "link down handled");
    });
    this.bus.subscribe(EnlaceRecuperado, async (e, { tx, log }) => {
      const r = await this.tickets.fromLinkRecovered(tx as unknown as MesaTx, e.payload, metaOf(e));
      log.info({ action: r.action, ticketId: e.payload.ticketId, incidentId: e.payload.incidentId }, "link recovery handled");
    });
    this.bus.subscribe(InventarioActualizado, async (e, { tx, log }) => {
      const r = await this.equipment.syncFromRmm(tx as unknown as MesaTx, e.payload, metaOf(e));
      if (r.changed > 0) log.info({ accountId: e.payload.accountId, changed: r.changed }, "RMM inventory synced");
    });
  }
}
