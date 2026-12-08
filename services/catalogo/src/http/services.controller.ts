import { Body, Controller, Get, Inject, Param, Put } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { type AuthUser, CurrentUser, Public, Roles, ZodValidationPipe } from "@vijor/service-kit";

import { ServicesService } from "../application/services.service.js";

import { type UpsertCarrierBody, type UpsertServiceBody, carrierCodeParam, serviceCodeParam, upsertCarrierBody, upsertServiceBody } from "./dto.js";

/** A4 (Phase 9, ADR-0018): 2027 services (public without internal cost) and carriers (admin only: internal data). */
@ApiTags("catalogo · servicios 2027")
@Controller()
export class ServicesController {
  constructor(@Inject(ServicesService) private readonly services: ServicesService) {}

  @Public()
  @Get("services")
  @ApiOperation({ summary: "Active 2027 services with the price in force — never the internal cost (null price = Internet Vijor, cost + margin)" })
  list() {
    return this.services.list();
  }

  @ApiBearerAuth()
  @Roles("admin")
  @Get("admin/services")
  @ApiOperation({ summary: "Every 2027 service with internal cost, parameters and price history (admin)" })
  listAdmin() {
    return this.services.listAdmin();
  }

  @ApiBearerAuth()
  @Roles("admin")
  @Put("services/:code")
  @ApiOperation({ summary: "Create or update a 2027 service; a change of price, cost or parameter opens a new version and emits catalogo.servicio.actualizado" })
  upsert(
    @Param("code", new ZodValidationPipe(serviceCodeParam)) code: string,
    @Body(new ZodValidationPipe(upsertServiceBody)) body: UpsertServiceBody,
    @CurrentUser() user: AuthUser | undefined,
  ) {
    return this.services.upsert(code, body, user);
  }

  @ApiBearerAuth()
  @Roles("admin")
  @Get("admin/carriers")
  @ApiOperation({ summary: "Carriers and their «convenio de reventa vigente» checkbox (internal data)" })
  listCarriers() {
    return this.services.listCarriers();
  }

  @ApiBearerAuth()
  @Roles("admin")
  @Put("admin/carriers/:code")
  @ApiOperation({ summary: "Create or update a carrier; emits catalogo.operador.actualizado" })
  upsertCarrier(
    @Param("code", new ZodValidationPipe(carrierCodeParam)) code: string,
    @Body(new ZodValidationPipe(upsertCarrierBody)) body: UpsertCarrierBody,
    @CurrentUser() user: AuthUser | undefined,
  ) {
    return this.services.upsertCarrier(code, body, user);
  }
}
