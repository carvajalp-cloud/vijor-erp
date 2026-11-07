import { Controller, Get, Inject, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { type AuthUser, CurrentUser, DB, ENV, Roles, ZodValidationPipe } from "@vijor/service-kit";

import type { MesaEnv } from "../app.module.js";
import { type MesaDb, fail, isDesk } from "../application/support.js";
import { TechniciansService } from "../application/technicians.service.js";
import { TicketsService } from "../application/tickets.service.js";
import { VisitsService } from "../application/visits.service.js";
import { addDays, fromPanama, toPanama } from "../domain/time.js";

import { type MeQuery, type MeVisitsQuery, meQuery, meVisitsQuery } from "./dto.js";
import type { MeResponse, MeVisit, TicketListItem } from "./views.js";

/** Default read window of the PWA (decision 34): today 00:00 Panamá → +7 days. */
const WINDOW_DAYS = 7;

/**
 * What the technician PWA reads (decision 6, §4.3): the technician of the session (decision 24:
 * `?technicianId=` only in dev|test, the dev user → the default technician), the visits of the
 * window and the open tickets assigned to them or linked to those visits.
 */
@ApiTags("mesa · técnico")
@ApiBearerAuth()
@Controller()
export class MeController {
  constructor(
    @Inject(DB) private readonly db: MesaDb,
    @Inject(TechniciansService) private readonly technicians: TechniciansService,
    @Inject(VisitsService) private readonly visits: VisitsService,
    @Inject(TicketsService) private readonly tickets: TicketsService,
    @Inject(ENV) private readonly env: MesaEnv,
  ) {}

  private devId(id: string | undefined): string | undefined {
    return this.env.ENV_NAME === "dev" || this.env.ENV_NAME === "test" ? id : undefined;
  }

  private window(from: Date | undefined, to: Date | undefined): { from: Date; to: Date } {
    const p = toPanama(new Date());
    const start = from ?? fromPanama(p.year, p.month, p.day);
    return { from: start, to: to ?? addDays(start, WINDOW_DAYS) };
  }

  @Roles("admin", "coordinador", "tecnico")
  @Get("me")
  @ApiOperation({ summary: "The technician of the session (null for staff that is not a technician)" })
  me(@Query(new ZodValidationPipe(meQuery)) q: MeQuery, @CurrentUser() user: AuthUser | undefined): Promise<MeResponse> {
    return this.db.transaction((tx) => this.technicians.me(tx, user, this.devId(q.technicianId)));
  }

  @Roles("admin", "coordinador", "tecnico")
  @Get("me/visits")
  @ApiOperation({ summary: "Visits of the technician (default today 00:00 Panamá → +7 days), no cancelled ones" })
  meVisits(@Query(new ZodValidationPipe(meVisitsQuery)) q: MeVisitsQuery, @CurrentUser() user: AuthUser | undefined): Promise<MeVisit[]> {
    return this.db.transaction(async (tx) => {
      const tech = await this.technicians.resolve(tx, user, this.devId(q.technicianId));
      if (!tech) {
        if (isDesk(user)) return [];
        throw fail.forbidden("not_technician");
      }
      const w = this.window(q.from, q.to);
      return this.visits.meVisits(tx, tech.id, w.from, w.to);
    });
  }

  @Roles("admin", "coordinador", "tecnico")
  @Get("me/tickets")
  @ApiOperation({ summary: "Open tickets assigned to the technician or linked to their visits of the window" })
  meTickets(@Query(new ZodValidationPipe(meQuery)) q: MeQuery, @CurrentUser() user: AuthUser | undefined): Promise<TicketListItem[]> {
    return this.db.transaction(async (tx) => {
      const tech = await this.technicians.resolve(tx, user, this.devId(q.technicianId));
      if (!tech) {
        if (isDesk(user)) return [];
        throw fail.forbidden("not_technician");
      }
      const w = this.window(undefined, undefined);
      const ids = await this.visits.ticketIdsOf(tx, tech.id, w.from, w.to);
      return this.tickets.meTickets(tx, tech.id, ids, new Date());
    });
  }
}
