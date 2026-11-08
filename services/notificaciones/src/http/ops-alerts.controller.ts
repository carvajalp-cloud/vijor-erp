import { timingSafeEqual } from "node:crypto";

import { Body, Controller, Headers, HttpCode, Inject, Post, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { ENV, Public, ZodValidationPipe } from "@vijor/service-kit";

import { OpsAlertsService, type OpsAlertsResult } from "../application/ops-alerts.service.js";
import { OPS_ALERT_SECRET_MIN_LENGTH } from "../domain/ops-alerts.js";
import type { NotificacionesEnv } from "../infrastructure/adapters.js";

import { ALERTAS_NO_CONFIGURADAS, type AlertmanagerWebhook, NO_AUTORIZADO, alertmanagerWebhook } from "./ops-alerts.dto.js";

const refusal = (code: string, message: string) => ({ message, errors: [{ path: "", code, message }] });

/** True when the `Authorization: Bearer <secret>` header carries exactly the configured secret (constant time). */
export function bearerMatches(header: string | undefined, secret: string): boolean {
  const m = /^Bearer\s+(\S+)\s*$/i.exec(header ?? "");
  if (!m?.[1]) return false;
  const given = Buffer.from(m[1], "utf8");
  const expected = Buffer.from(secret, "utf8");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * Phase 7 (CONTRACT §5.2, F5): receiver of Alertmanager. Public route (no Keycloak token) guarded by the Bearer secret
 * `OPS_ALERT_WEBHOOK_SECRET`; authentication is checked before the body is validated (a caller without the secret never
 * learns the schema). Never routed by the edge: Alertmanager reaches it on the internal network.
 */
@ApiTags("notificaciones")
@Controller("ops")
export class OpsAlertsController {
  constructor(
    @Inject(OpsAlertsService) private readonly alerts: OpsAlertsService,
    @Inject(ENV) private readonly env: NotificacionesEnv,
  ) {}

  @Public()
  @Post("alerts")
  @HttpCode(202)
  @ApiOperation({ summary: "Alertmanager webhook (Bearer OPS_ALERT_WEBHOOK_SECRET) → internal WhatsApp + e-mail alerts; ≤ 20 alerts per request become messages" })
  async receive(@Headers("authorization") authorization: string | undefined, @Body() body: unknown): Promise<OpsAlertsResult> {
    const secret = this.env.OPS_ALERT_WEBHOOK_SECRET;
    if (!secret || secret.length < OPS_ALERT_SECRET_MIN_LENGTH) {
      throw new ServiceUnavailableException(refusal("alertas_no_configuradas", ALERTAS_NO_CONFIGURADAS));
    }
    if (!bearerMatches(authorization, secret)) throw new UnauthorizedException(refusal("no_autorizado", NO_AUTORIZADO));
    const payload: AlertmanagerWebhook = new ZodValidationPipe(alertmanagerWebhook).transform(body);
    return this.alerts.receive(payload);
  }
}
