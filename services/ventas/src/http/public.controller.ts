import { BadRequestException, Body, Controller, Delete, Get, Headers, HttpCode, Inject, Ip, Param, Post, Query, StreamableFile, UseGuards } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { ThrottlerGuard } from "@nestjs/throttler";
import { LOGGER, type Logger, Public, ZodValidationPipe } from "@vijor/service-kit";
import { v7 as uuidv7 } from "uuid";

import { ContractsService } from "../application/contracts.service.js";
import { LeadsService } from "../application/leads.service.js";
import { QuotesService } from "../application/quotes.service.js";
import { looksLikeSpam } from "../domain/lead.js";
import { TurnstileService } from "../infrastructure/turnstile.js";

import {
  type AcceptExtraVisitBody,
  acceptExtraVisitBody,
  type AcceptQuoteBody,
  acceptQuoteBody,
  type PublicQuantitiesBody,
  publicQuantitiesBody,
  cancelBody,
  type CreateLeadBody,
  createLeadBody,
  otpRequestBody,
  type RejectExtraVisitBody,
  rejectExtraVisitBody,
  type SignBody,
  signBody,
  tokenQuery,
  uuidParam,
  type VisitRequestBody,
  visitRequestBody,
} from "./dto.js";

/**
 * The only endpoints the public host mounts (ADR-0006): forms, the free-visit
 * booking, and the token-protected quote acceptance and contract signature.
 * Honeypot + Turnstile + throttling (brief §3). Bots get a 201 and nothing stored.
 */
@ApiTags("ventas · público")
@Controller()
@UseGuards(ThrottlerGuard)
export class PublicController {
  constructor(
    @Inject(LeadsService) private readonly leads: LeadsService,
    @Inject(QuotesService) private readonly quotes: QuotesService,
    @Inject(ContractsService) private readonly contracts: ContractsService,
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

  private pdf(file: { buffer: Buffer; filename: string }): StreamableFile {
    return new StreamableFile(file.buffer, { type: "application/pdf", disposition: `inline; filename="${file.filename}"`, length: file.buffer.length });
  }

  // ── leads and the free visit (Phase 1) ─────────────────────────────────────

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
      throw new BadRequestException({ message: "slot not available", errors: [{ path: "startAt", message: "ese horario ya no está disponible" }], availability: result.availability });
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

  // ── quotes (Phase 2) ───────────────────────────────────────────────────────

  @Public()
  @Get("quotes/:id/public")
  quotePublic(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Query("token", new ZodValidationPipe(tokenQuery)) token: string) {
    return this.quotes.getPublic(id, token);
  }

  @Public()
  @Get("quotes/:id/public/pdf")
  async quotePdf(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Query("token", new ZodValidationPipe(tokenQuery)) token: string) {
    return this.pdf(await this.quotes.publicPdf(id, token));
  }

  @Public()
  @Post("quotes/:id/public/quantities")
  @HttpCode(200)
  @ApiOperation({ summary: "The customer changes quantities before accepting; answers the re-priced public quote" })
  quoteQuantities(
    @Param("id", new ZodValidationPipe(uuidParam)) id: string,
    @Query("token", new ZodValidationPipe(tokenQuery)) token: string,
    @Body(new ZodValidationPipe(publicQuantitiesBody)) body: PublicQuantitiesBody,
  ) {
    return this.quotes.updateQuantities(id, token, body);
  }

  @Public()
  @Post("quotes/:id/public/accept")
  @ApiOperation({ summary: "The customer accepts and gives the legal data; the contract is created and sent for signature" })
  async acceptQuote(
    @Param("id", new ZodValidationPipe(uuidParam)) id: string,
    @Query("token", new ZodValidationPipe(tokenQuery)) token: string,
    @Body(new ZodValidationPipe(acceptQuoteBody)) body: AcceptQuoteBody,
    @Ip() ip: string,
    @Headers("user-agent") userAgent: string | undefined,
  ) {
    if (!(await this.gate(body, ip))) return { contractId: uuidv7(), contractToken: "0".repeat(48), alreadyAccepted: false };
    return this.quotes.accept(id, token, body, { ip, userAgent });
  }

  // ── extra-visit quotes (A1, D10): no legal data, no contract ───────────────

  @Public()
  @Post("quotes/:id/public/accept-extra-visit")
  @HttpCode(200)
  @ApiOperation({ summary: "The customer accepts an automatic extra-visit quote before its deadline" })
  async acceptExtraVisit(
    @Param("id", new ZodValidationPipe(uuidParam)) id: string,
    @Query("token", new ZodValidationPipe(tokenQuery)) token: string,
    @Body(new ZodValidationPipe(acceptExtraVisitBody)) body: AcceptExtraVisitBody,
    @Ip() ip: string,
    @Headers("user-agent") userAgent: string | undefined,
  ) {
    if (!(await this.gate(body, ip))) return { status: "aceptada" as const, alreadyAnswered: false };
    return this.quotes.acceptExtraVisit(id, token, { ip, userAgent });
  }

  @Public()
  @Post("quotes/:id/public/reject-extra-visit")
  @HttpCode(200)
  @ApiOperation({ summary: "The customer says the extra visit is not needed (mesa cancels it; nothing is billed)" })
  async rejectExtraVisit(
    @Param("id", new ZodValidationPipe(uuidParam)) id: string,
    @Query("token", new ZodValidationPipe(tokenQuery)) token: string,
    @Body(new ZodValidationPipe(rejectExtraVisitBody)) body: RejectExtraVisitBody,
    @Ip() ip: string,
    @Headers("user-agent") userAgent: string | undefined,
  ) {
    if (!(await this.gate(body, ip))) return { status: "rechazada" as const, alreadyAnswered: false };
    return this.quotes.rejectExtraVisit(id, token, body, { ip, userAgent });
  }

  // ── contracts and the digital signature (Phase 2) ──────────────────────────

  @Public()
  @Get("contracts/:id/public")
  contractPublic(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Query("token", new ZodValidationPipe(tokenQuery)) token: string) {
    return this.contracts.getPublic(id, token);
  }

  @Public()
  @Get("contracts/:id/public/pdf")
  async contractPdf(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Query("token", new ZodValidationPipe(tokenQuery)) token: string) {
    return this.pdf(await this.contracts.publicPdf(id, token));
  }

  @Public()
  @Post("contracts/:id/public/otp")
  @ApiOperation({ summary: "Send a one-time code to the signer's WhatsApp or email" })
  requestOtp(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Query("token", new ZodValidationPipe(tokenQuery)) token: string, @Body(new ZodValidationPipe(otpRequestBody)) body: { channel: "whatsapp" | "email" }) {
    return this.contracts.requestOtp(id, token, body.channel);
  }

  @Public()
  @Post("contracts/:id/public/sign")
  @ApiOperation({ summary: "Sign with the code: evidence stored, signed PDF generated, clientes onboards the account" })
  sign(
    @Param("id", new ZodValidationPipe(uuidParam)) id: string,
    @Query("token", new ZodValidationPipe(tokenQuery)) token: string,
    @Body(new ZodValidationPipe(signBody)) body: SignBody,
    @Ip() ip: string,
    @Headers("user-agent") userAgent: string | undefined,
  ) {
    return this.contracts.sign(id, token, body, { ip, userAgent });
  }
}
