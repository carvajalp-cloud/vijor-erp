import { BadRequestException, Controller, Headers, HttpCode, Inject, Post, Req, Res, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { ENV, LOGGER, type Logger, Public, ZodValidationPipe } from "@vijor/service-kit";
import { v7 as uuidv7 } from "uuid";

import { type CreateLeadBody, createLeadBody } from "../application/inputs.js";
import { LeadsService } from "../application/leads.service.js";
import { ServiceProposalsService } from "../application/service-proposals.service.js";
import { looksLikeSpam } from "../domain/lead.js";
import { siteDeliveryId, siteLeadEnvelope, verifySiteSignature } from "../domain/site-lead.js";

export interface RawBodyRequest {
  rawBody?: Buffer | undefined;
}

export interface StatusSink {
  status(code: number): unknown;
}

export interface SiteLeadsEnv {
  SITE_LEADS_HMAC_SECRET?: string | undefined;
}

/**
 * Phase 13: `POST /api/v1/site/leads` — the public site on Cloudflare Workers relays a form here through
 * `api.<apex>/leads` (edge allow-list). Authenticated by the HMAC over the raw body (domain/site-lead.ts); the Worker
 * already checked Turnstile, so ventas does not check it again. No throttler (all Worker requests share few IPs; the
 * edge limits the route). Answers: 201 {id}, 200 {id: null, duplicate: true} for a delivery already stored, 400 with
 * the field errors the form maps, 401 bad signature, 503 when the secret is not configured.
 */
@ApiTags("ventas · sitio")
@Controller("site")
export class SiteLeadsController {
  constructor(
    @Inject(LeadsService) private readonly leads: LeadsService,
    @Inject(ServiceProposalsService) private readonly proposals: ServiceProposalsService,
    @Inject(ENV) private readonly env: SiteLeadsEnv,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  @Public()
  @Post("leads")
  @HttpCode(201)
  @ApiOperation({ summary: "A lead relayed by the public site's Worker (X-Vijor-Signature t=…,v1=…, X-Vijor-Delivery), idempotent by delivery" })
  async relay(
    @Req() req: RawBodyRequest,
    @Headers("x-vijor-signature") signature: string | undefined,
    @Headers("x-vijor-delivery") delivery: string | undefined,
    @Res({ passthrough: true }) res: StatusSink,
  ): Promise<{ id: string | null; duplicate?: boolean }> {
    const secret = this.env.SITE_LEADS_HMAC_SECRET;
    if (!secret) throw new ServiceUnavailableException({ message: "site_leads_disabled" });

    const raw = Buffer.isBuffer(req.rawBody) ? req.rawBody : Buffer.alloc(0);
    const check = verifySiteSignature({ secret, header: signature, rawBody: raw, nowSec: Math.floor(Date.now() / 1000) });
    if (!check.ok) {
      this.log.warn({ reason: check.reason }, "site lead: signature refused");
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
    const envelope = new ZodValidationPipe(siteLeadEnvelope).transform(json);
    const body = new ZodValidationPipe(createLeadBody).transform(envelope.lead);
    const ctx = { ip: envelope.client.ip, userAgent: envelope.client.userAgent };

    if (looksLikeSpam({ honeypot: body.website, message: body.message })) {
      this.log.info({ ip: ctx.ip }, "site lead: honeypot/spam, discarded");
      return { id: uuidv7() };
    }
    const out = await this.leads.createSiteLead(body, ctx, deliveryId.data);
    if (out.duplicate) {
      res.status(200);
      return { id: null, duplicate: true };
    }
    if (body.selfQuote && body.email) await this.selfQuote(out.id, body.selfQuote);
    return { id: out.id };
  }

  /**
   * Plan C: the self-quote becomes a priced service proposal and, when it needs no approval, it is sent by e-mail at
   * once (the customer accepts and signs online). Any failure leaves the lead for Pablo, never a failed form.
   */
  private async selfQuote(leadId: string, q: NonNullable<CreateLeadBody["selfQuote"]>): Promise<void> {
    if (q.services.includes("respaldo") && !q.hasSecondLink) {
      this.log.info({ leadId }, "site self-quote: «Siempre en línea» without a second link; the lead waits for Pablo");
      return;
    }
    try {
      const own = q.services.includes("respaldo") ? { ownSecondLink: { description: "Segundo enlace del cliente" } } : {};
      const p = await this.proposals.create(leadId, { services: q.services, sites: q.sites, users: q.users, usesOwnInternet: true, ...own }, undefined);
      if (p.status === "aprobada") await this.proposals.send(p.id, { channel: "email" }, undefined);
      this.log.info({ leadId, proposal: p.number, status: p.status }, "site self-quote created");
    } catch (err) {
      this.log.warn({ leadId, err: err instanceof Error ? err.message : String(err) }, "site self-quote failed; the lead waits for Pablo");
    }
  }
}

