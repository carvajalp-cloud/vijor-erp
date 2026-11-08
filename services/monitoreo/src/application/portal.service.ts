import { Inject, Injectable } from "@nestjs/common";
import { DB, ENV } from "@vijor/service-kit";
import { and, asc, eq, isNull } from "drizzle-orm";

import { type PortalMonitoringView, portalAgentView, portalLinkView } from "../http/views.js";
import * as schema from "../infrastructure/db/index.js";
import type { MonitoreoEnv } from "../infrastructure/env.js";
import { RMM_CLIENT, type RmmClient } from "../infrastructure/rmm.client.js";

import type { MonitoreoDb } from "./support.js";

/**
 * Phase 5 customer portal (CONTRACT §5.4, D3, D8): the live monitoring of the signed-in account only. The account
 * comes from `@PortalAccount()` (never from the request); every query filters `tenant_id = env.TENANT_ID` and the
 * account. Retired agents and inactive monitors are left out; no alert, ticket or staff field is returned.
 */
@Injectable()
export class PortalService {
  constructor(
    @Inject(DB) private readonly db: MonitoreoDb,
    @Inject(ENV) private readonly env: MonitoreoEnv,
    @Inject(RMM_CLIENT) private readonly rmm: RmmClient,
  ) {}

  async monitoring(accountId: string, now = new Date()): Promise<PortalMonitoringView> {
    const tenant = this.env.TENANT_ID;
    const agentRows = await this.db
      .select({ agent: schema.agents, backup: schema.backupStatus })
      .from(schema.agents)
      .leftJoin(
        schema.backupStatus,
        and(eq(schema.backupStatus.agentId, schema.agents.id), eq(schema.backupStatus.tenantId, tenant)),
      )
      .where(
        and(
          eq(schema.agents.accountId, accountId),
          eq(schema.agents.tenantId, tenant),
          isNull(schema.agents.retiredAt),
        ),
      )
      .orderBy(asc(schema.agents.hostname), asc(schema.agents.rmmAgentId))
      .limit(500);
    const monitors = await this.db
      .select()
      .from(schema.linkMonitors)
      .where(
        and(
          eq(schema.linkMonitors.accountId, accountId),
          eq(schema.linkMonitors.tenantId, tenant),
          eq(schema.linkMonitors.active, true),
        ),
      )
      .orderBy(asc(schema.linkMonitors.siteName), asc(schema.linkMonitors.createdAt));
    return {
      simulated: this.rmm.mode === "simulated",
      agents: agentRows.map((r) => portalAgentView(r.agent, r.backup, now, this.env.RMM_BACKUP_MAX_AGE_HOURS)),
      links: monitors.map(portalLinkView),
    };
  }
}
