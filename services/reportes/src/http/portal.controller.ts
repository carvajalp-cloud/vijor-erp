import { Controller, Get, HttpCode, Inject, Param, Post, Query, type StreamableFile } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { AccessRecorder, type AuthUser, CurrentUser, CustomerData, PortalAccount, ZodValidationPipe } from "@vijor/service-kit";

import { AccessLogService } from "../application/access-log.service.js";
import { ReportsService } from "../application/reports.service.js";
import { NOT_FOUND, fail } from "../application/support.js";
import { reportFileName } from "../application/views.js";
import { periodLabel } from "../domain/format.js";

import { type AccessLogQuery, UUID_PARAM, accessLogQuery, pdfFile } from "./dto.js";

/**
 * Customer endpoints (§5.5, D3/D4): the account comes only from `@PortalAccount()` (role cliente + accountId, no staff
 * role, `azp portal`); a report of another account is a 404. The customer's own reads are recorded (`@CustomerData`),
 * the PDF download by the recorder and the sign-in by `POST /portal/sessions` itself (§19 M4).
 */
@ApiTags("reportes · portal")
@Controller("portal")
export class PortalController {
  constructor(
    @Inject(ReportsService) private readonly reports: ReportsService,
    @Inject(AccessLogService) private readonly accessLog: AccessLogService,
    @Inject(AccessRecorder) private readonly recorder: AccessRecorder,
  ) {}

  @Get("reports")
  @CustomerData({ resource: "reportes", account: "portal" })
  @ApiOperation({ summary: "The account's generated monthly reports, newest first" })
  list(@PortalAccount() accountId: string) {
    return this.reports.portalList(accountId);
  }

  @Get("reports/:id/pdf")
  @ApiOperation({ summary: "PDF of one of the account's reports" })
  async pdf(@PortalAccount() accountId: string, @Param("id") id: string, @CurrentUser() user: AuthUser | undefined): Promise<StreamableFile> {
    if (!UUID_PARAM.test(id)) throw fail.notFound(NOT_FOUND.report);
    const row = await this.reports.findGenerated(id.toLowerCase(), accountId);
    if (!row) throw fail.notFound(NOT_FOUND.report);
    const pdf = await this.reports.pdfOf(row);
    await this.recorder.record(user, { accountId, resource: "reporte", resourceId: row.id, resourceLabel: periodLabel(row.period), action: "descarga" });
    return pdfFile(pdf, reportFileName(row.period));
  }

  @Get("access-log")
  @CustomerData({ resource: "bitacora", account: "portal" })
  @ApiOperation({ summary: "Access log of the account (quien=vijor|equipo|todos)" })
  accessLogList(@PortalAccount() accountId: string, @Query(new ZodValidationPipe(accessLogQuery)) q: AccessLogQuery) {
    return this.accessLog.list(accountId, q);
  }

  @Post("sessions")
  @HttpCode(204)
  @ApiOperation({ summary: "Records a portal sign-in (portal_login), throttled to one per 10 minutes" })
  async session(@PortalAccount() accountId: string, @CurrentUser() user: AuthUser | undefined): Promise<void> {
    await this.accessLog.recordPortalLogin(user, accountId);
  }
}
