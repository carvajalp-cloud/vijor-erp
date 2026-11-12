import { Body, Controller, Get, Inject, Param, Patch, Post, Query, Res } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { type AuthUser, CurrentUser, CustomerData, DB, Roles, ZodValidationPipe } from "@vijor/service-kit";

import { EquipmentService } from "../application/equipment.service.js";
import type { MesaDb } from "../application/support.js";

import {
  type AccountEquipmentQuery,
  type EquipmentBody,
  type EquipmentPatchBody,
  type EquipmentQuery,
  accountEquipmentQuery,
  equipmentBody,
  equipmentPatchBody,
  equipmentQuery,
  uuidParam,
} from "./dto.js";
import { type ReplyHeaders, respond } from "./support.js";
import type { EquipmentView } from "./views.js";

/** Customer equipment (F8): the manual register from the ERP and the PWA; RMM rows are history (Phase 8, D13). */
@ApiTags("mesa · inventario")
@ApiBearerAuth()
@Controller()
export class EquipmentController {
  constructor(
    @Inject(DB) private readonly db: MesaDb,
    @Inject(EquipmentService) private readonly equipment: EquipmentService,
  ) {}

  @Roles("admin", "coordinador", "tecnico", "ventas")
  @Get("accounts/:id/equipment")
  @CustomerData({ resource: "equipos", account: "param:id" })
  forAccount(
    @Param("id", new ZodValidationPipe(uuidParam)) id: string,
    @Query(new ZodValidationPipe(accountEquipmentQuery)) q: AccountEquipmentQuery,
  ): Promise<EquipmentView[]> {
    return this.db.transaction((tx) => this.equipment.listForAccount(tx, id, q));
  }

  @Roles("admin", "coordinador", "tecnico")
  @Post("accounts/:id/equipment")
  @ApiOperation({ summary: "Register equipment (source manual); a clientEventId replay answers the stored response" })
  async create(
    @Param("id", new ZodValidationPipe(uuidParam)) id: string,
    @Body(new ZodValidationPipe(equipmentBody)) body: EquipmentBody,
    @CurrentUser() user: AuthUser | undefined,
    @Res({ passthrough: true }) res: ReplyHeaders,
  ): Promise<unknown> {
    return respond(res, await this.db.transaction((tx) => this.equipment.create(tx, id, body, user)));
  }

  @Roles("admin", "coordinador", "tecnico")
  @Patch("equipment/:id")
  @ApiOperation({ summary: "Edit or retire equipment" })
  async update(
    @Param("id", new ZodValidationPipe(uuidParam)) id: string,
    @Body(new ZodValidationPipe(equipmentPatchBody)) body: EquipmentPatchBody,
    @CurrentUser() user: AuthUser | undefined,
    @Res({ passthrough: true }) res: ReplyHeaders,
  ): Promise<unknown> {
    return respond(res, await this.db.transaction((tx) => this.equipment.update(tx, id, body, user)));
  }

  @Roles("admin", "coordinador", "tecnico", "ventas")
  @Get("equipment")
  list(@Query(new ZodValidationPipe(equipmentQuery)) q: EquipmentQuery): Promise<(EquipmentView & { company: string })[]> {
    return this.db.transaction((tx) => this.equipment.list(tx, q));
  }
}
