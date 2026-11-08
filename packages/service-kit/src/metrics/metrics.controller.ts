import { Controller, Get, Header, Inject, VERSION_NEUTRAL } from "@nestjs/common";

import { Public } from "../auth/jwt.js";

import { MetricsRegistry } from "./metrics.js";

/**
 * Phase 7 (CONTRACT §5.1): `GET /metrics`, Prometheus text 0.0.4, outside `/api` (bootstrap excludes it from the
 * prefix), no auth, never routed by the edge (D11). Registered by the kit only when `METRICS_ENABLED`.
 */
@Controller({ path: "metrics", version: VERSION_NEUTRAL })
export class MetricsController {
  constructor(@Inject(MetricsRegistry) private readonly registry: MetricsRegistry) {}

  @Public()
  @Get()
  @Header("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
  @Header("Cache-Control", "no-store")
  metrics(): Promise<string> {
    return this.registry.render();
  }
}
