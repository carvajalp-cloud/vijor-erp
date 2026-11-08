import { Controller, Get, Inject, Param, Query, type StreamableFile } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Roles, ZodValidationPipe } from "@vijor/service-kit";

import { AttributionService } from "../application/attribution.service.js";
import { NOT_FOUND, fail } from "../application/support.js";

import { type AttributionQueryDto, UUID_PARAM, attributionQuery, csvFile } from "./dto.js";

/** Attribution (§5.2, D30–D33): the ERP lead panel, the report and its CSV. */
@ApiTags("mercadeo · atribución")
@Controller()
export class AttributionController {
  constructor(@Inject(AttributionService) private readonly attribution: AttributionService) {}

  @Roles("ventas")
  @Get("leads/:id/attribution")
  @ApiOperation({ summary: "First and last touch of a lead and its funnel to money" })
  ofLead(@Param("id") id: string) {
    if (!UUID_PARAM.test(id)) throw fail.notFound(NOT_FOUND.lead);
    return this.attribution.ofLead(id.toLowerCase());
  }

  @Roles("ventas")
  @Get("attribution.csv")
  @ApiOperation({ summary: "Attribution report as CSV (BOM, CRLF, TOTAL row)" })
  async csv(@Query(new ZodValidationPipe(attributionQuery)) q: AttributionQueryDto): Promise<StreamableFile> {
    const { filename, body } = await this.attribution.csv(q);
    return csvFile(body, filename);
  }

  @Roles("ventas")
  @Get("attribution")
  @ApiOperation({ summary: "Single-touch attribution report (model primer|ultimo, by canal|fuente|campana)" })
  report(@Query(new ZodValidationPipe(attributionQuery)) q: AttributionQueryDto) {
    return this.attribution.report(q);
  }
}
