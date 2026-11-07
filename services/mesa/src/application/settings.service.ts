import { Injectable } from "@nestjs/common";
import { eq } from "drizzle-orm";

import * as schema from "../infrastructure/db/index.js";

import { type MesaTx, SETTING_MONITOREO_EVENTS_SINCE, SETTING_WHATSAPP_TICKETS_SINCE } from "./agenda.service.js";

/**
 * `mesa_settings` (N2): the replay cutovers written once at the first Phase-3 boot by
 * `AgendaService.ensureDefaults`. They never change afterwards, so a read is cached.
 */
@Injectable()
export class SettingsService {
  private readonly cache = new Map<string, Date>();

  async cutover(tx: MesaTx, key: string): Promise<Date> {
    const cached = this.cache.get(key);
    if (cached) return cached;
    const [row] = await tx.select().from(schema.mesaSettings).where(eq(schema.mesaSettings.key, key));
    const value = row?.value;
    const at = typeof value === "string" ? new Date(value) : null;
    if (!at || Number.isNaN(at.getTime())) return new Date(0); // not written yet: nothing is skipped
    this.cache.set(key, at);
    return at;
  }

  /** `notificaciones.whatsapp.recibido` with `receivedAt` before this instant is skipped. */
  whatsappTicketsSince(tx: MesaTx): Promise<Date> {
    return this.cutover(tx, SETTING_WHATSAPP_TICKETS_SINCE);
  }

  /** monitoreo events whose envelope `occurredAt` is before this instant are skipped. */
  monitoreoEventsSince(tx: MesaTx): Promise<Date> {
    return this.cutover(tx, SETTING_MONITOREO_EVENTS_SINCE);
  }
}
