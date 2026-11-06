import { Controller, Get, Inject, ServiceUnavailableException, VERSION_NEUTRAL } from "@nestjs/common";
import type { NatsConnection } from "nats";

import { Public } from "../auth/jwt.js";
import { type Database, pingDatabase } from "../db/database.js";
import { DB, NATS } from "../tokens.js";

/** /health/live (process up) and /health/ready (database + NATS) — outside /api, no auth (ADR-0006). */
@Controller({ path: "health", version: VERSION_NEUTRAL })
export class HealthController {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(NATS) private readonly nats: NatsConnection,
  ) {}

  @Public()
  @Get("live")
  live() {
    return { status: "ok" };
  }

  @Public()
  @Get("ready")
  async ready() {
    const checks = { database: await pingDatabase(this.db), nats: !this.nats.isClosed() };
    const ok = Object.values(checks).every(Boolean);
    if (!ok) throw new ServiceUnavailableException({ status: "degraded", checks });
    return { status: "ok", checks };
  }
}
