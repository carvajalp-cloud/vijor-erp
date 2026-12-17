import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { DB, type Database, ENV, LOGGER, type Logger, MetricsRegistry } from "@vijor/service-kit";
import { sql } from "drizzle-orm";

import {
  OPS_ALERTS_MAX_PER_REQUEST,
  OPS_ALERT_TEMPLATES,
  type AlertmanagerWebhook,
  opsAlertDedupeKey,
  opsAlertTemplateCode,
  opsAlertVariables,
  toOpsAlerts,
} from "../domain/ops-alerts.js";
import type { NotificacionesEnv } from "../infrastructure/adapters.js";
import * as schema from "../infrastructure/db/index.js";

import { NotifyService } from "./notify.service.js";

export const OPS_ALERTS_RECEIVED_METRIC = "vijor_ops_alerts_received_total";

/** 202 body of `POST /ops/alerts` (CONTRACT §5.2), counted per alert. */
export interface OpsAlertsResult {
  /** Alerts that wrote at least one new message row. */
  queued: number;
  /** Alerts whose rows already existed (same dedupe keys): nothing new was written. */
  deduplicated: number;
  /** Alerts beyond the first 20 of the request, or every alert when no internal recipient is configured. */
  ignored: number;
}

type Channel = "whatsapp" | "email";
const SUFFIX: Record<Channel, string> = { whatsapp: "wa", email: "email" };

/**
 * Phase 7 (F5): Alertmanager webhook → `alerta_operacion` / `alerta_operacion_resuelta` for the internal recipients
 * (`NOTIF_INTERNAL_WHATSAPP`, `NOTIF_INTERNAL_EMAIL`). Rows in `messages` without `accountId`; the dispatcher sends them
 * (adapters honour `WHATSAPP_MODE` / `EMAIL_MODE`); no event is emitted.
 */
@Injectable()
export class OpsAlertsService implements OnModuleInit {
  private readonly received: (labels?: Record<string, string>, by?: number) => void;

  constructor(
    @Inject(DB) private readonly db: Database<typeof schema>,
    @Inject(NotifyService) private readonly notify: NotifyService,
    @Inject(ENV) private readonly env: NotificacionesEnv,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(MetricsRegistry) registry: MetricsRegistry,
  ) {
    this.received = registry.counter(OPS_ALERTS_RECEIVED_METRIC, "Alerts received from Alertmanager, by alert status.");
    // both series exist from the first scrape
    this.received({ status: "firing" }, 0);
    this.received({ status: "resolved" }, 0);
  }

  async onModuleInit(): Promise<void> {
    await this.ensureTemplates();
  }

  /** Seeds the two codes (version 1) with the same rule as `NotifyService.ensureTemplates` (an edited row always wins). */
  async ensureTemplates(): Promise<void> {
    await this.db
      .insert(schema.templates)
      .values(
        OPS_ALERT_TEMPLATES.map((t) => ({
          code: t.code,
          channel: t.channel,
          subject: t.subject ?? null,
          body: t.body,
          waTemplateName: null,
          version: t.version ?? 1,
          createdBy: "system",
          updatedBy: "system",
        })),
      )
      .onConflictDoUpdate({
        target: [schema.templates.tenantId, schema.templates.code, schema.templates.channel],
        set: { subject: sql`excluded.subject`, body: sql`excluded.body`, version: sql`excluded.version`, updatedAt: sql`now()` },
        setWhere: sql`${schema.templates.version} < excluded.version and ${schema.templates.updatedBy} = 'system'`,
      });
  }

  private recipients(): { channel: Channel; to: string }[] {
    const out: { channel: Channel; to: string }[] = [];
    if (this.env.NOTIF_INTERNAL_WHATSAPP) out.push({ channel: "whatsapp", to: this.env.NOTIF_INTERNAL_WHATSAPP });
    if (this.env.NOTIF_INTERNAL_EMAIL) out.push({ channel: "email", to: this.env.NOTIF_INTERNAL_EMAIL });
    return out;
  }

  async receive(payload: AlertmanagerWebhook, now: Date = new Date()): Promise<OpsAlertsResult> {
    const alerts = toOpsAlerts(payload);
    for (const a of alerts) this.received({ status: a.status });
    const accepted = alerts.slice(0, OPS_ALERTS_MAX_PER_REQUEST);
    const over = alerts.length - accepted.length;
    const recipients = this.recipients();
    if (recipients.length === 0) {
      this.log.warn({ alerts: alerts.length }, "ops alerts received but no internal recipient is configured");
      return { queued: 0, deduplicated: 0, ignored: alerts.length };
    }
    let queued = 0;
    let deduplicated = 0;
    await this.notify.inTransaction(async (tx) => {
      for (const [i, a] of accepted.entries()) {
        const key = opsAlertDedupeKey(a, now);
        const templateCode = opsAlertTemplateCode(a);
        // the e-mail of the last accepted alert mentions the alerts left out of this request
        const variables = opsAlertVariables(a, this.env.ENV_NAME, i === accepted.length - 1 ? over : 0);
        let fresh = false;
        for (const r of recipients) {
          // plan A (Pablo 16-12): only critical alerts reach his WhatsApp; the rest go by e-mail
          if (r.channel === "whatsapp" && a.severity !== "critical") continue;
          const dedupeKey = `${key}:${SUFFIX[r.channel]}`;
          if (await this.notify.findByDedupe(tx, dedupeKey)) continue;
          await this.notify.queue(tx, { channel: r.channel, to: r.to, templateCode, variables, correlation: {}, dedupeKey });
          fresh = true;
        }
        if (fresh) queued++;
        else deduplicated++;
      }
    });
    this.log.info({ queued, deduplicated, ignored: over, status: payload.status }, "ops alerts received");
    return { queued, deduplicated, ignored: over };
  }
}
