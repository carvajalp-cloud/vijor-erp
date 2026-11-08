import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, type StreamableFile } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { AccessRecorder, type AuthUser, CurrentUser, CustomerData, Roles, ZodValidationPipe } from "@vijor/service-kit";

import { AccessLogService } from "../application/access-log.service.js";
import { ReportsService } from "../application/reports.service.js";
import { NOT_FOUND, fail } from "../application/support.js";
import { SweepService } from "../application/sweep.service.js";
import { reportFileName } from "../application/views.js";
import { periodLabel } from "../domain/format.js";

import { type AccessLogQuery, type JobsBody, type ReportsListQuery, UUID_PARAM, accessLogQuery, jobsBody, orEmpty, pdfFile, reportsListQuery } from "./dto.js";

/** Staff endpoints (§5.5): the ERP's Reportes and Bitácora tabs, the report list and the sweep on demand. */
@ApiTags("reportes · personal")
@Controller()
export class StaffController {
  constructor(
    @Inject(ReportsService) private readonly reports: ReportsService,
    @Inject(AccessLogService) private readonly accessLog: AccessLogService,
    @Inject(SweepService) private readonly sweep: SweepService,
    @Inject(AccessRecorder) private readonly recorder: AccessRecorder,
  ) {}

  @Roles("admin", "coordinador", "contador", "ventas")
  @Get("accounts/:id/reports")
  @CustomerData({ resource: "reportes", account: "param:id" })
  @ApiOperation({ summary: "An account's reports with delivery per channel (ERP tab)" })
  accountReports(@Param("id") id: string) {
    if (!UUID_PARAM.test(id)) throw fail.notFound(NOT_FOUND.account);
    return this.reports.accountReports(id.toLowerCase());
  }

  @Roles("admin", "coordinador", "contador", "ventas")
  @Get("reports")
  @ApiOperation({ summary: "Reports of every account, optionally by period and status" })
  list(@Query(new ZodValidationPipe(reportsListQuery)) q: ReportsListQuery) {
    return this.reports.list(q);
  }

  @Roles("admin", "coordinador", "contador", "ventas")
  @Get("reports/:id/pdf")
  @ApiOperation({ summary: "PDF of a generated report (recorded in the account's access log)" })
  async pdf(@Param("id") id: string, @CurrentUser() user: AuthUser | undefined): Promise<StreamableFile> {
    if (!UUID_PARAM.test(id)) throw fail.notFound(NOT_FOUND.report);
    const row = await this.reports.findGenerated(id.toLowerCase());
    if (!row) throw fail.notFound(NOT_FOUND.report);
    const pdf = await this.reports.pdfOf(row);
    await this.recorder.record(user, { accountId: row.accountId, resource: "reporte", resourceId: row.id, resourceLabel: periodLabel(row.period), action: "descarga" });
    return pdfFile(pdf, reportFileName(row.period));
  }

  @Roles("admin", "coordinador")
  @Get("accounts/:id/access-log")
  @CustomerData({ resource: "bitacora", account: "param:id" })
  @ApiOperation({ summary: "The account's access log, same rows as the portal (ERP tab)" })
  accountAccessLog(@Param("id") id: string, @Query(new ZodValidationPipe(accessLogQuery)) q: AccessLogQuery) {
    if (!UUID_PARAM.test(id)) throw fail.notFound(NOT_FOUND.account);
    return this.accessLog.list(id.toLowerCase(), q);
  }

  @Roles("admin")
  @Post("jobs/reports")
  @HttpCode(200)
  @ApiOperation({ summary: "Run the monthly-report sweep now (or as of `at`); held accounts and REPORTS_ENABLED are honoured" })
  run(@Body(new ZodValidationPipe(orEmpty(jobsBody))) body: JobsBody) {
    return this.sweep.run(body.at ? new Date(body.at) : new Date(), { honourEnabled: true });
  }
}
