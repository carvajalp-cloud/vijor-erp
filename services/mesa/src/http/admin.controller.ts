import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { type AuthUser, CurrentUser, DB, ENV, JobsService, Roles, ZodValidationPipe } from "@vijor/service-kit";

import type { MesaEnv } from "../app.module.js";
import { CalendarService, isCalendarDay } from "../application/calendar.service.js";
import { MaintenanceService } from "../application/maintenance.service.js";
import { PreventiveService } from "../application/preventive.service.js";
import { SettingsService } from "../application/settings.service.js";
import { type MesaDb, iso } from "../application/support.js";
import { TechniciansService } from "../application/technicians.service.js";
import { VisitsService } from "../application/visits.service.js";
import { quotaPeriod } from "../domain/quota.js";

import {
  type HolidayBody,
  type JobAtBody,
  type PreventiveBody,
  type RepublishExtraVisitsBody,
  type TechnicianBody,
  type TechnicianPutBody,
  holidayBody,
  holidayDayParam,
  jobAtBody,
  orEmpty,
  preventiveBody,
  republishExtraVisitsBody,
  technicianBody,
  technicianPutBody,
  uuidParam,
} from "./dto.js";
import type { MesaStatus, PreventiveRunResult, SweepResult, TechnicianView } from "./views.js";

const invalidDay = () =>
  new BadRequestException({ message: "validation failed", errors: [{ path: "day", code: "invalid_date", message: "fecha inválida" }] });

/** Technicians, holidays, `/status` and the manual runs of the jobs (CONTRACT §4.3, §7). */
@ApiTags("mesa · administración")
@ApiBearerAuth()
@Controller()
export class AdminController {
  constructor(
    @Inject(DB) private readonly db: MesaDb,
    @Inject(TechniciansService) private readonly technicians: TechniciansService,
    @Inject(CalendarService) private readonly calendar: CalendarService,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(MaintenanceService) private readonly maintenance: MaintenanceService,
    @Inject(PreventiveService) private readonly preventive: PreventiveService,
    @Inject(VisitsService) private readonly visits: VisitsService,
    @Inject(JobsService) private readonly jobs: JobsService,
    @Inject(ENV) private readonly env: MesaEnv,
  ) {}

  private get devTools(): boolean {
    return this.env.ENV_NAME === "dev" || this.env.ENV_NAME === "test";
  }

  @Roles("admin")
  @Post("technicians")
  createTechnician(@Body(new ZodValidationPipe(technicianBody)) body: TechnicianBody, @CurrentUser() user: AuthUser | undefined): Promise<TechnicianView> {
    return this.db.transaction((tx) => this.technicians.create(tx, body, user));
  }

  @Roles("admin")
  @Put("technicians/:id")
  updateTechnician(
    @Param("id", new ZodValidationPipe(uuidParam)) id: string,
    @Body(new ZodValidationPipe(technicianPutBody)) body: TechnicianPutBody,
    @CurrentUser() user: AuthUser | undefined,
  ): Promise<TechnicianView> {
    return this.db.transaction((tx) => this.technicians.update(tx, id, body, user));
  }

  @Roles("admin")
  @Post("holidays")
  @ApiOperation({ summary: "Add a holiday (open tickets are re-planned in the same transaction)" })
  addHoliday(@Body(new ZodValidationPipe(holidayBody)) body: HolidayBody): Promise<{ day: string; name: string }> {
    if (!isCalendarDay(body.day)) throw invalidDay();
    return this.db.transaction((tx) => this.calendar.addHoliday(tx, body.day, body.name));
  }

  @Roles("admin")
  @Delete("holidays/:day")
  removeHoliday(@Param("day", new ZodValidationPipe(holidayDayParam)) day: string): Promise<{ removed: boolean }> {
    if (!isCalendarDay(day)) throw invalidDay();
    return this.db.transaction((tx) => this.calendar.removeHoliday(tx, day));
  }

  @Roles("admin", "coordinador", "tecnico", "ventas")
  @Get("status")
  @ApiOperation({ summary: "jobsEnabled only says Redis is configured: the in-process sweep always runs" })
  status(): Promise<MesaStatus> {
    return this.db.transaction(async (tx) => {
      const now = new Date();
      const since = await this.settings.whatsappTicketsSince(tx);
      const cal = await this.calendar.view(tx, now);
      return {
        envName: this.env.ENV_NAME,
        jobsEnabled: this.jobs.enabled,
        storageConfigured: Boolean(this.env.S3_ACCESS_KEY && this.env.S3_SECRET_KEY),
        lastSweepAt: iso(this.maintenance.lastSweepAt),
        whatsappTicketsSince: since.toISOString(),
        holidaysUntil: cal.holidaysUntil,
        holidayWarning: cal.holidayWarning,
        devTools: this.devTools,
      };
    });
  }

  @Roles("admin")
  @Post("jobs/sweep")
  @HttpCode(200)
  @ApiOperation({ summary: "One SLA and check-in sweep now (`at` only in dev/test: evaluation as of that instant, simulated)" })
  sweep(@Body(new ZodValidationPipe(orEmpty(jobAtBody))) body: JobAtBody): Promise<SweepResult> {
    const at = this.devTools ? body.at : undefined;
    return this.maintenance.sweep(at ?? new Date(), { simulated: at !== undefined });
  }

  @Roles("admin")
  @Post("admin/extra-visits/republish")
  @HttpCode(200)
  @ApiOperation({ summary: "A1: re-emit mesa.visita_extra.requerida for future billable visits never quoted (≤ 100; ventas is idempotent by visit)" })
  republishExtraVisits(@Body(new ZodValidationPipe(orEmpty(republishExtraVisitsBody))) body: RepublishExtraVisitsBody): Promise<{ emitted: number }> {
    return this.db.transaction((tx) => this.visits.republishExtraVisits(tx, { visitId: body.visitId, period: body.period }, new Date()));
  }

  @Roles("admin")
  @Post("jobs/preventive-visits")
  @HttpCode(200)
  @ApiOperation({ summary: "Book the monthly preventive visits of a period (default: the current Panamá month)" })
  preventiveVisits(@Body(new ZodValidationPipe(orEmpty(preventiveBody))) body: PreventiveBody): Promise<PreventiveRunResult> {
    const now = new Date();
    return this.preventive.run(body.period ?? quotaPeriod(now), now, { accountId: body.accountId });
  }
}
