import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { EnlaceCaido, EnlaceRecuperado, SondeoEstado, type PayloadOf } from "@vijor/events";
import { type AuthUser, DB, ENV, LOGGER, type Logger, OutboxWriter, PG_POOL } from "@vijor/service-kit";
import { type SQL, and, asc, count, desc, eq, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { blindMinutes, nextControlState } from "../domain/control.js";
import {
  type ProbeOutcome,
  creditClaimDue,
  downtimeMinutes,
  nextLinkState,
  parseTarget,
  shouldReopen,
} from "../domain/link.js";
import {
  type LinkIncidentRow,
  type LinkIncidentView,
  type LinkMonitorRow,
  type LinkMonitorView,
  type ProbeResultView,
  type ProbeRunResult,
  linkIncidentView,
  linkMonitorView,
} from "../http/views.js";
import * as schema from "../infrastructure/db/index.js";
import type { MonitoreoEnv } from "../infrastructure/env.js";
import { Prober, mapLimit } from "../infrastructure/prober.js";

import { ReadModelService } from "./read-model.service.js";
import {
  type MonitoreoDb,
  type MonitoreoTx,
  type PgPoolLike,
  isUniqueViolation,
  problem,
  withSessionLock,
} from "./support.js";

/** C13 namespace of the probe pass (session try-lock `(7320, 1)`): one runner at a time. */
export const PROBE_LOCK_NS = 7320;
export const PROBE_CONCURRENCY = 10;
/** `monitoreo_settings` key of the control-target state (N20). */
export const CONTROL_KEY = "probe_control";
/** A monitor is due when its interval elapsed, minus this slack (timer drift must not skip a whole interval). */
const DUE_SLACK_MS = 2_000;
/** Probe errors become `link_monitors.last_error`, which the ERP shows as is: Spanish (see `net-errors.ts`). */
const FORCED_ERROR = "forzado por el simulador de desarrollo";
const NOT_RECORDED = "no se pudo registrar el resultado del sondeo";

/** `monitoreo_settings["probe_control"]` = { failedRuns, blindSince, lastRunAt, lastOk } (§5.2). */
export interface ControlRecord {
  failedRuns: number;
  blindSince: string | null;
  lastRunAt: string | null;
  lastOk: boolean | null;
}

export interface MonitorInput {
  accountId: string;
  siteId: string;
  target: string;
  method: "http" | "tcp";
  intervalSec: number;
  failureThreshold: number;
  recoveryThreshold: number;
  carrierName?: string | undefined;
  carrierEmail?: string | undefined;
  carrierPhone?: string | undefined;
  circuitId?: string | undefined;
  carrierAccountRef?: string | undefined;
}

export interface MonitorPatch {
  target?: string | undefined;
  method?: "http" | "tcp" | undefined;
  intervalSec?: number | undefined;
  failureThreshold?: number | undefined;
  recoveryThreshold?: number | undefined;
  carrierName?: string | null | undefined;
  carrierEmail?: string | null | undefined;
  carrierPhone?: string | null | undefined;
  circuitId?: string | null | undefined;
  carrierAccountRef?: string | null | undefined;
  active?: boolean | undefined;
}

type Carrier = NonNullable<PayloadOf<typeof EnlaceCaido>["carrier"]>;

export function readControl(value: unknown): ControlRecord {
  const v = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  const failedRuns = v["failedRuns"];
  const blindSince = v["blindSince"];
  const lastRunAt = v["lastRunAt"];
  const lastOk = v["lastOk"];
  return {
    failedRuns:
      typeof failedRuns === "number" && Number.isInteger(failedRuns) && failedRuns >= 0 ? failedRuns : 0,
    blindSince: typeof blindSince === "string" && !Number.isNaN(Date.parse(blindSince)) ? blindSince : null,
    lastRunAt: typeof lastRunAt === "string" ? lastRunAt : null,
    lastOk: typeof lastOk === "boolean" ? lastOk : null,
  };
}

function carrierOf(m: LinkMonitorRow): { carrier?: Carrier } {
  const carrier: Carrier = {
    ...(m.carrierName ? { name: m.carrierName } : {}),
    ...(m.carrierEmail ? { email: m.carrierEmail } : {}),
    ...(m.carrierPhone ? { phone: m.carrierPhone } : {}),
    ...(m.circuitId ? { circuitId: m.circuitId } : {}),
    ...(m.carrierAccountRef ? { accountRef: m.carrierAccountRef } : {}),
  };
  return Object.keys(carrier).length > 0 ? { carrier } : {};
}

const monitorExists = () =>
  new ConflictException(problem("monitor_exists", "Ya existe un monitor activo para esa sede y ese destino"));

/** Nothing observed: what a monitor looks like before its first probe (and after `rest`). */
const atRest = (m: LinkMonitorRow): boolean =>
  m.status === "unknown" &&
  m.consecutiveFailures === 0 &&
  m.consecutiveSuccesses === 0 &&
  m.firstFailureAt === null;

/**
 * Native link monitors (F11, decision 12, N19, N20, N36). The probe pass is single-runner (session try-lock 7320
 * on a dedicated `PG_POOL` client), probes the control target once, then every due monitor of an active customer
 * with concurrency 10 **outside any transaction**, and records each outcome in its own short transaction (state
 * machine, incident, pre-allocated ticket id, events). Probing that resumes after a pause (N36 gate, reactivation)
 * never continues the state observed before it: `rest`.
 */
@Injectable()
export class LinksService {
  constructor(
    @Inject(DB) private readonly db: MonitoreoDb,
    @Inject(PG_POOL) private readonly pool: PgPoolLike,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(ENV) private readonly env: MonitoreoEnv,
    @Inject(Prober) private readonly prober: Prober,
    @Inject(ReadModelService) private readonly readModel: ReadModelService,
  ) {}

  // ── monitors ──────────────────────────────────────────────────────────────────────────────────────────

  /** `POST /link-monitors` (F11.1). */
  async create(
    tx: MonitoreoTx,
    input: MonitorInput,
    user: AuthUser | undefined,
    now = new Date(),
  ): Promise<LinkMonitorView> {
    const account = await this.readModel.account(tx, input.accountId);
    if (!account) {
      throw new ConflictException(
        problem("account_not_synced", "La cuenta aún no llegó al monitoreo", "accountId"),
      );
    }
    const site = account.sites.find((s) => s.siteId === input.siteId);
    if (!site)
      throw new BadRequestException(
        problem("site_not_in_account", "La sede no pertenece a la cuenta", "siteId"),
      );
    const target = this.normalizeTarget(input.target, input.method);
    await this.assertUnique(tx, input.siteId, target, null);
    const by = user?.sub ?? "system";
    try {
      const [m] = await tx.transaction((sp) =>
        sp
          .insert(schema.linkMonitors)
          .values({
            accountId: input.accountId,
            siteId: input.siteId,
            siteName: site.name,
            siteAddress: site.address,
            target,
            method: input.method,
            intervalSec: input.intervalSec,
            failureThreshold: input.failureThreshold,
            recoveryThreshold: input.recoveryThreshold,
            status: "unknown",
            carrierName: input.carrierName ?? null,
            carrierEmail: input.carrierEmail ?? null,
            carrierPhone: input.carrierPhone ?? null,
            circuitId: input.circuitId ?? null,
            carrierAccountRef: input.carrierAccountRef ?? null,
            createdAt: now,
            updatedAt: now,
            createdBy: by,
            updatedBy: by,
          })
          .returning(),
      );
      return linkMonitorView(m!, null);
    } catch (err) {
      if (isUniqueViolation(err)) throw monitorExists();
      throw err;
    }
  }

  /**
   * `PATCH /link-monitors/:id`: a target change keeps the counters and the open incident; (method, target) re-validated.
   * Reactivating an inactive monitor (`active: true`) starts afresh (`rest`): the state observed before the pause is not
   * continued.
   */
  async update(
    tx: MonitoreoTx,
    id: string,
    patch: MonitorPatch,
    user: AuthUser | undefined,
    now = new Date(),
  ): Promise<LinkMonitorView> {
    const [m] = await tx
      .select()
      .from(schema.linkMonitors)
      .where(eq(schema.linkMonitors.id, id))
      .for("update");
    if (!m) throw new NotFoundException("Monitor no encontrado");
    const method = patch.method ?? m.method;
    const target =
      patch.target !== undefined || patch.method !== undefined
        ? this.normalizeTarget(patch.target ?? m.target, method)
        : m.target;
    const active = patch.active ?? m.active;
    if (active && (target !== m.target || !m.active)) await this.assertUnique(tx, m.siteId, target, m.id);
    const by = user?.sub ?? "system";
    try {
      const [updated] = await tx.transaction((sp) =>
        sp
          .update(schema.linkMonitors)
          .set({
            target,
            method,
            ...(patch.intervalSec !== undefined ? { intervalSec: patch.intervalSec } : {}),
            ...(patch.failureThreshold !== undefined ? { failureThreshold: patch.failureThreshold } : {}),
            ...(patch.recoveryThreshold !== undefined ? { recoveryThreshold: patch.recoveryThreshold } : {}),
            ...(patch.carrierName !== undefined ? { carrierName: patch.carrierName } : {}),
            ...(patch.carrierEmail !== undefined ? { carrierEmail: patch.carrierEmail } : {}),
            ...(patch.carrierPhone !== undefined ? { carrierPhone: patch.carrierPhone } : {}),
            ...(patch.circuitId !== undefined ? { circuitId: patch.circuitId } : {}),
            ...(patch.carrierAccountRef !== undefined ? { carrierAccountRef: patch.carrierAccountRef } : {}),
            active,
            updatedAt: now,
            updatedBy: by,
          })
          .where(eq(schema.linkMonitors.id, id))
          .returning(),
      );
      const row = active && !m.active ? await this.rest(tx, updated ?? m, now, by) : (updated ?? m);
      return linkMonitorView(row, await this.openIncident(tx, id));
    } catch (err) {
      if (isUniqueViolation(err)) throw monitorExists();
      throw err;
    }
  }

  /**
   * `DELETE /link-monitors/:id`: soft. While inactive the monitor keeps its last known state (the ERP shows it) and an
   * open incident stays open (its ticket is resolved by a person); reactivating it starts afresh (`update` → `rest`).
   */
  async deactivate(
    tx: MonitoreoTx,
    id: string,
    user: AuthUser | undefined,
    now = new Date(),
  ): Promise<{ active: false }> {
    const rows = await tx
      .update(schema.linkMonitors)
      .set({ active: false, updatedAt: now, updatedBy: user?.sub ?? "system" })
      .where(eq(schema.linkMonitors.id, id))
      .returning({ id: schema.linkMonitors.id });
    if (rows.length === 0) throw new NotFoundException("Monitor no encontrado");
    return { active: false };
  }

  async listMonitors(q: { accountId?: string | undefined; limit: number }): Promise<LinkMonitorView[]> {
    const rows = await this.db
      .select()
      .from(schema.linkMonitors)
      .where(q.accountId ? eq(schema.linkMonitors.accountId, q.accountId) : undefined)
      .orderBy(
        desc(schema.linkMonitors.active),
        asc(schema.linkMonitors.siteName),
        asc(schema.linkMonitors.createdAt),
      )
      .limit(q.limit);
    if (rows.length === 0) return [];
    const open = await this.db
      .select()
      .from(schema.linkIncidents)
      .where(
        and(
          inArray(
            schema.linkIncidents.monitorId,
            rows.map((m) => m.id),
          ),
          isNull(schema.linkIncidents.upAt),
        ),
      );
    const byMonitor = new Map(open.map((i) => [i.monitorId, i]));
    return rows.map((m) => linkMonitorView(m, byMonitor.get(m.id) ?? null));
  }

  async listIncidents(q: {
    accountId?: string | undefined;
    monitorId?: string | undefined;
    open?: boolean | undefined;
    id?: string | undefined;
    ticketId?: string | undefined;
    limit: number;
  }): Promise<LinkIncidentView[]> {
    const where: SQL[] = [];
    if (q.accountId) where.push(eq(schema.linkIncidents.accountId, q.accountId));
    if (q.monitorId) where.push(eq(schema.linkIncidents.monitorId, q.monitorId));
    if (q.id) where.push(eq(schema.linkIncidents.id, q.id));
    if (q.ticketId) where.push(eq(schema.linkIncidents.ticketRef, q.ticketId));
    if (q.open === true) where.push(isNull(schema.linkIncidents.upAt));
    if (q.open === false) where.push(isNotNull(schema.linkIncidents.upAt));
    const rows = await this.db
      .select()
      .from(schema.linkIncidents)
      .where(and(...where))
      .orderBy(desc(schema.linkIncidents.downAt))
      .limit(q.limit);
    return rows.map(linkIncidentView);
  }

  /**
   * `PATCH /link-incidents/:id` (A1, D30): staff type the carrier's claim number from its reply; `null` clears both
   * the number and its time. No event: the ERP reads it from here and the recovery carries it to notificaciones; the
   * kit's AuditInterceptor records who did it.
   */
  async setCarrierClaimNumber(
    tx: MonitoreoTx,
    id: string,
    carrierClaimNumber: string | null,
    user: AuthUser | undefined,
    now = new Date(),
  ): Promise<LinkIncidentView> {
    const [row] = await tx
      .update(schema.linkIncidents)
      .set({
        carrierClaimNumber,
        carrierClaimNumberAt: carrierClaimNumber === null ? null : now,
        updatedAt: now,
        updatedBy: user?.sub ?? "system",
      })
      .where(eq(schema.linkIncidents.id, id))
      .returning();
    if (!row) {
      throw new NotFoundException(problem("incident_unknown", "No encontramos esa caída del enlace", "id"));
    }
    return linkIncidentView(row);
  }

  async activeMonitors(): Promise<number> {
    const [r] = await this.db
      .select({ n: count() })
      .from(schema.linkMonitors)
      .where(eq(schema.linkMonitors.active, true));
    return Number(r?.n ?? 0);
  }

  async controlRecord(): Promise<ControlRecord> {
    const [row] = await this.db
      .select()
      .from(schema.monitoreoSettings)
      .where(eq(schema.monitoreoSettings.key, CONTROL_KEY));
    return readControl(row?.value);
  }

  // ── probing ───────────────────────────────────────────────────────────────────────────────────────────

  /**
   * One probe pass (in-process loop, `POST /jobs/link-probe`). With `monitorId` only that monitor is probed, due or
   * not (still only when active and its customer is active, N36). A concurrent pass answers `{skipped: "busy"}` with
   * the last known control state.
   */
  async probePass(opts: { monitorId?: string | undefined } = {}, now = new Date()): Promise<ProbeRunResult> {
    const r = await withSessionLock(this.pool, PROBE_LOCK_NS, () => this.runPass(opts.monitorId, now));
    if (r.locked) return r.value;
    const control = await this.controlRecord();
    return {
      at: now.toISOString(),
      skipped: "busy",
      controlOk: control.lastOk ?? false,
      probed: 0,
      results: [],
    };
  }

  /**
   * `POST /dev/links/:id/force`: synthetic outcomes through the same state machine and transaction as a probe, as
   * many as the thresholds need to reach `status` (none when it already holds). No control target, no lock.
   */
  async force(monitorId: string, status: "down" | "up", now = new Date()): Promise<ProbeRunResult> {
    const [m] = await this.db.select().from(schema.linkMonitors).where(eq(schema.linkMonitors.id, monitorId));
    if (!m) throw new NotFoundException("Monitor no encontrado");
    const outcome: ProbeOutcome =
      status === "down" ? { kind: "fail", error: FORCED_ERROR } : { kind: "ok", latencyMs: 0 };
    const results: ProbeResultView[] = [];
    let current = m.status;
    const maxSteps = Math.max(m.failureThreshold, m.recoveryThreshold) + 1;
    for (let i = 0; i < maxSteps && current !== status; i++) {
      const r = await this.applyOutcome(m.id, outcome, now);
      results.push(r);
      current = r.status;
    }
    return { at: now.toISOString(), controlOk: true, probed: 1, results };
  }

  private async runPass(monitorId: string | undefined, at: Date): Promise<ProbeRunResult> {
    const control = await this.prober.probeControl();
    const controlOk = control.kind === "ok";
    await this.db.transaction((tx) => this.advanceControl(tx, controlOk, at));
    const { due: monitors, gated } = await this.selectMonitors(monitorId, at);
    await this.restGated(gated, at);
    const outcomes: ProbeOutcome[] = controlOk
      ? await mapLimit(monitors, PROBE_CONCURRENCY, (m) => this.prober.probe(m.target, m.method))
      : monitors.map((): ProbeOutcome => ({ kind: "skipped" }));
    const results: ProbeResultView[] = [];
    for (const [i, m] of monitors.entries()) {
      try {
        results.push(await this.applyOutcome(m.id, outcomes[i] ?? { kind: "skipped" }, at));
      } catch (err) {
        this.log.error({ err, monitorId: m.id }, "link probe outcome not recorded");
        results.push({
          monitorId: m.id,
          outcome: "skipped",
          status: m.status,
          transition: null,
          incidentId: null,
          ticketRef: null,
          error: NOT_RECORDED,
        });
      }
    }
    return { at: at.toISOString(), controlOk, probed: monitors.length, results };
  }

  /**
   * N36 + due check: `due` = active monitors of `activo` accounts whose internet service has not ended and whose interval
   * elapsed (always the one asked for); `gated` = active monitors the N36 gate keeps from being probed.
   */
  private async selectMonitors(
    monitorId: string | undefined,
    at: Date,
  ): Promise<{ due: LinkMonitorRow[]; gated: LinkMonitorRow[] }> {
    const rows = await this.db
      .select()
      .from(schema.linkMonitors)
      .where(
        monitorId
          ? and(eq(schema.linkMonitors.id, monitorId), eq(schema.linkMonitors.active, true))
          : eq(schema.linkMonitors.active, true),
      )
      .orderBy(asc(schema.linkMonitors.createdAt));
    if (rows.length === 0) return { due: [], gated: [] };
    const ids = [...new Set(rows.map((m) => m.accountId))];
    const accounts = new Map(
      (await this.db.select().from(schema.accountRm).where(inArray(schema.accountRm.accountId, ids))).map(
        (a) => [a.accountId, a],
      ),
    );
    const contracts = await this.readModel.contractsOf(this.db, ids);
    const due: LinkMonitorRow[] = [];
    const gated: LinkMonitorRow[] = [];
    for (const m of rows) {
      if (!this.readModel.probeAllowed(accounts.get(m.accountId), contracts.get(m.accountId) ?? [], at)) {
        gated.push(m);
      } else if (
        monitorId ||
        m.lastProbeAt === null ||
        m.lastProbeAt.getTime() + m.intervalSec * 1000 - DUE_SLACK_MS <= at.getTime()
      ) {
        due.push(m);
      }
    }
    return { due, gated };
  }

  /**
   * N36: a monitor the gate keeps from being probed is put to rest once (`rest`), so the state it had when its customer
   * stopped being `activo` or its internet service ended is not continued when probing resumes. A failure is logged and
   * retried on the next pass; it never stops the pass.
   */
  private async restGated(gated: readonly LinkMonitorRow[], at: Date): Promise<void> {
    if (gated.length === 0) return;
    const open = new Set(
      (
        await this.db
          .select({ monitorId: schema.linkIncidents.monitorId })
          .from(schema.linkIncidents)
          .where(
            and(
              inArray(
                schema.linkIncidents.monitorId,
                gated.map((m) => m.id),
              ),
              isNull(schema.linkIncidents.upAt),
            ),
          )
      ).map((r) => r.monitorId),
    );
    for (const m of gated) {
      if (atRest(m) && !open.has(m.id)) continue;
      try {
        const rested = await this.db.transaction(async (tx) => {
          const [locked] = await tx
            .select()
            .from(schema.linkMonitors)
            .where(eq(schema.linkMonitors.id, m.id))
            .for("update");
          if (!locked?.active) return false;
          await this.rest(tx, locked, at, "monitoreo");
          return true;
        });
        if (rested) {
          this.log.info(
            { monitorId: m.id, accountId: m.accountId },
            "link monitor not probed (N36): its observed state was dropped",
          );
        }
      } catch (err) {
        this.log.error({ err, monitorId: m.id }, "gated link monitor not put to rest");
      }
    }
  }

  /**
   * Drops what was observed before a pause (reactivation, N36 gate): status `unknown`, both counters 0, no first
   * failure, and an open incident closed at the last probe without any event. Nobody saw the link come back, so the
   * customer gets no late `enlace_recuperado` counting the pause as downtime, and mesa keeps the ticket for a person.
   * Probing then starts afresh: `failureThreshold` new consecutive failures to go down, `downAt` = the first of them;
   * a down within LINK_FLAP_WINDOW_MIN of that last probe still reopens the same incident (N19).
   */
  private async rest(tx: MonitoreoTx, m: LinkMonitorRow, at: Date, by: string): Promise<LinkMonitorRow> {
    const open = await this.openIncident(tx, m.id);
    if (open) {
      const upAt = new Date(Math.max(open.downAt.getTime(), (m.lastProbeAt ?? at).getTime()));
      await tx
        .update(schema.linkIncidents)
        .set({ upAt, downtimeMin: downtimeMinutes(open.downAt, upAt), updatedAt: at, updatedBy: by })
        .where(eq(schema.linkIncidents.id, open.id));
      this.log.warn(
        { monitorId: m.id, incidentId: open.id, ticketRef: open.ticketRef },
        "link monitor paused while down: incident closed at its last probe, without a recovery event",
      );
    }
    const [row] = await tx
      .update(schema.linkMonitors)
      .set({
        status: "unknown",
        consecutiveFailures: 0,
        consecutiveSuccesses: 0,
        firstFailureAt: null,
        ...(m.status !== "unknown" ? { lastChangeAt: at } : {}),
        updatedAt: at,
        updatedBy: by,
      })
      .where(eq(schema.linkMonitors.id, m.id))
      .returning();
    return row ?? m;
  }

  /** N20: the control target result of this pass advances `probe_control`; blind / restored emit `sondeo.estado`. */
  private async advanceControl(tx: MonitoreoTx, ok: boolean, at: Date): Promise<void> {
    const [row] = await tx
      .select()
      .from(schema.monitoreoSettings)
      .where(eq(schema.monitoreoSettings.key, CONTROL_KEY))
      .for("update");
    const prev = readControl(row?.value);
    const prevBlind = prev.blindSince ? new Date(prev.blindSince) : null;
    const { next, transition } = nextControlState(
      { failedRuns: prev.failedRuns, blindSince: prevBlind },
      ok,
      at,
      this.env.LINK_CONTROL_BLIND_RUNS,
    );
    const value: ControlRecord = {
      failedRuns: next.failedRuns,
      blindSince: next.blindSince ? next.blindSince.toISOString() : null,
      lastRunAt: at.toISOString(),
      lastOk: ok,
    };
    await tx
      .insert(schema.monitoreoSettings)
      .values({ key: CONTROL_KEY, value, createdAt: at, updatedAt: at })
      .onConflictDoUpdate({ target: schema.monitoreoSettings.key, set: { value, updatedAt: at } });
    const controlTarget = this.env.LINK_CONTROL_TARGET.slice(0, 500);
    if (transition === "blind" && next.blindSince) {
      this.log.error(
        { controlTarget, failedRuns: next.failedRuns },
        "link monitoring is blind: the control target fails",
      );
      await this.outbox.enqueue(tx, SondeoEstado, {
        ok: false,
        since: next.blindSince.toISOString(),
        controlTarget,
        failedRuns: next.failedRuns,
      });
    } else if (transition === "restored" && prevBlind) {
      this.log.info({ controlTarget }, "link monitoring control target answers again");
      await this.outbox.enqueue(tx, SondeoEstado, {
        ok: true,
        since: prevBlind.toISOString(),
        controlTarget,
        failedRuns: prev.failedRuns,
        blindMinutes: blindMinutes(prevBlind, at),
      });
    }
  }

  /** One outcome in one short transaction: counters, transition, incident, events (F11.2–F11.6). */
  private applyOutcome(monitorId: string, outcome: ProbeOutcome, at: Date): Promise<ProbeResultView> {
    return this.db.transaction(async (tx): Promise<ProbeResultView> => {
      const [m] = await tx
        .select()
        .from(schema.linkMonitors)
        .where(eq(schema.linkMonitors.id, monitorId))
        .for("update");
      if (!m) {
        return {
          monitorId,
          outcome: "skipped",
          status: "unknown",
          transition: null,
          incidentId: null,
          ticketRef: null,
          error: null,
        };
      }
      if (outcome.kind === "skipped") {
        const open = await this.openIncident(tx, m.id);
        return {
          monitorId,
          outcome: "skipped",
          status: m.status,
          transition: null,
          incidentId: open?.id ?? null,
          ticketRef: open?.ticketRef ?? null,
          error: null,
        };
      }
      const step = nextLinkState(
        {
          status: m.status,
          consecutiveFailures: m.consecutiveFailures,
          consecutiveSuccesses: m.consecutiveSuccesses,
        },
        outcome,
        { failureThreshold: m.failureThreshold, recoveryThreshold: m.recoveryThreshold },
      );
      const firstFailureAt =
        outcome.kind === "fail"
          ? step.firstFailure || m.firstFailureAt === null
            ? at
            : m.firstFailureAt
          : null;
      const error = outcome.kind === "fail" ? outcome.error.slice(0, 500) : null;
      await tx
        .update(schema.linkMonitors)
        .set({
          status: step.next.status,
          consecutiveFailures: step.next.consecutiveFailures,
          consecutiveSuccesses: step.next.consecutiveSuccesses,
          firstFailureAt,
          lastProbeAt: at,
          lastError: error,
          lastLatencyMs: outcome.kind === "ok" ? outcome.latencyMs : null,
          ...(step.next.status !== m.status ? { lastChangeAt: at } : {}),
          updatedAt: at,
        })
        .where(eq(schema.linkMonitors.id, m.id));
      const incident =
        step.transition === "down"
          ? await this.wentDown(tx, m, step.next.consecutiveFailures, firstFailureAt ?? at, at)
          : step.transition === "up"
            ? await this.cameUp(tx, m, at)
            : await this.openIncident(tx, m.id);
      return {
        monitorId,
        outcome: outcome.kind,
        status: step.next.status,
        transition: step.transition,
        incidentId: incident?.id ?? null,
        ticketRef: incident?.ticketRef ?? null,
        error,
      };
    });
  }

  /**
   * Down transition (F11.3): a recovery within LINK_FLAP_WINDOW_MIN reopens that incident (`reopened: true`, same
   * ticket, no new notice or claim, N19); otherwise a new incident with a pre-allocated ticket id (N1) and
   * `carrier_claim_sent` (N22). An incident still open is reused silently.
   */
  private async wentDown(
    tx: MonitoreoTx,
    m: LinkMonitorRow,
    consecutiveFailures: number,
    downAt: Date,
    at: Date,
  ): Promise<LinkIncidentRow> {
    const open = await this.openIncident(tx, m.id);
    if (open) return open;
    const account = await this.readModel.account(tx, m.accountId);
    const base = {
      monitorId: m.id,
      accountId: m.accountId,
      siteId: m.siteId,
      siteName: m.siteName,
      ...(m.siteAddress ? { siteAddress: m.siteAddress } : {}),
      ...(account?.company ? { company: account.company } : {}),
      target: m.target,
      method: m.method,
      detectedAt: at.toISOString(),
      consecutiveFailures: Math.max(1, consecutiveFailures),
      ...carrierOf(m),
    };
    const [last] = await tx
      .select()
      .from(schema.linkIncidents)
      .where(and(eq(schema.linkIncidents.monitorId, m.id), isNotNull(schema.linkIncidents.upAt)))
      .orderBy(desc(schema.linkIncidents.upAt))
      .limit(1)
      .for("update");
    if (last && shouldReopen(last.upAt, at, this.env.LINK_FLAP_WINDOW_MIN)) {
      const [reopened] = await tx
        .update(schema.linkIncidents)
        .set({ upAt: null, downtimeMin: null, reopenedCount: last.reopenedCount + 1, updatedAt: at })
        .where(eq(schema.linkIncidents.id, last.id))
        .returning();
      await this.outbox.enqueue(
        tx,
        EnlaceCaido,
        {
          ...base,
          ticketId: last.ticketRef,
          incidentId: last.id,
          downAt: last.downAt.toISOString(),
          reopened: true,
        },
        { correlationId: last.ticketRef },
      );
      this.log.warn(
        { monitorId: m.id, incidentId: last.id },
        "link down again within the flap window: incident reopened",
      );
      return reopened ?? last;
    }
    const ticketRef = uuidv7();
    const [created] = await tx
      .insert(schema.linkIncidents)
      .values({
        monitorId: m.id,
        accountId: m.accountId,
        siteId: m.siteId,
        downAt,
        detectedAt: at,
        ticketRef,
        carrierClaimSent: true,
        createdAt: at,
        updatedAt: at,
        createdBy: "monitoreo",
        updatedBy: "monitoreo",
      })
      .returning();
    const incident = created!;
    await this.outbox.enqueue(
      tx,
      EnlaceCaido,
      {
        ...base,
        ticketId: ticketRef,
        incidentId: incident.id,
        downAt: downAt.toISOString(),
        reopened: false,
      },
      { correlationId: ticketRef },
    );
    this.log.warn({ monitorId: m.id, incidentId: incident.id, ticketRef }, "link down: incident opened");
    return incident;
  }

  /**
   * Recovery (F11.6): closes the open incident with its downtime and emits `enlace.recuperado`. A1 (D30): an outage
   * strictly longer than LINK_CREDIT_CLAIM_MIN_DOWNTIME_MIN (counted from the original `down_at`, also after a flap)
   * flags `credit_claim_requested_at` once per incident and the event carries `creditClaim`; a reopened incident
   * keeps the flag, so there is at most one automatic request per incident.
   */
  private async cameUp(tx: MonitoreoTx, m: LinkMonitorRow, at: Date): Promise<LinkIncidentRow | null> {
    const open = await this.openIncident(tx, m.id);
    if (!open) return null;
    const downtimeMin = downtimeMinutes(open.downAt, at);
    const threshold = this.env.LINK_CREDIT_CLAIM_MIN_DOWNTIME_MIN;
    const credit = creditClaimDue(downtimeMin, threshold) && open.creditClaimRequestedAt === null;
    const [closed] = await tx
      .update(schema.linkIncidents)
      .set({ upAt: at, downtimeMin, ...(credit ? { creditClaimRequestedAt: at } : {}), updatedAt: at })
      .where(eq(schema.linkIncidents.id, open.id))
      .returning();
    const account = await this.readModel.account(tx, m.accountId);
    await this.outbox.enqueue(
      tx,
      EnlaceRecuperado,
      {
        ticketId: open.ticketRef,
        incidentId: open.id,
        monitorId: m.id,
        accountId: m.accountId,
        siteId: m.siteId,
        siteName: m.siteName,
        target: m.target,
        downAt: open.downAt.toISOString(),
        upAt: at.toISOString(),
        downtimeMin,
        ...(m.siteAddress ? { siteAddress: m.siteAddress } : {}),
        ...(account?.company ? { company: account.company } : {}),
        ...carrierOf(m),
        ...(open.carrierClaimNumber ? { carrierClaimNumber: open.carrierClaimNumber } : {}),
        ...(credit ? { creditClaim: { thresholdMin: threshold } } : {}),
      },
      { correlationId: open.ticketRef },
    );
    this.log.info(
      { monitorId: m.id, incidentId: open.id, downtimeMin, creditClaim: credit },
      "link recovered",
    );
    return closed ?? open;
  }

  private async openIncident(tx: MonitoreoTx, monitorId: string): Promise<LinkIncidentRow | null> {
    const [open] = await tx
      .select()
      .from(schema.linkIncidents)
      .where(and(eq(schema.linkIncidents.monitorId, monitorId), isNull(schema.linkIncidents.upAt)))
      .for("update");
    return open ?? null;
  }

  /** http → the normalized URL (`URL.href`), tcp → `host:port`; else 400 `invalid_target`. */
  private normalizeTarget(target: string, method: "http" | "tcp"): string {
    const parsed = parseTarget(target, method);
    if (!parsed.ok) {
      const expected = method === "http" ? "una URL http(s)://" : "host:puerto";
      throw new BadRequestException(
        problem("invalid_target", `El destino no es válido: se espera ${expected}`, "target"),
      );
    }
    return method === "http" ? (parsed.url ?? target.trim()) : `${parsed.host}:${parsed.port}`;
  }

  private async assertUnique(
    tx: MonitoreoTx,
    siteId: string,
    target: string,
    exceptId: string | null,
  ): Promise<void> {
    const [dup] = await tx
      .select({ id: schema.linkMonitors.id })
      .from(schema.linkMonitors)
      .where(
        and(
          eq(schema.linkMonitors.siteId, siteId),
          eq(schema.linkMonitors.target, target),
          eq(schema.linkMonitors.active, true),
          exceptId ? ne(schema.linkMonitors.id, exceptId) : undefined,
        ),
      );
    if (dup) throw monitorExists();
  }
}
