import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { type AuthUser, CurrentUser, Roles, ZodValidationPipe } from "@vijor/service-kit";
import { z } from "zod";

import { PresetsService } from "../application/presets.service.js";

const presetBody = z
  .object({
    kind: z.enum(["computadoras", "impresoras", "redes", "camaras", "licencias", "proyecto"]),
    description: z.string().trim().min(1).max(200),
    unitPrice: z.string().trim().regex(/^\d{1,6}(\.\d{1,2})?$/).refine((v) => Number(v) > 0),
    billing: z.enum(["unico", "mensual"]),
  })
  .strict();
const idsBody = z.object({ ids: z.array(z.string().uuid()).max(50) }).strict();
const uuid = z.string().uuid();

/** "Mis productos" of the ERP quote form (admin, ventas). */
@ApiTags("ventas · ERP")
@ApiBearerAuth()
@Controller()
export class PresetsController {
  constructor(@Inject(PresetsService) private readonly presets: PresetsService) {}

  @Roles("admin", "ventas")
  @Get("item-presets")
  @ApiOperation({ summary: "Saved product and service lines, most used first" })
  list() {
    return this.presets.list();
  }

  @Roles("admin", "ventas")
  @Post("item-presets")
  @ApiOperation({ summary: "Save a line (same description = update its price, kind and billing)" })
  save(@Body(new ZodValidationPipe(presetBody)) body: z.infer<typeof presetBody>, @CurrentUser() user: AuthUser | undefined) {
    return this.presets.save(body, user);
  }

  @Roles("admin", "ventas")
  @Post("item-presets/used")
  @HttpCode(204)
  @ApiOperation({ summary: "Count a use of these saved lines (ordering only)" })
  async used(@Body(new ZodValidationPipe(idsBody)) body: z.infer<typeof idsBody>) {
    await this.presets.used(body.ids);
  }

  @Roles("admin", "ventas")
  @Delete("item-presets/:id")
  @HttpCode(204)
  async remove(@Param("id", new ZodValidationPipe(uuid)) id: string) {
    await this.presets.remove(id);
  }
}
