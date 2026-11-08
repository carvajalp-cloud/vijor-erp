import { randomInt } from "node:crypto";

import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
} from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { DB, ENV, Public, Roles, ZodValidationPipe } from "@vijor/service-kit";
import { desc, eq, like } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { AgentsService } from "../application/agents.service.js";
import { BackupsService } from "../application/backups.service.js";
import { LinksService } from "../application/links.service.js";
import { type AccountRmRow, ReadModelService } from "../application/read-model.service.js";
import { RemoteAccessService } from "../application/remote-access.service.js";
import { RmmIngestService } from "../application/rmm-ingest.service.js";
import { type MonitoreoDb, problem } from "../application/support.js";
import { simAgentId } from "../domain/inventory.js";
import { type RmmSeverity, parseRmmWebhook } from "../domain/rmm-webhook.js";
import * as schema from "../infrastructure/db/index.js";
import type { MonitoreoEnv } from "../infrastructure/env.js";

import {
  type DevAgentsBody,
  type DevAlertBody,
  type DevBackupBody,
  type DevForceLinkBody,
  type DevOutboxQuery,
  type DevSessionBody,
  devAgentsBody,
  devAlertBody,
  devBackupBody,
  devForceLinkBody,
  devOutboxQuery,
  devSessionBody,
  idParam,
  rmmAlertIdParam,
} from "./dto.js";
import { type AgentRow, type BackupView, type DevOutboxRow, backupView } from "./views.js";

const DEV_ONLY = {
  message: "solo en desarrollo",
  errors: [{ path: "", code: "dev_only", message: "solo en desarrollo" }],
};

/** Python `str()` of a value the way Tactical RMM fills a URL Action placeholder ("None" when absent). */
const py = (v: string | null | undefined): string => (v === null || v === undefined || v === "" ? "None" : v);
/** Python `str(datetime)`: "2026-11-06 18:21:07.123+00:00". */
const pyDate = (d: Date | null): string =>
  d === null ? "None" : d.toISOString().replace("T", " ").replace("Z", "+00:00");

/**
 * The §3.5 body Tactical RMM would post for this alert (tactical-rmm-spec §3.5), so the simulator exercises the same
 * parser and the same `RmmIngestService.handle` as the real webhook.
 */
export function simulatedWebhookBody(
  event: "alert.failure" | "alert.resolved",
  alert: {
    id: string;
    type: string;
    severity: RmmSeverity;
    message: string;
    time: Date;
    resolvedOn: Date | null;
  },
  agent: AgentRow | undefined,
  account: AccountRmRow | undefined,
): Record<string, unknown> {
  return {
    source: "tacticalrmm",
    event,
    alert: {
      id: alert.id,
      type: alert.type,
      severity: alert.severity === "critical" ? "error" : alert.severity,
      message: alert.message,
      time: pyDate(alert.time),
      resolved: event === "alert.resolved" ? "True" : "False",
      resolved_on: pyDate(alert.resolvedOn),
    },
    agent: {
      agent_id: py(agent?.rmmAgentId),
      hostname: py(agent?.hostname),
      plat: py(agent?.os),
      monitoring_type: py(agent?.monitoringType),
      status: event === "alert.resolved" ? "online" : "overdue",
      last_seen: pyDate(agent?.lastSeenAt ?? null),
      public_ip: "None",
      local_ips: "None",
    },
    client: { id: py(account?.rmmClientId), name: py(account?.company), account_id: py(agent?.accountId) },
    site: { id: "None", name: py(agent?.siteName) },
    check: { id: "None", type: "None", desc: "None", more_info: "None", retcode: "None" },
  };
}

/**
 * Dev simulators (C8): `@Public()`, refused outside dev/test and, for `/dev/rmm/*` and `/dev/links/*`, in RMM real
 * mode. They call the same application methods as the real paths. `GET /dev/outbox` is admin-only, `monitoreo.*`.
 */
@ApiTags("monitoreo · dev")
@Controller("dev")
export class DevController {
  constructor(
    @Inject(DB) private readonly db: MonitoreoDb,
    @Inject(ENV) private readonly env: MonitoreoEnv,
    @Inject(AgentsService) private readonly agents: AgentsService,
    @Inject(RmmIngestService) private readonly ingest: RmmIngestService,
    @Inject(BackupsService) private readonly backups: BackupsService,
    @Inject(LinksService) private readonly links: LinksService,
    @Inject(ReadModelService) private readonly readModel: ReadModelService,
    @Inject(RemoteAccessService) private readonly remoteAccess: RemoteAccessService,
  ) {}

  /** C8 gate; `rmm` adds the refusal in RMM real mode (same 403 `dev_only`). */
  private devOnly(rmm: boolean): void {
    if (this.env.ENV_NAME !== "dev" && this.env.ENV_NAME !== "test") throw new ForbiddenException(DEV_ONLY);
    if (rmm && this.env.RMM_MODE === "real") throw new ForbiddenException(DEV_ONLY);
  }

  @Public()
  @Post("rmm/agents")
  @ApiOperation({ summary: "DEV ONLY: simulate the RMM agents of an account (F8.3)" })
  simulateAgents(@Body(new ZodValidationPipe(devAgentsBody)) body: DevAgentsBody) {
    this.devOnly(true);
    const items = body.agents.map((a) => ({
      rmmAgentId: a.rmmAgentId ?? simAgentId(body.accountId, a.hostname),
      hostname: a.hostname,
      monitoringType: a.monitoringType,
      ...(a.os ? { os: a.os } : {}),
      ...(a.serial ? { serial: a.serial } : {}),
      ...(a.countedForBilling !== undefined ? { countedForBilling: a.countedForBilling } : {}),
      ...(a.lastSeenAt ? { lastSeenAt: a.lastSeenAt } : {}),
    }));
    return this.db.transaction((tx) => this.agents.applySnapshot(tx, body.accountId, items, "simulado"));
  }

  @Public()
  @Post("rmm/alerts")
  @ApiOperation({ summary: "DEV ONLY: simulate a Tactical RMM alert (built as the §3.5 webhook body)" })
  async simulateAlert(
    @Body(new ZodValidationPipe(devAlertBody)) body: DevAlertBody,
  ): Promise<{ alertId: string; duplicate: false; ticketId?: string | undefined }> {
    this.devOnly(true);
    const agent = await this.agents.find(this.db, body);
    if (!agent) throw new NotFoundException("Equipo no encontrado");
    const account = agent.accountId ? await this.readModel.account(this.db, agent.accountId) : undefined;
    const now = new Date();
    const alertId = `sim-${now.getTime()}-${String(randomInt(0, 1000)).padStart(3, "0")}`;
    const raw = simulatedWebhookBody(
      "alert.failure",
      {
        id: alertId,
        type: body.kind,
        severity: body.severity,
        message: body.message,
        time: now,
        resolvedOn: null,
      },
      agent,
      account,
    );
    const parsed = parseRmmWebhook(raw);
    if (!parsed.ok) throw new Error(`simulated webhook body rejected: ${parsed.error}`);
    const r = await this.db.transaction((tx) =>
      this.ingest.handle(tx, parsed.value, { simulated: true, raw }, now),
    );
    return { alertId: r.alertId, duplicate: false, ...(r.ticketId ? { ticketId: r.ticketId } : {}) };
  }

  @Public()
  @Post("rmm/alerts/:alertId/resolve")
  @HttpCode(200)
  @ApiOperation({ summary: "DEV ONLY: simulate the resolution of an RMM alert" })
  async resolveAlert(
    @Param("alertId", new ZodValidationPipe(rmmAlertIdParam)) alertId: string,
  ): Promise<{ alertId: string; duplicate: boolean; ticketId?: string | undefined }> {
    this.devOnly(true);
    const alert = await this.ingest.alertByRmmId(this.db, alertId);
    if (!alert) throw new NotFoundException("Alerta no encontrada");
    const agent = alert.agentId ? await this.agents.byId(this.db, alert.agentId) : undefined;
    const account = alert.accountId ? await this.readModel.account(this.db, alert.accountId) : undefined;
    const now = new Date();
    const raw = simulatedWebhookBody(
      "alert.resolved",
      {
        id: alert.rmmAlertId,
        type: alert.kind,
        severity: alert.severity,
        message: alert.message,
        time: alert.at,
        resolvedOn: now,
      },
      agent,
      account,
    );
    const parsed = parseRmmWebhook(raw);
    if (!parsed.ok) throw new Error(`simulated webhook body rejected: ${parsed.error}`);
    const r = await this.db.transaction((tx) =>
      this.ingest.handle(tx, parsed.value, { simulated: true, raw }, now),
    );
    return { alertId: r.alertId, duplicate: r.duplicate, ...(r.ticketId ? { ticketId: r.ticketId } : {}) };
  }

  @Public()
  @Post("rmm/backups")
  @HttpCode(200)
  @ApiOperation({ summary: "DEV ONLY: simulate the backup status of an agent (last_check_at = now)" })
  simulateBackup(@Body(new ZodValidationPipe(devBackupBody)) body: DevBackupBody): Promise<BackupView> {
    this.devOnly(true);
    const now = new Date();
    return this.db.transaction(async (tx) => {
      const agent = await this.agents.byId(tx, body.agentId);
      if (!agent) throw new NotFoundException("Equipo no encontrado");
      const row = await this.backups.upsertStatus(tx, agent, body, true, now);
      return backupView(row, agent.hostname, now, this.env.RMM_BACKUP_MAX_AGE_HOURS);
    });
  }

  /**
   * Phase 5 (CONTRACT §5.4, F5.4): a technician's remote session on a device, through the same
   * `RemoteAccessService.ingest` as the real audit pull. 403 `modo_real` with a real Tactical RMM (sessions then come
   * only from its audit log); 404 for an unknown agent; a repeated `rmmSessionId` → `{ ingested: false }`.
   */
  @Public()
  @Post("rmm/sessions")
  @HttpCode(200)
  @ApiOperation({ summary: "DEV ONLY: simulate a remote session / command / script on an agent (access log)" })
  async simulateSession(
    @Body(new ZodValidationPipe(devSessionBody)) body: DevSessionBody,
  ): Promise<{ ingested: boolean; accessId?: string | undefined; published?: boolean | undefined }> {
    this.devOnly(false);
    if (this.env.RMM_MODE === "real") {
      throw new ForbiddenException(
        problem(
          "modo_real",
          "Con Tactical RMM conectado las sesiones remotas vienen de su bitácora; el simulador está apagado.",
        ),
      );
    }
    const r = await this.remoteAccess.ingest(
      {
        rmmSessionId: body.rmmSessionId ?? `sim-${uuidv7()}`,
        rmmAgentId: body.rmmAgentId,
        technicianId: body.technicianId,
        technicianName: body.technicianName,
        action: body.action,
        at: body.at ? new Date(body.at) : new Date(),
        source: "simulado",
      },
      { unknownAgent: "reject" },
    );
    if (r.reason === "agent_unknown") throw new NotFoundException("Equipo no encontrado");
    return {
      ingested: r.ingested,
      ...(r.accessId ? { accessId: r.accessId } : {}),
      ...(r.published !== undefined ? { published: r.published } : {}),
    };
  }

  @Public()
  @Post("links/:id/force")
  @HttpCode(200)
  @ApiOperation({ summary: "DEV ONLY: force a link monitor down or up through the state machine" })
  forceLink(
    @Param("id", new ZodValidationPipe(idParam)) id: string,
    @Body(new ZodValidationPipe(devForceLinkBody)) body: DevForceLinkBody,
  ) {
    this.devOnly(true);
    return this.links.force(id, body.status, body.at ?? new Date());
  }

  @Roles("admin")
  @Get("outbox")
  @ApiOperation({
    summary: "DEV ONLY: this service's outbox rows (monitoreo.* subjects), newest first (N23)",
  })
  async outbox(@Query(new ZodValidationPipe(devOutboxQuery)) q: DevOutboxQuery): Promise<DevOutboxRow[]> {
    this.devOnly(false);
    if (q.subject !== undefined && !q.subject.startsWith("monitoreo.")) {
      throw new ForbiddenException(
        problem("forbidden_field", "Solo se pueden leer eventos monitoreo.*", "subject"),
      );
    }
    const rows = await this.db
      .select()
      .from(schema.outbox)
      .where(q.subject ? eq(schema.outbox.subject, q.subject) : like(schema.outbox.subject, "monitoreo.%"))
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
