import { BadRequestException, Body, Controller, Delete, Get, Headers, HttpCode, Inject, Ip, Param, Post, Query, UseGuards } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { ThrottlerGuard } from "@nestjs/throttler";
import { LOGGER, type Logger, Public, ZodValidationPipe } from "@vijor/service-kit";
import { v7 as uuidv7 } from "uuid";

import { LeadsService } from "../application/leads.service.js";
import { looksLikeSpam } from "../domain/lead.js";
import { TurnstileService } from "../infrastructure/turnstile.js";

import { type CreateLeadBody, type VisitRequestBody, cancelBody, createLeadBody, tokenQuery, uuidParam, visitRequestBody } from "./dto.js";

/**
 * The only endpoints the public host mounts (ADR-0006): forms and the free-visit
 * booking. Honeypot + Turnstile + throttling (brief §3). Bots get a 201 and nothing stored.
 */
@ApiTags("ventas · público")
@Controller()
@UseGuards(ThrottlerGuard)
export class PublicController {
  constructor(
    @Inject(LeadsService) private readonly leads: LeadsService,
    @Inject(TurnstileService) private readonly turnstile: TurnstileService,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  private async gate(body: { website?: string | undefined; message?: string | undefined; turnstileToken?: string | undefined }, ip: string | undefined): Promise<boolean> {
    if (looksLikeSpam({ honeypot: body.website, message: body.message })) {
      this.log.info({ ip }, "public form: honeypot/spam, discarded");
      return false;
    }
    if (!(await this.turnstile.verify(body.turnstileToken, ip))) {
      throw new BadRequestException({ message: "captcha", errors: [{ path: "turnstileToken", message: "verificación fallida" }] });
    }
    return true;
  }

  @Public()
  @Post("leads")
  @HttpCode(201)
  @ApiOperation({ summary: "A public form (cobertura, planes, cotización, contacto) becomes a lead" })
  async createLead(@Body(new ZodValidationPipe(createLeadBody)) body: CreateLeadBody, @Ip() ip: string, @Headers("user-agent") userAgent: string | undefined) {
    if (!(await this.gate(body, ip))) return { id: uuidv7() };
    return this.leads.createLead(body, { ip, userAgent });
  }

  @Public()
  @Get("visit-requests/availability")
  @ApiOperation({ summary: "Free 2-hour visit slots (Panamá time) as published by mesa" })
  availability() {
    return this.leads.availability();
  }

  @Public()
  @Post("visit-requests")
  @HttpCode(201)
  @ApiOperation({ summary: "Book the free 2-hour visit on an offered slot; mesa confirms through the saga" })
  async requestVisit(@Body(new ZodValidationPipe(visitRequestBody)) body: VisitRequestBody, @Ip() ip: string, @Headers("user-agent") userAgent: string | undefined) {
    if (!(await this.gate(body, ip))) return { ok: true, visitRequestId: uuidv7(), leadId: uuidv7(), token: "0".repeat(48), status: "solicitada" };
    const result = await this.leads.requestVisit(body, { ip, userAgent });
    if (!result.ok) {
      throw new BadRequestException({
        message: "slot not available",
        errors: [{ path: "startAt", message: "ese horario ya no está disponible" }],
        availability: result.availability,
      });
    }
    return result;
  }

  @Public()
  @Get("visit-requests/:id")
  status(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Query("token", new ZodValidationPipe(tokenQuery)) token: string) {
    return this.leads.getVisitRequest(id, token);
  }

  @Public()
  @Delete("visit-requests/:id")
  cancel(
    @Param("id", new ZodValidationPipe(uuidParam)) id: string,
    @Query("token", new ZodValidationPipe(tokenQuery)) token: string,
    @Body(new ZodValidationPipe(cancelBody)) body: { reason?: string } | undefined,
  ) {
    return this.leads.cancelVisitRequest(id, token, body?.reason);
  }
}
