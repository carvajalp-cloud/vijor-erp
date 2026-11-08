import { Body, Controller, Delete, Get, Inject, Param, Patch, Post, Put, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import {
  AccessRecorder,
  type AuthUser,
  CurrentUser,
  CustomerData,
  DB,
  ENV,
  Roles,
  ZodValidationPipe,
} from "@vijor/service-kit";

import { AgentsService } from "../application/agents.service.js";
import { BackupsService } from "../application/backups.service.js";
import { DevicesService } from "../application/device-count.service.js";
import { LinksService } from "../application/links.service.js";
import { ReadModelService } from "../application/read-model.service.js";
import { RemoteAccessService } from "../application/remote-access.service.js";
import { RmmIngestService } from "../application/rmm-ingest.service.js";
import { StatusService } from "../application/status.service.js";
import type { MonitoreoDb } from "../application/support.js";
import type { MonitoreoEnv } from "../infrastructure/env.js";

import {
  type AgentPatchBody,
  type LinkIncidentPatch,
  type LinkMonitorBody,
  type LinkMonitorPatch,
  type ListQuery,
  type RemoteAccessQuery,
  agentPatchBody,
  idParam,
  linkIncidentPatch,
  linkMonitorBody,
  linkMonitorPatch,
  listQuery,
  remoteAccessQuery,
  rmmMappingBody,
} from "./dto.js";
import type { BackupView, MonitoreoAccountView, RemoteAccessView } from "./views.js";

/** CONTRACT §4 abbreviations: R1 reads, R2 changes. `admin` always passes. */
const R1 = ["admin", "coordinador", "tecnico"] as const;
const R2 = ["admin", "coordinador"] as const;
const MAX_THRESHOLD = 10;

/** Reads, account mapping, agents and link monitors (CONTRACT §4.4). */
@ApiTags("monitoreo")
@ApiBearerAuth()
@Controller()
export class MonitoringController {
  constructor(
    @Inject(DB) private readonly db: MonitoreoDb,
    @Inject(ENV) private readonly env: MonitoreoEnv,
    @Inject(StatusService) private readonly statusService: StatusService,
    @Inject(ReadModelService) private readonly readModel: ReadModelService,
    @Inject(AgentsService) private readonly agents: AgentsService,
    @Inject(RmmIngestService) private readonly ingest: RmmIngestService,
    @Inject(BackupsService) private readonly backups: BackupsService,
    @Inject(DevicesService) private readonly devices: DevicesService,
    @Inject(LinksService) private readonly links: LinksService,
    @Inject(RemoteAccessService) private readonly remoteAccess: RemoteAccessService,
    @Inject(AccessRecorder) private readonly recorder: AccessRecorder,
  ) {}

  @Roles(...R1)
  @Get("status")
  @ApiOperation({ summary: "Mode, dev tools, probe control state and unmonitored internet sites" })
  status() {
    return this.statusService.status();
  }

  @Roles(...R1)
  @Get("accounts")
  @ApiOperation({
    summary: "Accounts known to monitoreo (clientes read model) with internet sites and counts",
  })
  accounts() {
    return this.readModel.listAccounts();
  }

  @Roles(...R2)
  @Put("accounts/:id/rmm")
  @ApiOperation({ summary: "Map the account to a Tactical RMM client pk" })
  async setRmm(
    @Param("id", new ZodValidationPipe(idParam)) id: string,
    @Body(new ZodValidationPipe(rmmMappingBody)) body: { rmmClientId: string | null },
    @CurrentUser() user: AuthUser | undefined,
  ): Promise<MonitoreoAccountView | undefined> {
    await this.db.transaction((tx) => this.readModel.setRmmClient(tx, id, body.rmmClientId, user));
    const [view] = await this.readModel.listAccounts(new Date(), id);
    return view;
  }

  @Roles(...R1)
  @Get("agents")
  @CustomerData({ resource: "monitoreo", account: "query:accountId" })
  agentsList(@Query(new ZodValidationPipe(listQuery)) q: ListQuery) {
    return this.agents.list({ accountId: q.accountId, unmapped: q.unmapped, limit: q.limit });
  }

  @Roles(...R2)
  @Patch("agents/:id")
  @ApiOperation({ summary: "Billing override, account mapping or retirement of an agent" })
  patchAgent(
    @Param("id", new ZodValidationPipe(idParam)) id: string,
    @Body(new ZodValidationPipe(agentPatchBody)) body: AgentPatchBody,
    @CurrentUser() user: AuthUser | undefined,
  ) {
    return this.db.transaction((tx) => this.agents.patch(tx, id, body, user));
  }

  @Roles(...R1)
  @Get("alerts")
  @CustomerData({ resource: "monitoreo", account: "query:accountId" })
  alerts(@Query(new ZodValidationPipe(listQuery)) q: ListQuery) {
    return this.ingest.listAlerts({
      accountId: q.accountId,
      open: q.open,
      severity: q.severity,
      rmmAlertId: q.rmmAlertId,
      ticketId: q.ticketId,
      unmapped: q.unmapped,
      limit: q.limit,
    });
  }

  /** Phase 5: recorded by account (decorator) or, for `?agentId=` alone, with the agent's account after loading it. */
  @Roles(...R1)
  @Get("backups")
  @CustomerData({ resource: "respaldos", account: "query:accountId" })
  async backupsList(
    @Query(new ZodValidationPipe(listQuery)) q: ListQuery,
    @CurrentUser() user: AuthUser | undefined,
  ): Promise<BackupView[]> {
    const rows = await this.backups.list({ accountId: q.accountId, agentId: q.agentId, limit: q.limit });
    if (q.agentId && !q.accountId) {
      const agent = await this.agents.byId(this.db, q.agentId);
      if (agent?.accountId) {
        void this.recorder.record(user, {
          accountId: agent.accountId,
          resource: "respaldos",
          resourceId: agent.id,
          resourceLabel: agent.hostname,
          action: "consulta",
        });
      }
    }
    return rows;
  }

  /** Phase 5 (CONTRACT §5.4): technicians' remote sessions on the account's devices, newest first. */
  @Roles(...R1)
  @Get("accounts/:id/remote-access")
  @CustomerData({ resource: "monitoreo", account: "param:id" })
  @ApiOperation({ summary: "Remote sessions, commands and scripts on the account's devices (access log)" })
  remoteAccessList(
    @Param("id", new ZodValidationPipe(idParam)) id: string,
    @Query(new ZodValidationPipe(remoteAccessQuery)) q: RemoteAccessQuery,
  ): Promise<RemoteAccessView[]> {
    return this.remoteAccess.listForAccount(id, q.limit);
  }

  @Roles(...R1)
  @Get("device-counts")
  deviceCounts(@Query(new ZodValidationPipe(listQuery)) q: ListQuery) {
    return this.devices.list({ accountId: q.accountId, period: q.period, limit: q.limit });
  }

  @Roles(...R1)
  @Get("link-monitors")
  @CustomerData({ resource: "monitoreo", account: "query:accountId" })
  linkMonitors(@Query(new ZodValidationPipe(listQuery)) q: ListQuery) {
    return this.links.listMonitors({ accountId: q.accountId, limit: q.limit });
  }

  /** Thresholds the client did not send take LINK_FAILURE_THRESHOLD / LINK_RECOVERY_THRESHOLD (§4.6). */
  @Roles(...R2)
  @Post("link-monitors")
  @ApiOperation({ summary: "Create a link monitor for a site of the account (http URL or tcp host:port)" })
  createLinkMonitor(
    @Body(new ZodValidationPipe(linkMonitorBody)) body: LinkMonitorBody,
    @Body() raw: unknown,
    @CurrentUser() user: AuthUser | undefined,
  ) {
    const sent = typeof raw === "object" && raw !== null ? raw : {};
    const input = {
      ...body,
      failureThreshold:
        "failureThreshold" in sent
          ? body.failureThreshold
          : Math.min(MAX_THRESHOLD, this.env.LINK_FAILURE_THRESHOLD),
      recoveryThreshold:
        "recoveryThreshold" in sent
          ? body.recoveryThreshold
          : Math.min(MAX_THRESHOLD, this.env.LINK_RECOVERY_THRESHOLD),
    };
    return this.db.transaction((tx) => this.links.create(tx, input, user));
  }

  @Roles(...R2)
  @Patch("link-monitors/:id")
  updateLinkMonitor(
    @Param("id", new ZodValidationPipe(idParam)) id: string,
    @Body(new ZodValidationPipe(linkMonitorPatch)) body: LinkMonitorPatch,
    @CurrentUser() user: AuthUser | undefined,
  ) {
    return this.db.transaction((tx) => this.links.update(tx, id, body, user));
  }

  @Roles(...R2)
  @Delete("link-monitors/:id")
  @ApiOperation({ summary: "Deactivate a link monitor (soft)" })
  deleteLinkMonitor(
    @Param("id", new ZodValidationPipe(idParam)) id: string,
    @CurrentUser() user: AuthUser | undefined,
  ) {
    return this.db.transaction((tx) => this.links.deactivate(tx, id, user));
  }

  @Roles(...R1)
  @Get("link-incidents")
  @CustomerData({ resource: "monitoreo", account: "query:accountId" })
  linkIncidents(@Query(new ZodValidationPipe(listQuery)) q: ListQuery) {
    return this.links.listIncidents({
      accountId: q.accountId,
      monitorId: q.monitorId,
      open: q.open,
      id: q.id,
      ticketId: q.ticketId,
      limit: q.limit,
    });
  }

  /** A1 (D30): the carrier's claim number on an incident (`null` clears it). 404 `incident_unknown`. */
  @Roles(...R2)
  @Patch("link-incidents/:id")
  @ApiOperation({ summary: "Record or clear the carrier's claim number of a link incident" })
  patchLinkIncident(
    @Param("id", new ZodValidationPipe(idParam)) id: string,
    @Body(new ZodValidationPipe(linkIncidentPatch)) body: LinkIncidentPatch,
    @CurrentUser() user: AuthUser | undefined,
  ) {
    return this.db.transaction((tx) =>
      this.links.setCarrierClaimNumber(tx, id, body.carrierClaimNumber, user),
    );
  }
}
