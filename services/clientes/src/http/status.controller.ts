import { Controller, Get, Inject } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { ENV, Roles } from "@vijor/service-kit";

import { M365Service } from "../application/m365.service.js";

export interface StatusEnv {
  ENV_NAME: string;
  PORTAL_MFA_ENFORCED: boolean;
  KEYCLOAK_ADMIN_MODE: "real" | "simulated";
}

/**
 * `GET /status` (CONTRACT §5.1, §19 minor 13, M7): what the ERP locks read — `graphMode` (`no_disponible` when a
 * simulated Graph is configured outside dev/test) and `portalMfa` (false until the portal enforces MFA, Phase 7).
 */
@ApiTags("clientes")
@ApiBearerAuth()
@Controller()
export class StatusController {
  constructor(
    @Inject(M365Service) private readonly m365: M365Service,
    @Inject(ENV) private readonly env: StatusEnv,
  ) {}

  @Roles("admin", "coordinador", "ventas", "contador", "tecnico")
  @Get("status")
  @ApiOperation({ summary: "Environment, Microsoft Graph mode, portal MFA, Keycloak admin mode and Microsoft 365 counters" })
  async status() {
    const counters = await this.m365.counters();
    return {
      envName: this.env.ENV_NAME,
      graphMode: this.m365.graphMode,
      portalMfa: this.env.PORTAL_MFA_ENFORCED,
      keycloakAdminMode: this.env.KEYCLOAK_ADMIN_MODE,
      m365Tenants: counters.m365Tenants,
      m365Pending: counters.m365Pending,
    };
  }
}
