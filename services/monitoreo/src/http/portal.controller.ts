import { Controller, Get, Inject } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { CustomerData, PortalAccount } from "@vijor/service-kit";

import { PortalService } from "../application/portal.service.js";

import type { PortalMonitoringView } from "./views.js";

/**
 * Phase 5 customer portal (CONTRACT §5.4, D3/D4/D8): the account comes only from `@PortalAccount()` (role `cliente` +
 * `accountId`, no staff role, `azp portal`; anything else → 403 `solo_clientes`). `@CustomerData` puts the customer's
 * own reads in the access log (`monitoreo.consulta.registrada`).
 */
@ApiTags("monitoreo · portal")
@ApiBearerAuth()
@Controller("portal")
export class PortalController {
  constructor(@Inject(PortalService) private readonly portal: PortalService) {}

  @Get("monitoring")
  @CustomerData({ resource: "monitoreo", account: "portal" })
  @ApiOperation({ summary: "The account's agents (online, last backup) and internet links; retired agents excluded" })
  monitoring(@PortalAccount() accountId: string): Promise<PortalMonitoringView> {
    return this.portal.monitoring(accountId);
  }
}
