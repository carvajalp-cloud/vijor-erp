import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Put } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { type AuthUser, CurrentUser, ENV, Roles, ZodValidationPipe } from "@vijor/service-kit";

import { CampaignsService } from "../application/campaigns.service.js";
import { type MerEnv, NOT_FOUND, assertDevAt, fail } from "../application/support.js";

import {
  type CreateCampaignBody,
  type MessageBody,
  type PatchCampaignBody,
  type PreviewBody,
  type ScheduleBody,
  UUID_PARAM,
  createCampaignBody,
  messageBody,
  orEmpty,
  patchCampaignBody,
  previewBody,
  scheduleBody,
} from "./dto.js";

const idOf = (id: string): string => {
  if (!UUID_PARAM.test(id)) throw fail.notFound(NOT_FOUND.campaign);
  return id.toLowerCase();
};

/** Campaigns (§5.2, D23, F6): drafts by admin/ventas; approval by admin only. */
@ApiTags("mercadeo · campañas")
@Controller("campaigns")
export class CampaignsController {
  constructor(
    @Inject(ENV) private readonly env: MerEnv,
    @Inject(CampaignsService) private readonly campaigns: CampaignsService,
  ) {}

  @Roles("ventas")
  @Get()
  @ApiOperation({ summary: "Campaigns, newest first" })
  list() {
    return this.campaigns.list();
  }

  @Roles("ventas")
  @Post()
  @ApiOperation({ summary: "Create a draft campaign (409 codigo_existe)" })
  create(@Body(new ZodValidationPipe(createCampaignBody)) body: CreateCampaignBody, @CurrentUser() user: AuthUser | undefined) {
    return this.campaigns.create(body, user);
  }

  @Roles("ventas")
  @Get(":id")
  @ApiOperation({ summary: "A campaign with its messages and counts" })
  get(@Param("id") id: string) {
    return this.campaigns.detail(idOf(id));
  }

  @Roles("ventas")
  @Patch(":id")
  @ApiOperation({ summary: "Edit a draft (409 campana_no_editable)" })
  patch(@Param("id") id: string, @Body(new ZodValidationPipe(patchCampaignBody)) body: PatchCampaignBody, @CurrentUser() user: AuthUser | undefined) {
    return this.campaigns.patch(idOf(id), body, user);
  }

  @Roles("ventas")
  @Put(":id/messages/:channel")
  @ApiOperation({ summary: "The message of one channel ({{nombre}}, {{empresa}}; the footer is added by the system)" })
  putMessage(@Param("id") id: string, @Param("channel") channel: string, @Body(new ZodValidationPipe(messageBody)) body: MessageBody, @CurrentUser() user: AuthUser | undefined) {
    if (channel !== "whatsapp" && channel !== "email") throw fail.badRequest("canal_no_incluido");
    return this.campaigns.putMessage(idOf(id), channel, body, user);
  }

  @Roles("ventas")
  @Post(":id/preview")
  @HttpCode(200)
  @ApiOperation({ summary: "Audience, exclusions, rendered sample and promise-word warnings (`at` only in dev|test)" })
  preview(@Param("id") id: string, @Body(new ZodValidationPipe(orEmpty(previewBody))) body: PreviewBody) {
    assertDevAt(this.env, body.at);
    return this.campaigns.preview(idOf(id), body.at ? new Date(body.at) : new Date());
  }

  @Roles("admin")
  @Post(":id/approve")
  @HttpCode(200)
  @ApiOperation({ summary: "Approve (admin only): freezes segment and texts; warnings returned" })
  approve(@Param("id") id: string, @CurrentUser() user: AuthUser | undefined) {
    return this.campaigns.approve(idOf(id), user);
  }

  @Roles("ventas")
  @Post(":id/schedule")
  @HttpCode(200)
  @ApiOperation({ summary: "Schedule an approved campaign (409 no_aprobada, mercadeo_desactivado)" })
  schedule(@Param("id") id: string, @Body(new ZodValidationPipe(scheduleBody)) body: ScheduleBody, @CurrentUser() user: AuthUser | undefined) {
    return this.campaigns.schedule(idOf(id), new Date(body.at), user);
  }

  @Roles("ventas")
  @Post(":id/cancel")
  @HttpCode(200)
  @ApiOperation({ summary: "Cancel before it ends (pending sends omitted)" })
  cancel(@Param("id") id: string, @CurrentUser() user: AuthUser | undefined) {
    return this.campaigns.cancel(idOf(id), user);
  }

  @Roles("ventas")
  @Get(":id/sends")
  @ApiOperation({ summary: "Recipients and send status (last 500)" })
  sends(@Param("id") id: string) {
    return this.campaigns.recipients(idOf(id));
  }
}
