import { Body, Controller, Get, Inject, Post, Put, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { type AuthUser, CurrentUser, DB, type Database, Roles, ZodValidationPipe } from "@vijor/service-kit";

import { AgendaService } from "../application/agenda.service.js";
import type { CalendarConfig } from "../domain/agenda.js";
import { addDays } from "../domain/time.js";
import * as schema from "../infrastructure/db/index.js";

import { type BlockBody, blockBody, calendarBody, rangeQuery, unblockBody } from "./dto.js";

type Db = Database<typeof schema>;

@ApiTags("mesa · agenda")
@ApiBearerAuth()
@Controller()
export class AgendaController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(AgendaService) private readonly agenda: AgendaService,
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
  @ApiOperation({ summary: "Visits with their slot, in a date range (default: next 30 days)" })
  visits(@Query(new ZodValidationPipe(rangeQuery)) q: { from?: Date; to?: Date }) {
    const from = q.from ?? new Date();
    const to = q.to ?? addDays(from, 30);
    return this.db.transaction((tx) => this.agenda.listVisits(tx, from, to));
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
  calendar() {
    return this.db.transaction(async (tx) => {
      const c = await this.agenda.calendar(tx);
      return { config: c.cfg, holidays: c.holidayList };
    });
  }

  @Roles("admin")
  @Put("calendar")
  @ApiOperation({ summary: "Opening hours, visit slot starts, notice and horizon" })
  updateCalendar(@Body(new ZodValidationPipe(calendarBody)) body: CalendarConfig, @CurrentUser() user: AuthUser | undefined) {
    return this.db.transaction((tx) => this.agenda.updateCalendar(tx, body, user));
  }

  @Roles("admin", "coordinador", "ventas", "tecnico")
  @Get("technicians")
  technicians() {
    return this.db.query.technicians.findMany({ columns: { id: true, name: true, active: true } });
  }
}
