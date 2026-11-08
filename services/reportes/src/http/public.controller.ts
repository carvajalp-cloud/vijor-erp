import { Controller, Get, Inject, Param, Query, type StreamableFile } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Public } from "@vijor/service-kit";

import { AccessLogService } from "../application/access-log.service.js";
import { ReportsService } from "../application/reports.service.js";
import { NOT_FOUND, fail } from "../application/support.js";
import { reportFileName } from "../application/views.js";
import { periodLabel } from "../domain/format.js";

import { UUID_PARAM, pdfFile } from "./dto.js";

/**
 * The tokenized download link of the monthly report (D22, F6.8), called only by the portal's `/r/[id]/pdf` route:
 * 48-hex token compared in constant time; a wrong token, an expired link or a report not generated is a 404. Only this
 * download is recorded, as `sistema` "Enlace de descarga" (§19 M5).
 */
@ApiTags("reportes · público")
@Controller("public")
export class PublicController {
  constructor(
    @Inject(ReportsService) private readonly reports: ReportsService,
    @Inject(AccessLogService) private readonly accessLog: AccessLogService,
  ) {}

  @Public()
  @Get("reports/:id/pdf")
  @ApiOperation({ summary: "Report PDF with its download token" })
  async pdf(@Param("id") id: string, @Query("token") token: string | undefined): Promise<StreamableFile> {
    if (!UUID_PARAM.test(id)) throw fail.notFound(NOT_FOUND.report);
    const row = await this.reports.publicReport(id.toLowerCase(), typeof token === "string" ? token : undefined);
    const pdf = await this.reports.pdfOf(row);
    await this.accessLog.recordLinkDownload(row.accountId, row.id, periodLabel(row.period)).catch(() => false);
    return pdfFile(pdf, reportFileName(row.period));
  }
}
