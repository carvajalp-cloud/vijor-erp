import { BadRequestException, Controller, Get, Headers, HttpCode, Inject, Param, ParseUUIDPipe, Post, Req, Res, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { ENV, LOGGER, type Logger, Public, Roles, ZodValidationPipe } from "@vijor/service-kit";
import { v7 as uuidv7 } from "uuid";

import { DiagnosticsService } from "../application/diagnostics.service.js";
import { type CreateLeadBody, createLeadBody } from "../application/inputs.js";
import { siteDiagnosticEnvelope } from "../domain/diagnostic.js";
import { looksLikeSpam } from "../domain/lead.js";
import { siteDeliveryId, verifySiteSignature } from "../domain/site-lead.js";

import type { RawBodyRequest, StatusSink } from "./site-leads.controller.js";

export interface SiteDiagnosticsEnv {
  SITE_DIAG_HMAC_SECRET?: string | undefined;
}

/**
 * Phase O3: `POST /api/v1/site/diagnosticos` — the self-diagnosis Worker relays a finished (or abandoned) diagnosis
 * through `api.<apex>/diagnosticos`. Same HMAC scheme as the site leads with its own secret (one token per app).
 * Answers: 201 {id, leadId, outcome}, 200 {duplicate: true}, 400, 401, 503 when the secret is not configured.
 */
@ApiTags("ventas · autodiagnóstico")
@Controller()
export class DiagnosticsController {
  constructor(
    @Inject(DiagnosticsService) private readonly diagnostics: DiagnosticsService,
    @Inject(ENV) private readonly env: SiteDiagnosticsEnv,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  @Public()
  @Post("site/diagnosticos")
  @HttpCode(201)
  @ApiOperation({ summary: "A self-diagnosis relayed by its Worker (X-Vijor-Signature, X-Vijor-Delivery), idempotent by delivery" })
  async relay(
    @Req() req: RawBodyRequest,
    @Headers("x-vijor-signature") signature: string | undefined,
    @Headers("x-vijor-delivery") delivery: string | undefined,
    @Res({ passthrough: true }) res: StatusSink,
  ) {
    const secret = this.env.SITE_DIAG_HMAC_SECRET;
    if (!secret) throw new ServiceUnavailableException({ message: "site_diagnostics_disabled" });
    const raw = Buffer.isBuffer(req.rawBody) ? req.rawBody : Buffer.alloc(0);
    const check = verifySiteSignature({ secret, header: signature, rawBody: raw, nowSec: Math.floor(Date.now() / 1000) });
    if (!check.ok) {
      this.log.warn({ reason: check.reason }, "diagnostic: signature refused");
      throw new UnauthorizedException({ message: "firma_invalida", reason: check.reason });
    }
    const deliveryId = siteDeliveryId.safeParse(delivery);
    if (!deliveryId.success) throw new BadRequestException({ message: "delivery", errors: [{ path: "delivery", message: "X-Vijor-Delivery must be a UUID" }] });

    let json: unknown;
    try {
      json = JSON.parse(raw.toString("utf8"));
    } catch {
      throw new BadRequestException({ message: "invalid json" });
    }
    const envelope = new ZodValidationPipe(siteDiagnosticEnvelope).transform(json);
    let contact: CreateLeadBody | undefined;
    if (!envelope.link && envelope.contact) {
      contact = new ZodValidationPipe(createLeadBody).transform(envelope.contact);
      if (looksLikeSpam({ honeypot: contact.website, message: contact.message })) {
        this.log.info({ ip: envelope.client.ip }, "diagnostic: honeypot/spam, discarded");
        return { id: uuidv7(), leadId: uuidv7(), outcome: "completo" as const };
      }
    }
    const out = await this.diagnostics.receive(envelope, contact, deliveryId.data);
    if (out.duplicate) {
      res.status(200);
      return { duplicate: true };
    }
    return { id: out.id, leadId: out.leadId, outcome: out.outcome };
  }

  @Roles("admin", "ventas")
  @Get("leads/:id/diagnosticos")
  @ApiOperation({ summary: "The lead's self-diagnoses (bill photo as a 10-minute link)" })
  list(@Param("id", new ParseUUIDPipe()) id: string) {
    return this.diagnostics.list(id);
  }

  @Roles("admin", "ventas")
  @Post("leads/:id/diagnostico-enlace")
  @HttpCode(200)
  @ApiOperation({ summary: "A signed self-diagnosis link for this lead (valid 14 days)" })
  link(@Param("id", new ParseUUIDPipe()) id: string) {
    return this.diagnostics.link(id);
  }
}
