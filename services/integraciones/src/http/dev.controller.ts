import { Body, Controller, ForbiddenException, Get, Inject, NotFoundException, Param, Post, Query, Res } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { DB, ENV, Public, Roles, ZodValidationPipe } from "@vijor/service-kit";
import { desc, eq, like } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { type IntegracionesDb, problem } from "../application/support.js";
import { type IngestAnswer, WebhookService } from "../application/webhook.service.js";
import { signatureHeader } from "../domain/signature.js";
import * as schema from "../infrastructure/db/index.js";
import { type IntegracionesEnv, devToolsEnabled } from "../infrastructure/env.js";

import {
  type DevAccessBody,
  type DevBadSignatureBody,
  type DevClaimBody,
  type DevControlsBody,
  type DevOutboxQuery,
  type DevReportBody,
  type DevTicketBody,
  type DevTicketResolveBody,
  type DevTicketUpdateBody,
  type DevUsageBody,
  type DevWebhookBody,
  devAccessBody,
  devBadSignatureBody,
  devClaimBody,
  devControlsBody,
  devOutboxQuery,
  devReportBody,
  devTicketBody,
  devTicketResolveBody,
  devTicketUpdateBody,
  devUsageBody,
  devWebhookBody,
  externalIdParam,
  idParam,
} from "./dto.js";
import type { StatusSink } from "./webhooks.controller.js";

/** A secret NetOps never has: `/dev/netops/bad-signature` signs with it to prove the 401 path. */
const WRONG_SECRET = "dev-simulator-wrong-secret-not-the-real-one";
const SIM_LINK_BASE = "https://netops.example.test";

type SimAnswer = Record<string, unknown> & { deliveryId: string };

/** The company name NetOps received (`NetopsCustomer.name`, §3.3), or null when the stored body has none. */
function companyOf(body: unknown): string | null {
  const name = typeof body === "object" && body !== null ? (body as { name?: unknown }).name : undefined;
  return typeof name === "string" ? name : null;
}

/**
 * Vijor NetOps simulator (CONTRACT §4.2, D15): `@Public()`, 403 `dev_only` unless ENV_NAME is dev|test and
 * NETOPS_MODE=simulated. Each route builds the NetOps body, signs it with NETOPS_WEBHOOK_SECRET and calls the same
 * `WebhookService.ingest` as the controller; it answers the ingest status code and body plus `deliveryId`.
 */
@ApiTags("integraciones · dev")
@Controller("dev")
export class DevController {
  constructor(
    @Inject(DB) private readonly db: IntegracionesDb,
    @Inject(ENV) private readonly env: IntegracionesEnv,
    @Inject(WebhookService) private readonly webhooks: WebhookService,
  ) {}

  private devOnly(): void {
    if (!devToolsEnabled(this.env)) throw new ForbiddenException(problem("dev_only", "solo en desarrollo con NETOPS_MODE=simulated"));
  }

  /** Signs and ingests one simulated NetOps delivery. */
  private async send(
    type: string,
    data: unknown,
    opts: { deliveryId?: string | undefined; version?: number; ageSec?: number; secret?: string } = {},
  ): Promise<{ deliveryId: string; answer: IngestAnswer }> {
    const deliveryId = opts.deliveryId ?? `sim-${uuidv7()}`;
    const now = new Date();
    const raw = JSON.stringify({ type, version: opts.version ?? 1, occurredAt: now.toISOString(), data });
    const t = Math.floor(now.getTime() / 1000) - (opts.ageSec ?? 0);
    const signature = signatureHeader(opts.secret ?? this.env.NETOPS_WEBHOOK_SECRET, t, raw);
    const answer = await this.webhooks.ingest(Buffer.from(raw, "utf8"), { event: type, delivery: deliveryId, signature }, { simulated: true }, now);
    return { deliveryId, answer };
  }

  private reply(res: StatusSink, r: { deliveryId: string; answer: IngestAnswer }, extra: Record<string, unknown> = {}): SimAnswer {
    res.status(r.answer.http);
    return { ...r.answer.body, ...extra, deliveryId: r.deliveryId };
  }

  private async ticketIdOf(externalId: string): Promise<string | undefined> {
    const [t] = await this.db.select({ ticketId: schema.netopsTickets.ticketId }).from(schema.netopsTickets).where(eq(schema.netopsTickets.externalId, externalId));
    return t?.ticketId;
  }

  @Public()
  @Post("netops/webhook")
  @ApiOperation({ summary: "DEV ONLY: any NetOps delivery {type, data} signed (optionally aged) and ingested" })
  async webhook(@Body(new ZodValidationPipe(devWebhookBody)) b: DevWebhookBody, @Res({ passthrough: true }) res: StatusSink): Promise<SimAnswer> {
    this.devOnly();
    return this.reply(res, await this.send(b.type, b.data, { deliveryId: b.deliveryId, version: b.version, ageSec: b.ageSec }));
  }

  @Public()
  @Post("netops/bad-signature")
  @ApiOperation({ summary: "DEV ONLY: a delivery signed with a wrong secret (proves the 401 path)" })
  async badSignature(@Body(new ZodValidationPipe(devBadSignatureBody)) b: DevBadSignatureBody, @Res({ passthrough: true }) res: StatusSink): Promise<SimAnswer> {
    this.devOnly();
    return this.reply(res, await this.send(b.type, b.data, { secret: WRONG_SECRET }));
  }

  @Public()
  @Post("netops/tickets")
  @ApiOperation({ summary: "DEV ONLY: NetOps asks for a ticket (ticket.requested)" })
  async ticket(@Body(new ZodValidationPipe(devTicketBody)) b: DevTicketBody, @Res({ passthrough: true }) res: StatusSink): Promise<SimAnswer> {
    this.devOnly();
    const externalId = b.externalId ?? `sim-${uuidv7()}`;
    const r = await this.send(
      "ticket.requested",
      {
        id: externalId,
        customerExternalId: b.accountId,
        ...(b.siteId ? { siteExternalId: b.siteId } : {}),
        kind: b.kind,
        severity: b.severity,
        title: b.title,
        ...(b.detail ? { detail: b.detail } : {}),
        startedAt: b.startedAt ?? new Date().toISOString(),
        links: [{ label: "Ver en Vijor NetOps (simulado)", url: `${SIM_LINK_BASE}/i/${encodeURIComponent(externalId)}` }],
      },
      { deliveryId: b.deliveryId },
    );
    const ticketId = await this.ticketIdOf(externalId);
    return this.reply(res, r, { externalId, ...(ticketId ? { ticketId } : {}) });
  }

  @Public()
  @Post("netops/tickets/:externalId/update")
  @ApiOperation({ summary: "DEV ONLY: NetOps adds a note (ticket.updated, status resolved closes it)" })
  async ticketUpdate(
    @Param("externalId", new ZodValidationPipe(externalIdParam)) externalId: string,
    @Body(new ZodValidationPipe(devTicketUpdateBody)) b: DevTicketUpdateBody,
    @Res({ passthrough: true }) res: StatusSink,
  ): Promise<SimAnswer> {
    this.devOnly();
    const r = await this.send(
      "ticket.updated",
      { id: externalId, at: new Date().toISOString(), note: b.note, ...(b.status ? { status: b.status } : {}) },
      { deliveryId: b.deliveryId },
    );
    return this.reply(res, r, { externalId });
  }

  @Public()
  @Post("netops/tickets/:externalId/resolve")
  @ApiOperation({ summary: "DEV ONLY: NetOps resolves the incident (incident.resolved)" })
  async ticketResolve(
    @Param("externalId", new ZodValidationPipe(externalIdParam)) externalId: string,
    @Body(new ZodValidationPipe(devTicketResolveBody)) b: DevTicketResolveBody,
    @Res({ passthrough: true }) res: StatusSink,
  ): Promise<SimAnswer> {
    this.devOnly();
    const r = await this.send(
      "incident.resolved",
      { id: externalId, resolvedAt: new Date().toISOString(), durationMin: b.durationMin ?? 0, ...(b.cause ? { cause: b.cause } : {}) },
      { deliveryId: b.deliveryId },
    );
    return this.reply(res, r, { externalId });
  }

  @Public()
  @Post("netops/usage")
  @ApiOperation({ summary: "DEV ONLY: monthly usage (usage.monthly); usersCounted defaults to devicesCounted, servers to 0" })
  async usage(@Body(new ZodValidationPipe(devUsageBody)) b: DevUsageBody, @Res({ passthrough: true }) res: StatusSink): Promise<SimAnswer> {
    this.devOnly();
    const r = await this.send(
      "usage.monthly",
      {
        customerExternalId: b.accountId,
        period: b.period,
        devicesCounted: b.devicesCounted,
        usersCounted: b.usersCounted ?? b.devicesCounted,
        servers: b.servers ?? 0,
        ...(b.detailUrl ? { detailUrl: b.detailUrl } : {}),
      },
      { deliveryId: b.deliveryId },
    );
    return this.reply(res, r);
  }

  @Public()
  @Post("netops/access")
  @ApiOperation({ summary: "DEV ONLY: a remote access audited by NetOps (access.recorded)" })
  async access(@Body(new ZodValidationPipe(devAccessBody)) b: DevAccessBody, @Res({ passthrough: true }) res: StatusSink): Promise<SimAnswer> {
    this.devOnly();
    const r = await this.send(
      "access.recorded",
      {
        ...(b.id ? { id: b.id } : {}),
        customerExternalId: b.accountId,
        at: b.at ?? new Date().toISOString(),
        technician: b.technician,
        ...(b.technicianName ? { technicianName: b.technicianName } : {}),
        device: b.device,
        action: b.action,
      },
      { deliveryId: b.deliveryId },
    );
    return this.reply(res, r);
  }

  @Public()
  @Post("netops/claims")
  @ApiOperation({ summary: "DEV ONLY: carrier claim of an outage (carrier.claim.updated) — never anything for billing" })
  async claim(@Body(new ZodValidationPipe(devClaimBody)) b: DevClaimBody, @Res({ passthrough: true }) res: StatusSink): Promise<SimAnswer> {
    this.devOnly();
    const r = await this.send(
      "carrier.claim.updated",
      {
        customerExternalId: b.accountId,
        siteExternalId: b.siteId,
        claimNumber: b.claimNumber,
        creditRequested: b.creditRequested,
        ...(b.ticketExternalId ? { ticketId: b.ticketExternalId } : {}),
      },
      { deliveryId: b.deliveryId },
    );
    return this.reply(res, r);
  }

  @Public()
  @Post("netops/controls")
  @ApiOperation({ summary: "DEV ONLY: the controls NetOps reports (monitoring.status), stored with source simulador (real always false)" })
  async controls(@Body(new ZodValidationPipe(devControlsBody)) b: DevControlsBody, @Res({ passthrough: true }) res: StatusSink): Promise<SimAnswer> {
    this.devOnly();
    const r = await this.send(
      "monitoring.status",
      {
        sources: [{ kind: "simulador", mode: "simulated" }],
        unmonitoredSites: b.unmonitoredSiteIds ?? [],
        controls: b.controls.map((c) => ({ key: c.key, active: c.active, real: c.real ?? false })),
        reportedAt: new Date().toISOString(),
      },
      { deliveryId: b.deliveryId },
    );
    return this.reply(res, r);
  }

  @Public()
  @Post("netops/reports")
  @ApiOperation({ summary: "DEV ONLY: NetOps publishes the technical monthly report (report.published)" })
  async report(@Body(new ZodValidationPipe(devReportBody)) b: DevReportBody, @Res({ passthrough: true }) res: StatusSink): Promise<SimAnswer> {
    this.devOnly();
    const url = b.url ?? `${SIM_LINK_BASE}/r/${b.accountId}/${b.period}`;
    const r = await this.send(
      "report.published",
      { customerExternalId: b.accountId, period: b.period, url, publishedAt: new Date().toISOString() },
      { deliveryId: b.deliveryId },
    );
    return this.reply(res, r, { url });
  }

  @Public()
  @Get("netops/customers")
  @ApiOperation({ summary: "DEV ONLY: what the simulated NetOps client received (newest first)" })
  async customers() {
    this.devOnly();
    const rows = await this.db.select().from(schema.simNetopsCustomers).orderBy(desc(schema.simNetopsCustomers.lastPutAt)).limit(200);
    return rows.map((r) => ({ accountId: r.accountId, company: companyOf(r.body), hash: r.hash, puts: r.puts, lastPutAt: r.lastPutAt.toISOString(), body: r.body }));
  }

  @Public()
  @Get("netops/customers/:accountId")
  @ApiOperation({ summary: "DEV ONLY: the newest body the simulated NetOps client received for an account, with the PUT count" })
  async customer(@Param("accountId", new ZodValidationPipe(idParam)) accountId: string) {
    this.devOnly();
    const [r] = await this.db.select().from(schema.simNetopsCustomers).where(eq(schema.simNetopsCustomers.accountId, accountId));
    if (!r) throw new NotFoundException(problem("no_enviado", "Ese cliente todavía no se envió a Vijor NetOps (simulado)"));
    return { accountId: r.accountId, company: companyOf(r.body), hash: r.hash, puts: r.puts, lastPutAt: r.lastPutAt.toISOString(), body: r.body };
  }

  @Roles("admin")
  @Get("outbox")
  @ApiOperation({ summary: "DEV ONLY: this service's outbox rows (integraciones.* subjects), newest first" })
  async outbox(@Query(new ZodValidationPipe(devOutboxQuery)) q: DevOutboxQuery) {
    this.devOnly();
    if (q.subject !== undefined && !q.subject.startsWith("integraciones.")) {
      throw new ForbiddenException(problem("forbidden_field", "Solo se pueden leer eventos integraciones.*", "subject"));
    }
    const rows = await this.db
      .select()
      .from(schema.outbox)
      .where(q.subject ? eq(schema.outbox.subject, q.subject) : like(schema.outbox.subject, "integraciones.%"))
      .orderBy(desc(schema.outbox.occurredAt))
      .limit(q.limit);
    return rows.map((r) => {
      const payload = (r.envelope as { payload?: unknown } | null)?.payload;
      return {
        id: r.id,
        subject: r.subject,
        occurredAt: r.occurredAt.toISOString(),
        publishedAt: r.publishedAt ? r.publishedAt.toISOString() : null,
        payload: typeof payload === "object" && payload !== null ? (payload as Record<string, unknown>) : {},
      };
    });
  }
}
