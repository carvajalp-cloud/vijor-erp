import { Controller, Get, Inject, Param, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { Roles, ZodValidationPipe } from "@vijor/service-kit";

import { LeadsService } from "../application/leads.service.js";

import { listLeadsQuery, uuidParam } from "./dto.js";

@ApiTags("ventas · leads")
@ApiBearerAuth()
@Controller()
export class LeadsController {
  constructor(@Inject(LeadsService) private readonly leads: LeadsService) {}

  @Roles("admin", "ventas")
  @Get("leads")
  list(@Query(new ZodValidationPipe(listLeadsQuery)) q: { stage?: string; limit: number }) {
    return this.leads.listLeads(q.stage, q.limit);
  }

  @Roles("admin", "ventas")
  @Get("leads/:id")
  get(@Param("id", new ZodValidationPipe(uuidParam)) id: string) {
    return this.leads.getLead(id);
  }
}
