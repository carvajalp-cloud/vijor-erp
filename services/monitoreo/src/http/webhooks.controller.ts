import { timingSafeEqual } from "node:crypto";

import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  HttpCode,
  Inject,
  Post,
  UnauthorizedException,
} from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { DB, ENV, LOGGER, type Logger, Public } from "@vijor/service-kit";

import { type IngestResult, RmmIngestService } from "../application/rmm-ingest.service.js";
import { type MonitoreoDb, problem } from "../application/support.js";
import { parseRmmWebhook } from "../domain/rmm-webhook.js";
import type { MonitoreoEnv } from "../infrastructure/env.js";

/** `authorization: Bearer <secret>` compared in constant time, after a length check (timingSafeEqual needs equal lengths). */
export function bearerMatches(header: string | undefined, secret: string): boolean {
  const m = /^Bearer\s+(\S+)\s*$/i.exec(header ?? "");
  if (!m?.[1]) return false;
  const given = Buffer.from(m[1], "utf8");
  const expected = Buffer.from(secret, "utf8");
  if (given.length !== expected.length) return false;
  return timingSafeEqual(given, expected);
}

const PREVIEW_BYTES = 2048;

function preview(body: unknown): string {
  try {
    return (JSON.stringify(body) ?? String(typeof body)).slice(0, PREVIEW_BYTES);
  } catch {
    return "[unserializable body]";
  }
}

/**
 * Tactical RMM URL Action (tactical-rmm-spec §3.5, CONTRACT F9.2): `POST /api/v1/webhooks/rmm` with the Global Key
 * Store secret `MONITOREO_TOKEN` as Bearer. TRMM never retries, so `rmm-sync` reconciles what a rejected or lost
 * call missed.
 */
@ApiTags("monitoreo · webhooks")
@Controller("webhooks")
export class WebhooksController {
  constructor(
    @Inject(DB) private readonly db: MonitoreoDb,
    @Inject(RmmIngestService) private readonly ingest: RmmIngestService,
    @Inject(ENV) private readonly env: MonitoreoEnv,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  @Public()
  @Post("rmm")
  @HttpCode(200)
  @ApiOperation({
    summary: "Tactical RMM alert webhook (failure / resolved), idempotent by alert id + event",
  })
  rmm(
    @Body() body: unknown,
    @Headers("authorization") authorization: string | undefined,
  ): Promise<IngestResult> {
    if (!bearerMatches(authorization, this.env.RMM_WEBHOOK_SECRET)) {
      this.log.warn("rmm webhook: missing or wrong secret");
      throw new UnauthorizedException("secreto del webhook inválido");
    }
    const parsed = parseRmmWebhook(body);
    if (!parsed.ok || parsed.value.agent.agentId === null) {
      const error = parsed.ok ? "missing_agent_id" : parsed.error;
      this.log.warn({ error, preview: preview(body) }, "rmm webhook rejected: unparseable body");
      throw new BadRequestException(
        problem(error, "El cuerpo del webhook no tiene el formato esperado", "body"),
      );
    }
    const w = parsed.value;
    return this.db.transaction((tx) => this.ingest.handle(tx, w, { simulated: false, raw: body }));
  }
}
