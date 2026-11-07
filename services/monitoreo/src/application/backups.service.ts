import { Inject, Injectable } from "@nestjs/common";
import { RespaldoEstado, RespaldoFallido, type PayloadOf } from "@vijor/events";
import { DB, ENV, LOGGER, type Logger, OutboxWriter, PG_POOL } from "@vijor/service-kit";
import { type SQL, and, asc, eq, inArray } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { isBackupFailing } from "../domain/backup.js";
import { panamaDay, panamaPeriod } from "../domain/time.js";
import { type AgentRow, type BackupRow, type BackupView, backupView } from "../http/views.js";
import * as schema from "../infrastructure/db/index.js";
import type { MonitoreoEnv } from "../infrastructure/env.js";

import { type MonitoreoDb, type MonitoreoTx, type PgPoolLike, withSessionLock } from "./support.js";

/** C13 namespace of the backup check (session try-lock `(7321, 1)`). */
export const BACKUP_LOCK_NS = 7321;
export const BACKUP_JOB = "backup-check";
/**
 * F10.2 "manual runs always run": `POST /jobs/backup-check` (the ERP button, the demo) waits up to this long for a
 * concurrent cron or catch-up run instead of answering `skipped: "busy"`; scheduled runs never wait.
 */
export const MANUAL_WAIT_MS = 5_000;
const LOCK_RETRY_MS = 100;

export interface BackupCheckResult {
  checkId: string;
  checked: number;
  failing: number;
  unmapped: number;
  events: { agentId: string; ticketId: string }[];
  /** `busy`: another check holds lock 7321; `already_done`: the cron/catch-up run of this Panamá day exists. */
  skipped?: "busy" | "already_done" | undefined;
}

export interface BackupReport {
  ok: boolean;
  /** undefined: a good report means "now", a failed one keeps the last good backup; null: never succeeded. */
  lastOkAt?: Date | null | undefined;
  detail?: string | undefined;
}

type Device = PayloadOf<typeof RespaldoEstado>["devices"][number];

const iso = (d: Date | null): string | null => (d === null ? null : d.toISOString());

/**
 * Backup status per device (F10, REQ-15). Sources: the simulator (`POST /dev/rmm/backups`) and, in real mode, the
 * `BackupOk` / `BackupLastOk` agent custom fields read by `rmm-sync`. The daily check opens or extends one failure
 * episode per device: `failure_ticket_ref` is pre-allocated (N1) and repeats while the failure lasts, so mesa keeps a
 * single ticket; a healthy check closes the episode.
 */
@Injectable()
export class BackupsService {
  constructor(
    @Inject(DB) private readonly db: MonitoreoDb,
    @Inject(PG_POOL) private readonly pool: PgPoolLike,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(ENV) private readonly env: MonitoreoEnv,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  /** Upserts the latest backup report of an agent (`last_check_at = now`). */
  async upsertStatus(
    tx: MonitoreoTx,
    agent: AgentRow,
    report: BackupReport,
    simulated: boolean,
    now = new Date(),
  ): Promise<BackupRow> {
    const [existing] = await tx
      .select()
      .from(schema.backupStatus)
      .where(eq(schema.backupStatus.agentId, agent.id))
      .for("update");
    const lastOkAt =
      report.lastOkAt !== undefined ? report.lastOkAt : report.ok ? now : (existing?.lastOkAt ?? null);
    const detail = report.detail?.trim() ? report.detail.trim().slice(0, 2000) : null;
    const values = {
      accountId: agent.accountId,
      ok: report.ok,
      lastOkAt,
      lastCheckAt: now,
      detail,
      simulated,
      updatedAt: now,
      updatedBy: simulated ? "simulador" : "rmm",
    };
    const [row] = await tx
      .insert(schema.backupStatus)
      .values({ agentId: agent.id, ...values, createdAt: now, createdBy: values.updatedBy })
      .onConflictDoUpdate({ target: schema.backupStatus.agentId, set: values })
      .returning();
    return row!;
  }

  /**
   * F10.2: under the session try-lock 7321, one transaction evaluates every backup row (`agentIds` narrows it, for
   * tests). Cron and catch-up runs claim `job_runs (backup-check, <Panamá day>)` first and stop when the day already
   * ran; manual runs (`POST /jobs/backup-check`) always run (they wait up to `MANUAL_WAIT_MS` for a concurrent run;
   * `waitMs` shortens it in tests) and never claim. Rows of agents without an account are
   * counted as `unmapped`; rows of retired agents and of accounts that are not `activo` are skipped (no tickets for
   * former customers).
   */
  async check(
    opts: { manual: boolean; agentIds?: readonly string[] | undefined; waitMs?: number | undefined },
    now = new Date(),
  ): Promise<BackupCheckResult> {
    const checkId = uuidv7();
    const deadline = Date.now() + (opts.manual ? (opts.waitMs ?? MANUAL_WAIT_MS) : 0);
    const attempt = () =>
      withSessionLock(this.pool, BACKUP_LOCK_NS, () =>
        this.db.transaction((tx) => this.runCheck(tx, checkId, opts, now)),
      );
    let r = await attempt();
    while (!r.locked && Date.now() + LOCK_RETRY_MS <= deadline) {
      await new Promise((resolve) => setTimeout(resolve, LOCK_RETRY_MS));
      r = await attempt();
    }
    if (!r.locked) return { checkId, checked: 0, failing: 0, unmapped: 0, events: [], skipped: "busy" };
    if (r.value.failing > 0) {
      this.log.info(
        { checkId, failing: r.value.failing, checked: r.value.checked },
        "backup check found failures",
      );
    }
    return r.value;
  }

  async list(
    q: { accountId?: string | undefined; agentId?: string | undefined; limit: number },
    now = new Date(),
  ): Promise<BackupView[]> {
    const where: SQL[] = [];
    if (q.accountId) where.push(eq(schema.agents.accountId, q.accountId));
    if (q.agentId) where.push(eq(schema.backupStatus.agentId, q.agentId));
    const rows = await this.db
      .select({
        b: schema.backupStatus,
        hostname: schema.agents.hostname,
        accountId: schema.agents.accountId,
      })
      .from(schema.backupStatus)
      .innerJoin(schema.agents, eq(schema.agents.id, schema.backupStatus.agentId))
      .where(and(...where))
      .orderBy(asc(schema.agents.hostname))
      .limit(q.limit);
    return rows.map((r) =>
      backupView({ ...r.b, accountId: r.accountId }, r.hostname, now, this.env.RMM_BACKUP_MAX_AGE_HOURS),
    );
  }

  private async runCheck(
    tx: MonitoreoTx,
    checkId: string,
    opts: { manual: boolean; agentIds?: readonly string[] | undefined },
    now: Date,
  ): Promise<BackupCheckResult> {
    const runKey = panamaDay(now);
    if (!opts.manual) {
      const claimed = await tx
        .insert(schema.jobRuns)
        .values({ job: BACKUP_JOB, runKey, startedAt: now, createdAt: now, updatedAt: now })
        .onConflictDoNothing()
        .returning({ job: schema.jobRuns.job });
      if (claimed.length === 0) {
        return { checkId, checked: 0, failing: 0, unmapped: 0, events: [], skipped: "already_done" };
      }
    }
    const result: BackupCheckResult = { checkId, checked: 0, failing: 0, unmapped: 0, events: [] };
    if (opts.agentIds !== undefined && opts.agentIds.length === 0) return result;
    const rows = await tx
      .select({ b: schema.backupStatus, agent: schema.agents })
      .from(schema.backupStatus)
      .innerJoin(schema.agents, eq(schema.agents.id, schema.backupStatus.agentId))
      .where(opts.agentIds ? inArray(schema.backupStatus.agentId, [...opts.agentIds]) : undefined)
      .orderBy(asc(schema.agents.hostname), asc(schema.agents.rmmAgentId))
      .for("update", { of: schema.backupStatus });
    const accountIds = [
      ...new Set(rows.map((r) => r.agent.accountId).filter((a): a is string => a !== null)),
    ];
    const active = new Set(
      accountIds.length === 0
        ? []
        : (
            await tx
              .select({ accountId: schema.accountRm.accountId, status: schema.accountRm.status })
              .from(schema.accountRm)
              .where(inArray(schema.accountRm.accountId, accountIds))
          )
            .filter((a) => a.status === "activo")
            .map((a) => a.accountId),
    );
    const maxAgeHours = this.env.RMM_BACKUP_MAX_AGE_HOURS;
    const devices = new Map<string, Device[]>();
    for (const { b, agent } of rows) {
      if (agent.retiredAt !== null) continue;
      const accountId = agent.accountId;
      if (accountId !== b.accountId) {
        await tx
          .update(schema.backupStatus)
          .set({ accountId, updatedAt: now })
          .where(eq(schema.backupStatus.id, b.id));
      }
      if (accountId === null) {
        result.unmapped++;
        continue;
      }
      if (!active.has(accountId)) continue;
      result.checked++;
      const failing = isBackupFailing(b, now, maxAgeHours);
      if (failing) {
        result.failing++;
        const consecutiveFailures = b.consecutiveFailures + 1;
        const ticketId = b.failureTicketRef ?? uuidv7();
        await tx
          .update(schema.backupStatus)
          .set({ consecutiveFailures, failureTicketRef: ticketId, updatedAt: now })
          .where(eq(schema.backupStatus.id, b.id));
        await this.outbox.enqueue(
          tx,
          RespaldoFallido,
          {
            ticketId,
            checkId,
            accountId,
            agentId: agent.id,
            rmmAgentId: agent.rmmAgentId,
            hostname: agent.hostname.slice(0, 120),
            lastOkAt: iso(b.lastOkAt),
            lastCheckAt: b.lastCheckAt.toISOString(),
            ...(b.detail ? { detail: b.detail.slice(0, 2000) } : {}),
            consecutiveFailures,
            maxAgeHours,
          },
          { correlationId: ticketId },
        );
        result.events.push({ agentId: agent.id, ticketId });
      } else if (b.consecutiveFailures !== 0 || b.failureTicketRef !== null) {
        await tx
          .update(schema.backupStatus)
          .set({ consecutiveFailures: 0, failureTicketRef: null, updatedAt: now })
          .where(eq(schema.backupStatus.id, b.id));
      }
      devices.set(accountId, [
        ...(devices.get(accountId) ?? []),
        {
          agentId: agent.id,
          hostname: agent.hostname.slice(0, 120),
          ok: !failing,
          lastOkAt: iso(b.lastOkAt),
          ...(b.detail ? { detail: b.detail.slice(0, 2000) } : {}),
        },
      ]);
    }
    const period = panamaPeriod(now);
    for (const [accountId, list] of devices) {
      await this.outbox.enqueue(tx, RespaldoEstado, {
        accountId,
        period,
        generatedAt: now.toISOString(),
        devices: list,
      });
    }
    if (!opts.manual) {
      await tx
        .update(schema.jobRuns)
        .set({
          finishedAt: now,
          result: { checkId, checked: result.checked, failing: result.failing, unmapped: result.unmapped },
          updatedAt: now,
        })
        .where(and(eq(schema.jobRuns.job, BACKUP_JOB), eq(schema.jobRuns.runKey, runKey)));
    }
    return result;
  }
}
