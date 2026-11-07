import { Inject, Injectable } from "@nestjs/common";
import type { AuthUser } from "@vijor/service-kit";
import { eq } from "drizzle-orm";

import { type CalendarConfig, holidayStatus } from "../domain/agenda.js";
import * as schema from "../infrastructure/db/index.js";

import { AgendaService, type MesaTx } from "./agenda.service.js";
import { SlaService } from "./sla.service.js";
import { fail } from "./support.js";

/** A real calendar day 'YYYY-MM-DD' (the DTO only checks the shape). */
export function isCalendarDay(day: string): boolean {
  const d = new Date(`${day}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day;
}

/**
 * Calendar and holidays (decision 26, F3.11): every edit re-plans the open tickets in the same
 * transaction and republishes the pre-sale snapshot (the public calendar changes too).
 */
@Injectable()
export class CalendarService {
  constructor(
    @Inject(AgendaService) private readonly agenda: AgendaService,
    @Inject(SlaService) private readonly sla: SlaService,
  ) {}

  /** `GET /calendar` (extended with the holiday horizon). */
  async view(
    tx: MesaTx,
    now = new Date(),
  ): Promise<{ config: CalendarConfig; holidays: { day: string; name: string }[]; holidaysUntil: string | null; holidayWarning: boolean }> {
    const c = await this.agenda.calendar(tx);
    const last = c.holidayList[c.holidayList.length - 1];
    return { config: c.cfg, holidays: c.holidayList.map((h) => ({ day: h.day, name: h.name })), ...holidayStatus(last?.day ?? null, now) };
  }

  async update(tx: MesaTx, cfg: CalendarConfig, user: AuthUser | undefined, now = new Date()): Promise<CalendarConfig> {
    const saved = await this.agenda.updateCalendar(tx, cfg, user);
    await this.sla.replanOpen(tx, now);
    return saved;
  }

  async addHoliday(tx: MesaTx, day: string, name: string, now = new Date()): Promise<{ day: string; name: string }> {
    const rows = await tx.insert(schema.holidays).values({ day, name }).onConflictDoNothing().returning();
    const row = rows[0];
    if (!row) throw fail.conflict("holiday_exists");
    await this.sla.replanOpen(tx, now);
    await this.agenda.publishSnapshot(tx);
    return { day: row.day, name: row.name };
  }

  async removeHoliday(tx: MesaTx, day: string, now = new Date()): Promise<{ removed: boolean }> {
    const rows = await tx.delete(schema.holidays).where(eq(schema.holidays.day, day)).returning({ day: schema.holidays.day });
    if (rows.length > 0) {
      await this.sla.replanOpen(tx, now);
      await this.agenda.publishSnapshot(tx);
    }
    return { removed: rows.length > 0 };
  }
}
