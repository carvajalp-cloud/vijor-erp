import { Inject, Injectable } from "@nestjs/common";
import { DB, ENV } from "@vijor/service-kit";
import { and, asc, desc, eq } from "drizzle-orm";

import type { ControlsView } from "../domain/controls.js";
import * as schema from "../infrastructure/db/index.js";
import { type IntegracionesEnv, devToolsEnabled, webhookSecretStrong } from "../infrastructure/env.js";

import { ControlsService } from "./controls.service.js";
import { CustomerSyncService } from "./customer-sync.service.js";
import type { IntegracionesDb } from "./support.js";
import { WebhookService } from "./webhook.service.js";

/** `GET /api/v1/status` (CONTRACT §4.1): never a secret, never a URL with credentials. */
export interface IntegracionesStatus {
  envName: string;
  mode: "simulated" | "real";
  apiConfigured: boolean;
  webhookSecretStrong: boolean;
  lastWebhookAt: string | null;
  deliveries: { pendiente: number; rechazado24h: number; procesado24h: number };
  customers: { total: number; pendiente: number; error: number };
  controls: { reportedAt: string | null; stale: boolean };
  devTools: boolean;
}

/** `GET /accounts/:accountId/netops` (§4.1). */
export interface AccountNetopsView {
  sync: { status: "pendiente" | "enviado" | "error" | null; pushedAt: string | null; lastError: string | null };
  lastUsage: { period: string; usersCounted: number; devicesCounted: number; servers: number; detailUrl: string | null } | null;
  technicalReports: { period: string; url: string }[];
  openTickets: { externalId: string; ticketId: string; kind: string; severity: string; title: string; startedAt: string }[];
}

@Injectable()
export class StatusService {
  constructor(
    @Inject(DB) private readonly db: IntegracionesDb,
    @Inject(ENV) private readonly env: IntegracionesEnv,
    @Inject(WebhookService) private readonly webhooks: WebhookService,
    @Inject(CustomerSyncService) private readonly customers: CustomerSyncService,
    @Inject(ControlsService) private readonly controls: ControlsService,
  ) {}

  async status(now = new Date()): Promise<IntegracionesStatus> {
    const [stats, customers, controls] = await Promise.all([this.webhooks.stats(now), this.customers.counts(), this.controls.view(now)]);
    return {
      envName: this.env.ENV_NAME,
      mode: this.env.NETOPS_MODE,
      apiConfigured: !!this.env.NETOPS_API_URL && !!this.env.NETOPS_API_TOKEN,
      webhookSecretStrong: webhookSecretStrong(this.env),
      lastWebhookAt: stats.lastWebhookAt,
      deliveries: { pendiente: stats.pendiente, rechazado24h: stats.rechazado24h, procesado24h: stats.procesado24h },
      customers,
      controls: { reportedAt: controls.reportedAt, stale: controls.stale },
      devTools: devToolsEnabled(this.env),
    };
  }

  controlsView(now = new Date()): Promise<ControlsView> {
    return this.controls.view(now);
  }

  async account(accountId: string): Promise<AccountNetopsView> {
    const sync = await this.customers.row(accountId);
    const [usage] = await this.db.select().from(schema.usageReports).where(eq(schema.usageReports.accountId, accountId)).orderBy(desc(schema.usageReports.period)).limit(1);
    const reports = await this.db
      .select({ period: schema.technicalReports.period, url: schema.technicalReports.url })
      .from(schema.technicalReports)
      .where(eq(schema.technicalReports.accountId, accountId))
      .orderBy(desc(schema.technicalReports.period))
      .limit(12);
    const tickets = await this.db
      .select()
      .from(schema.netopsTickets)
      .where(and(eq(schema.netopsTickets.accountId, accountId), eq(schema.netopsTickets.status, "abierto")))
      .orderBy(asc(schema.netopsTickets.startedAt))
      .limit(100);
    return {
      sync: { status: sync?.status ?? null, pushedAt: sync?.pushedAt?.toISOString() ?? null, lastError: sync?.lastError ?? null },
      lastUsage: usage
        ? { period: usage.period, usersCounted: usage.usersCounted, devicesCounted: usage.devicesCounted, servers: usage.servers, detailUrl: usage.detailUrl }
        : null,
      technicalReports: reports,
      openTickets: tickets.map((t) => ({
        externalId: t.externalId,
        ticketId: t.ticketId,
        kind: t.kind,
        severity: t.severity,
        title: t.title,
        startedAt: t.startedAt.toISOString(),
      })),
    };
  }
}
