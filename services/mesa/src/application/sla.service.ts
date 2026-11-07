import { Inject, Injectable } from "@nestjs/common";
import { SlaEscalado, SlaIncumplido } from "@vijor/events";
import { JobsService, LOGGER, type Logger, OutboxWriter } from "@vijor/service-kit";
import { and, eq, inArray, isNull } from "drizzle-orm";

import { type AccountStatus, REACTIVATED_TICKET_NOTE, SUSPENSION_REASON, serviceSuspended, suspensionKeys } from "../domain/contract.js";
import { quotaPeriod } from "../domain/quota.js";
import {
  STANDARD_POLICY,
  type SlaCalendar,
  type SlaDecision,
  type SlaPolicy,
  type SlaState,
  type SlaView,
  businessMinutesBetween,
  escalatedLevels,
  escalatedTo,
  escalationLevels,
  policyFor,
  policyFromRow,
  responsePlan,
  slaDecision,
  slaDisplay,
  slaJobId,
} from "../domain/sla.js";
import { OPEN_STATUSES, dedupeKeys } from "../domain/ticket.js";
import type { SlaEvaluation, SlaSummary } from "../http/views.js";
import * as schema from "../infrastructure/db/index.js";
import { safely } from "../infrastructure/jobs.js";

import { AgendaService, type MesaTx } from "./agenda.service.js";
import { iso } from "./support.js";
import { insertTicketEvent } from "./ticket-events.js";

export type TicketRow = typeof schema.tickets.$inferSelect;
export type SlaKind = "respuesta" | "sitio";
export interface SlaContext {
  cal: SlaCalendar;
  policy: SlaPolicy;
}
export interface ApplyResult {
  ticket: TicketRow;
  escalated: number[];
  breached: SlaKind[];
  decision: SlaDecision;
}

const MINUTE_MS = 60_000;

interface Facts {
  company: string | null;
  assigneeName: string | null;
  accountStatus: AccountStatus | null;
}

/** `sla_state` as stored, with the nested maps always present (rows written before a field existed). */
function stateOf(t: TicketRow): SlaState {
  const st = t.slaState;
  return { ...st, plan: st.plan ?? 0, escalated: { ...(st.escalated ?? {}) }, breached: { ...(st.breached ?? {}) } };
}

/**
 * The business-hours SLA of a ticket (F3, decisions 13–14, N7–N13). Rules come from
 * domain/sla.ts; this service loads the calendar and the policy, records each decision exactly
 * once under the caller's `FOR UPDATE` (sla_state flags + `ticket_events.dedupe_key`), publishes
 * `mesa.sla.escalado` / `mesa.sla.incumplido` and keeps `next_sla_check_at` for the sweep. Jobs
 * only add precision and always go through `safely` (C6).
 */
@Injectable()
export class SlaService {
  constructor(
    @Inject(AgendaService) private readonly agenda: AgendaService,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(JobsService) private readonly jobs: JobsService,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  async calendar(tx: MesaTx): Promise<SlaCalendar> {
    const c = await this.agenda.calendar(tx);
    return { cfg: c.cfg, holidays: c.holidays };
  }

  /** The `estandar` row (escalation levels), else the built-in standard. */
  async basePolicy(tx: MesaTx): Promise<SlaPolicy> {
    const row = await tx.query.slaPolicies.findFirst({ where: eq(schema.slaPolicies.code, STANDARD_POLICY.code) });
    return row ? policyFromRow(row) : STANDARD_POLICY;
  }

  /** Policy of each ticket: the estandar levels with the response time of its contract, resolved at read time (decision 5). */
  async policyResolver(tx: MesaTx, tickets: readonly { contractId: string | null }[]): Promise<(t: { contractId: string | null }) => SlaPolicy> {
    const base = await this.basePolicy(tx);
    const ids = [...new Set(tickets.map((t) => t.contractId).filter((id): id is string => id !== null))];
    const rows =
      ids.length > 0
        ? await tx
            .select({ contractId: schema.contractRm.contractId, slaPolicy: schema.contractRm.slaPolicy })
            .from(schema.contractRm)
            .where(inArray(schema.contractRm.contractId, ids))
        : [];
    const byId = new Map(rows.map((r) => [r.contractId, r.slaPolicy]));
    return (t) => policyFor(base, t.contractId ? byId.get(t.contractId) : null);
  }

  async context(tx: MesaTx, t: { contractId: string | null }): Promise<SlaContext> {
    const cal = await this.calendar(tx);
    const resolve = await this.policyResolver(tx, [t]);
    return { cal, policy: resolve(t) };
  }

  /** F3.1: the SLA columns of a new ticket (exempt tickets keep every SLA column null). */
  initialColumns(
    openedAt: Date,
    ctx: SlaContext,
    exempt: boolean,
    state: SlaState,
  ): {
    slaExempt: boolean;
    slaPolicyCode: string | null;
    slaClockStartsAt: Date | null;
    firstResponseDueAt: Date | null;
    nextSlaCheckAt: Date | null;
    slaState: SlaState;
  } {
    if (exempt) {
      return { slaExempt: true, slaPolicyCode: null, slaClockStartsAt: null, firstResponseDueAt: null, nextSlaCheckAt: null, slaState: state };
    }
    const plan = responsePlan(openedAt, ctx.policy, 0, ctx.cal);
    const instants = [...plan.escalations.map((e) => e.at.getTime()), plan.dueAt.getTime()];
    return {
      slaExempt: false,
      slaPolicyCode: ctx.policy.code,
      slaClockStartsAt: plan.clockStartsAt,
      firstResponseDueAt: plan.dueAt,
      nextSlaCheckAt: new Date(Math.min(...instants)),
      slaState: state,
    };
  }

  view(t: TicketRow, policy: SlaPolicy): SlaView {
    const st = stateOf(t);
    return {
      openedAt: t.openedAt,
      exempt: t.slaExempt,
      policy,
      pausedMinutes: t.pausedMinutes,
      pausedSince: t.pausedSince,
      firstResponseAt: t.firstResponseAt,
      resolvedAt: t.resolvedAt,
      escalated: escalatedLevels(st),
      breachedRespuesta: Boolean(st.breached.respuesta),
      onsiteDueAt: t.onsiteDueAt,
      onsiteStoppedAt: st.onsiteStoppedAt ? new Date(st.onsiteStoppedAt) : null,
      breachedSitio: Boolean(st.breached.sitio),
      onsiteDeferred: st.onsiteDeferredByCustomer === true,
    };
  }

  /** `SlaSummary` of §4.1, computed server-side (the UI never does business-hours math). */
  summary(t: TicketRow, policy: SlaPolicy, cal: SlaCalendar, now: Date): SlaSummary {
    const st = stateOf(t);
    const display = slaDisplay(this.view(t, policy), now, cal);
    const escalations = t.slaExempt
      ? []
      : responsePlan(t.openedAt, policy, t.pausedMinutes, cal).escalations.map((e) => ({
          level: e.level,
          at: e.at.toISOString(),
          firedAt: st.escalated[String(e.level)] ?? null,
        }));
    return {
      policyCode: t.slaPolicyCode,
      exempt: t.slaExempt,
      clockStartsAt: iso(t.slaClockStartsAt),
      responseDueAt: t.slaExempt ? null : iso(t.firstResponseDueAt),
      escalations,
      firstResponseAt: iso(t.firstResponseAt),
      paused: t.pausedSince !== null,
      pausedMinutes: t.pausedMinutes,
      elapsedBusinessMin: display.elapsedBusinessMin,
      remainingBusinessMin: display.remainingBusinessMin,
      state: display.state,
      breached: { respuesta: st.breached.respuesta ?? null, sitio: st.breached.sitio ?? null },
      onsiteDueAt: iso(t.onsiteDueAt),
      onsiteDeferredByCustomer: st.onsiteDeferredByCustomer === true,
      simulated: st.simulated === true,
    };
  }

  /**
   * Records the due escalations and breaches of a ticket the caller locked `FOR UPDATE`, exactly
   * once (F3.2–F3.9), and stores `next_sla_check_at`. Instants come from the columns, never from
   * job data; `simulated` (dev evaluation) marks the events and the ticket.
   */
  async apply(
    tx: MesaTx,
    t: TicketRow,
    now: Date,
    opts: { simulated?: boolean | undefined; ctx?: SlaContext | undefined } = {},
  ): Promise<ApplyResult> {
    const ctx = opts.ctx ?? (await this.context(tx, t));
    const decision = slaDecision(this.view(t, ctx.policy), now, ctx.cal);
    const st = stateOf(t);
    const simulated = opts.simulated === true || st.simulated === true;
    const escalated: number[] = [];
    const breached: SlaKind[] = [];
    let facts: Facts | undefined;
    const loadFacts = async () => (facts ??= await this.facts(tx, t));

    const levels = escalationLevels(ctx.policy);
    for (const level of decision.escalate) {
      const to = escalatedTo(levels.indexOf(level));
      st.escalated[String(level)] = now.toISOString();
      const ev = await insertTicketEvent(
        tx,
        t.id,
        {
          kind: "escalado",
          body: `Escalado a ${to === "coordinador" ? "coordinación" : "administración"}: ${level} minutos hábiles sin primera respuesta`,
          data: { level, escalatedTo: to, simulated },
          dedupeKey: dedupeKeys.escalation(t.id, level),
        },
        now,
      );
      if (!ev) continue;
      escalated.push(level);
      const f = await loadFacts();
      await this.outbox.enqueue(
        tx,
        SlaEscalado,
        {
          ticketId: t.id,
          number: t.number,
          ...(t.accountId ? { accountId: t.accountId } : {}),
          ...(f.company ? { company: f.company } : {}),
          level,
          escalatedTo: to,
          ...(t.assigneeId ? { assigneeId: t.assigneeId } : {}),
          ...(f.assigneeName ? { assigneeName: f.assigneeName } : {}),
          priority: t.priority,
          subject: t.subject,
          dueAt: (decision.responseDueAt ?? now).toISOString(),
          elapsedBusinessMin: Math.max(0, Math.trunc(decision.elapsedBusinessMin)),
          firedAt: now.toISOString(),
          simulated,
        },
        { correlationId: t.correlationId },
      );
    }

    const due: [SlaKind, Date | null][] = [];
    if (decision.breachRespuesta) due.push(["respuesta", decision.responseDueAt]);
    if (decision.breachSitio) due.push(["sitio", t.onsiteDueAt]);
    // Phase 4 (P17): a breach while the account is suspended is recorded on the ticket but never published (no credit owed).
    const suspended = due.length > 0 && t.accountId !== null && serviceSuspended((await loadFacts()).accountStatus);
    for (const [kind, dueAt] of due) {
      st.breached[kind] = now.toISOString();
      const publish = t.accountId !== null && t.contractId !== null && !suspended;
      const ev = await insertTicketEvent(
        tx,
        t.id,
        {
          kind: "sla",
          body: kind === "respuesta" ? "Incumplimiento: venció el tiempo de primera respuesta" : "Incumplimiento: venció la atención en sitio",
          data: { kind, dueAt: iso(dueAt), simulated, published: publish, ...(suspended ? { reason: SUSPENSION_REASON } : {}) },
          dedupeKey: dedupeKeys.breach(t.id, kind),
        },
        now,
      );
      if (!ev) continue;
      breached.push(kind);
      if (publish && t.accountId !== null && t.contractId !== null) {
        const f = await loadFacts();
        const dueInstant = dueAt ?? now;
        await this.outbox.enqueue(
          tx,
          SlaIncumplido,
          {
            ticketId: t.id,
            number: t.number,
            accountId: t.accountId,
            contractId: t.contractId,
            ...(f.company ? { company: f.company } : {}),
            kind,
            dueAt: dueInstant.toISOString(),
            breachedAt: now.toISOString(),
            period: quotaPeriod(dueInstant),
            channel: t.channel,
            ticketKind: t.kind,
            priority: t.priority,
            subject: t.subject,
            ...(t.assigneeId ? { assigneeId: t.assigneeId } : {}),
            simulated,
          },
          { correlationId: t.correlationId },
        );
      } else {
        st.unpublished = [...new Set([...(st.unpublished ?? []), kind])]; // N11: no account or no contract; P17: suspended account
      }
    }
    if (opts.simulated === true && (escalated.length > 0 || breached.length > 0)) st.simulated = true;

    const recorded = decision.escalate.length > 0 || decision.breachRespuesta || decision.breachSitio;
    const nextChanged = (t.nextSlaCheckAt?.getTime() ?? null) !== (decision.nextCheckAt?.getTime() ?? null);
    if (!recorded && !nextChanged) return { ticket: t, escalated, breached, decision };
    const [updated] = await tx
      .update(schema.tickets)
      .set({ slaState: st, nextSlaCheckAt: decision.nextCheckAt, ...(recorded ? { updatedAt: now } : {}) })
      .where(eq(schema.tickets.id, t.id))
      .returning();
    return { ticket: updated ?? t, escalated, breached, decision };
  }

  /** `SlaService.evaluate(tx, ticketId, now, { simulated })` (F3.2): lock, decide, record. Null when the ticket does not exist. */
  async evaluate(
    tx: MesaTx,
    ticketId: string,
    now: Date,
    opts: { simulated?: boolean | undefined } = {},
  ): Promise<(ApplyResult & { ctx: SlaContext }) | null> {
    const [t] = await tx.select().from(schema.tickets).where(eq(schema.tickets.id, ticketId)).for("update");
    if (!t) return null;
    const ctx = await this.context(tx, t);
    const r = await this.apply(tx, t, now, { simulated: opts.simulated, ctx });
    return { ...r, ctx };
  }

  evaluation(r: ApplyResult & { ctx: SlaContext }, now: Date): SlaEvaluation {
    return {
      ticketId: r.ticket.id,
      at: now.toISOString(),
      escalated: r.escalated,
      breached: r.breached,
      nextCheckAt: iso(r.ticket.nextSlaCheckAt),
      sla: this.summary(r.ticket, r.ctx.policy, r.ctx.cal, now),
    };
  }

  /** F3.5: `esperando_cliente` freezes the response clock. */
  pausePatch(t: TicketRow, now: Date): { pausedSince: Date; slaState: SlaState } {
    return { pausedSince: now, slaState: { ...stateOf(t), pausedFromStatus: t.status } };
  }

  /** F3.6: the business minutes paused are added, the plan counter moves (fresh job ids) and the due is recomputed. */
  resumePatch(
    t: TicketRow,
    now: Date,
    ctx: SlaContext,
  ): { pausedMinutes: number; pausedSince: null; firstResponseDueAt: Date | null; slaState: SlaState } {
    const paused = t.pausedSince ? businessMinutesBetween(t.pausedSince, now, ctx.cal) : 0;
    const pausedMinutes = t.pausedMinutes + paused;
    const { pausedFromStatus: _from, ...rest } = stateOf(t);
    return {
      pausedMinutes,
      pausedSince: null,
      firstResponseDueAt: t.slaExempt ? t.firstResponseDueAt : responsePlan(t.openedAt, ctx.policy, pausedMinutes, ctx.cal).dueAt,
      slaState: { ...rest, plan: (rest.plan ?? 0) + 1 },
    };
  }

  /** Every open, unstopped, unpaused ticket is re-planned after a calendar or holiday edit (F3.11), in the caller's transaction. */
  async replanOpen(tx: MesaTx, now: Date): Promise<number> {
    const rows = await tx
      .select()
      .from(schema.tickets)
      .where(
        and(
          inArray(schema.tickets.status, [...OPEN_STATUSES]),
          eq(schema.tickets.slaExempt, false),
          isNull(schema.tickets.firstResponseAt),
          isNull(schema.tickets.pausedSince),
        ),
      )
      .for("update");
    if (rows.length === 0) return 0;
    const cal = await this.calendar(tx);
    const policyOf = await this.policyResolver(tx, rows);
    for (const t of rows) {
      const ctx = { cal, policy: policyOf(t) };
      this.cancelResponse(t, ctx.policy);
      const plan = responsePlan(t.openedAt, ctx.policy, t.pausedMinutes, cal);
      const st = stateOf(t);
      const [u] = await tx
        .update(schema.tickets)
        .set({ slaClockStartsAt: plan.clockStartsAt, firstResponseDueAt: plan.dueAt, slaState: { ...st, plan: st.plan + 1 }, updatedAt: now })
        .where(eq(schema.tickets.id, t.id))
        .returning();
      if (!u) continue;
      const r = await this.apply(tx, u, now, { ctx });
      this.schedule(r.ticket, ctx);
    }
    this.log.info({ tickets: rows.length }, "open tickets re-planned after a calendar change");
    return rows.length;
  }

  /** `safely` schedules the pending instants of the ticket's current plan (decision 13; ids `sla-<id>-<min>-p<plan>`). */
  schedule(t: TicketRow, ctx: SlaContext): void {
    if (!this.jobs.enabled) return;
    const plan = stateOf(t).plan;
    const view = this.view(t, ctx.policy);
    const pending: { id: string; at: Date }[] = [];
    if (!t.slaExempt && view.firstResponseAt === null && view.resolvedAt === null && view.pausedSince === null) {
      const p = responsePlan(t.openedAt, ctx.policy, t.pausedMinutes, ctx.cal);
      for (const e of p.escalations) if (!view.escalated.has(e.level)) pending.push({ id: slaJobId(t.id, e.level, plan), at: e.at });
      if (!view.breachedRespuesta) pending.push({ id: slaJobId(t.id, ctx.policy.responseMin, plan), at: p.dueAt });
    }
    if (view.onsiteDueAt && !view.onsiteDeferred && !view.breachedSitio && view.onsiteStoppedAt === null && view.resolvedAt === null) {
      pending.push({ id: slaJobId(t.id, "sitio", plan), at: new Date(view.onsiteDueAt.getTime() + MINUTE_MS) });
    }
    for (const j of pending) {
      safely(this.log, "sla-check schedule", () => this.jobs.schedule("sla-check", { ticketId: t.id }, j.at, j.id));
    }
  }

  /** Cancels the response jobs of the current plan (first response, pause, re-plan). */
  cancelResponse(t: TicketRow, policy: SlaPolicy): void {
    if (!this.jobs.enabled) return;
    const plan = stateOf(t).plan;
    for (const minutes of [...escalationLevels(policy), policy.responseMin]) {
      const id = slaJobId(t.id, minutes, plan);
      safely(this.log, "sla-check cancel", () => this.jobs.cancel(id));
    }
  }

  /** Cancels every job of the current plan (resolution). */
  cancelAll(t: TicketRow, policy: SlaPolicy): void {
    if (!this.jobs.enabled) return;
    this.cancelResponse(t, policy);
    const id = slaJobId(t.id, "sitio", stateOf(t).plan);
    safely(this.log, "sla-check cancel", () => this.jobs.cancel(id));
  }

  /**
   * Phase 4 (§17 M4): `suspendido → activo` — every open ticket of the account that carries the suspension note gets
   * `sla_exempt = false`, its clock starting at the reactivation instant `at` (the business minutes before it count as
   * paused, so the existing plan functions give due = `at` + response time), the plan recomputed and scheduled, and an
   * internal note. Tickets exempt for any other reason are untouched. Runs in the caller's transaction.
   */
  async restartAfterSuspension(tx: MesaTx, accountId: string, at: Date, now: Date): Promise<number> {
    const rows = await tx
      .select()
      .from(schema.tickets)
      .where(and(eq(schema.tickets.accountId, accountId), eq(schema.tickets.slaExempt, true), inArray(schema.tickets.status, [...OPEN_STATUSES])))
      .for("update");
    if (rows.length === 0) return 0;
    const keys = rows.flatMap((t) => [suspensionKeys.exempt(t.id), suspensionKeys.reactivated(t.id)]);
    const notes = await tx.select({ key: schema.ticketEvents.dedupeKey }).from(schema.ticketEvents).where(inArray(schema.ticketEvents.dedupeKey, keys));
    const seen = new Set(notes.map((n) => n.key));
    const noted = rows.filter((t) => seen.has(suspensionKeys.exempt(t.id)) && !seen.has(suspensionKeys.reactivated(t.id)));
    if (noted.length === 0) return 0;
    const cal = await this.calendar(tx);
    const policyOf = await this.policyResolver(tx, noted);
    for (const t of noted) {
      const ctx = { cal, policy: policyOf(t) };
      const started = at > t.openedAt;
      const pausedMinutes = started ? businessMinutesBetween(t.openedAt, at, cal) : t.pausedMinutes;
      const plan = responsePlan(t.openedAt, ctx.policy, pausedMinutes, cal);
      const st = stateOf(t);
      const [u] = await tx
        .update(schema.tickets)
        .set({
          slaExempt: false,
          slaPolicyCode: ctx.policy.code,
          slaClockStartsAt: started ? at : plan.clockStartsAt,
          pausedMinutes,
          // a pause that began during the suspension counts only from the reactivation on
          ...(t.pausedSince !== null && t.pausedSince < at ? { pausedSince: at } : {}),
          firstResponseDueAt: plan.dueAt,
          slaState: { ...st, plan: st.plan + 1 },
          updatedAt: now,
          updatedBy: "sistema",
        })
        .where(eq(schema.tickets.id, t.id))
        .returning();
      if (!u) continue;
      await insertTicketEvent(tx, t.id, { kind: "nota", body: REACTIVATED_TICKET_NOTE, data: { reactivatedAt: at.toISOString() }, dedupeKey: suspensionKeys.reactivated(t.id) }, now);
      const r = await this.apply(tx, u, now, { ctx });
      this.schedule(r.ticket, ctx);
    }
    this.log.info({ accountId, tickets: noted.length }, "SLA clock restarted after the account reactivation");
    return noted.length;
  }

  private async facts(tx: MesaTx, t: TicketRow): Promise<Facts> {
    const [account] = t.accountId
      ? await tx
          .select({ company: schema.accountRm.company, status: schema.accountRm.status })
          .from(schema.accountRm)
          .where(eq(schema.accountRm.accountId, t.accountId))
      : [];
    const [tech] = t.assigneeId
      ? await tx.select({ name: schema.technicians.name }).from(schema.technicians).where(eq(schema.technicians.id, t.assigneeId))
      : [];
    return { company: account?.company ?? null, assigneeName: tech?.name ?? null, accountStatus: account?.status ?? null };
  }
}
