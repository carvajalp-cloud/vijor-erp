import { Body, Controller, Get, Inject, Post, Put, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { type AuthUser, CurrentUser, CustomerData, DB, Roles, ZodValidationPipe } from "@vijor/service-kit";

import { AgendaService } from "../application/agenda.service.js";
import { CalendarService } from "../application/calendar.service.js";
import type { MesaDb } from "../application/support.js";
import { TechniciansService } from "../application/technicians.service.js";
import { VisitsService } from "../application/visits.service.js";
import type { CalendarConfig } from "../domain/agenda.js";

import { type BlockBody, type VisitsQuery, blockBody, calendarBody, unblockBody, visitsQuery } from "./dto.js";
import type { TechnicianView, VisitView } from "./views.js";

@ApiTags("mesa · agenda")
@ApiBearerAuth()
@Controller()
export class AgendaController {
  constructor(
    @Inject(DB) private readonly db: MesaDb,
    @Inject(AgendaService) private readonly agenda: AgendaService,
    @Inject(CalendarService) private readonly calendarService: CalendarService,
    @Inject(VisitsService) private readonly visitsService: VisitsService,
    @Inject(TechniciansService) private readonly technicianService: TechniciansService,
  ) {}

  @Roles("admin", "coordinador", "ventas", "tecnico")
  @Get("agenda/slots")
  @ApiOperation({ summary: "Free pre-sale visit slots for the booking horizon (the public site gets the same list through ventas)" })
  freeSlots() {
    return this.db.transaction(async (tx) => {
      const free = await this.agenda.listFree(tx);
      return {
        technician: { id: free.technician.id, name: free.technician.name },
        from: free.from.toISOString(),
        to: free.to.toISOString(),
        durationMin: free.cfg.visitDurationMin,
        slots: free.slots.map((s) => s.toISOString()),
      };
    });
  }

  @Roles("admin", "coordinador", "ventas", "tecnico")
  @Get("visits")
  @CustomerData({ resource: "visitas", account: "query:accountId" }) // Phase 5: recorded only when filtered by account
  @ApiOperation({ summary: "Visits in a date range (default: next 30 days), filterable by technician, account, ticket and status" })
  visits(@Query(new ZodValidationPipe(visitsQuery)) q: VisitsQuery): Promise<VisitView[]> {
    return this.db.transaction((tx) => this.visitsService.list(tx, q));
  }

  @Roles("admin", "coordinador")
  @Post("agenda/blocks")
  @ApiOperation({ summary: "Block every slot starting inside [from, to) (vacation, training, long job)" })
  block(@Body(new ZodValidationPipe(blockBody)) body: BlockBody, @CurrentUser() user: AuthUser | undefined) {
    return this.db.transaction((tx) => this.agenda.block(tx, body.from, body.to, body.note, user));
  }

  @Roles("admin", "coordinador")
  @Post("agenda/unblock")
  unblock(@Body(new ZodValidationPipe(unblockBody)) body: { ids: string[] }) {
    return this.db.transaction((tx) => this.agenda.unblock(tx, body.ids));
  }

  @Roles("admin", "coordinador", "ventas", "tecnico")
  @Get("calendar")
  @ApiOperation({ summary: "Opening hours, slot starts, holidays and the holiday horizon (holidayWarning: < 183 days left)" })
  calendar() {
    return this.db.transaction((tx) => this.calendarService.view(tx, new Date()));
  }

  @Roles("admin")
  @Put("calendar")
  @ApiOperation({ summary: "Opening hours, visit slot starts, notice and horizon (open tickets are re-planned)" })
  updateCalendar(@Body(new ZodValidationPipe(calendarBody)) body: CalendarConfig, @CurrentUser() user: AuthUser | undefined) {
    return this.db.transaction((tx) => this.calendarService.update(tx, body, user));
  }

  @Roles("admin", "coordinador", "ventas", "tecnico")
  @Get("technicians")
  technicians(): Promise<TechnicianView[]> {
    return this.db.transaction((tx) => this.technicianService.list(tx));
  }
}
