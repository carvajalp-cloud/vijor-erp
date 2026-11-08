import { Inject, Injectable } from "@nestjs/common";
import { DB, ENV } from "@vijor/service-kit";
import { and, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { type SequenceStep, type SequenceTrigger, type StopReason, enrollKey, enrollmentEndsAt, nextStepAt } from "../domain/sequence.js";
import * as schema from "../infrastructure/db/index.js";

import { type MerDb, type MerEnv, type MerTx, NOT_FOUND, fail } from "./support.js";

export type EnrollmentRow = typeof schema.enrollments.$inferSelect;
export type SequenceRow = typeof schema.sequences.$inferSelect;

/** Variables an enrolment keeps for its texts (F5) and the acceptance mark of its quote. */
export interface EnrollmentVars {
  cotizacion?: string | undefined;
  enlace?: string | undefined;
  vence?: string | undefined;
  quoteAccepted?: boolean | undefined;
}

export const stepsOf = (s: Pick<SequenceRow, "steps">): SequenceStep[] => (Array.isArray(s.steps) ? (s.steps as SequenceStep[]) : []).slice().sort((a, b) => a.ordinal - b.ordinal);

/**
 * Enrolments (CONTRACT D19, D20, F5): created only by post-cutover triggers of leads that initiated contact, for
 * **active** sequences; unique `enroll_key`; stopped by the sweep's `exitReason`, by an inbound reply, an opt-out, the
 * quote's acceptance, a deactivation or staff.
 */
@Injectable()
export class EnrollmentsService {
  constructor(
    @Inject(DB) private readonly db: MerDb,
    @Inject(ENV) private readonly env: MerEnv,
  ) {}

  /** Enrols `leadId` in every active sequence of `trigger`; returns the created enrolment ids (none on a replay). */
  async enroll(
    tx: MerTx,
    x: { trigger: SequenceTrigger; leadId: string; quoteId?: string | undefined; enrolledAt: Date; validUntil?: Date | undefined; variables?: EnrollmentVars | undefined },
  ): Promise<string[]> {
    const seqs = await tx
      .select()
      .from(schema.sequences)
      .where(and(eq(schema.sequences.tenantId, this.env.TENANT_ID), eq(schema.sequences.trigger, x.trigger), eq(schema.sequences.active, true)));
    const created: string[] = [];
    for (const s of seqs) {
      const steps = stepsOf(s);
      const first = steps[0];
      if (!first) continue;
      const rows = await tx
        .insert(schema.enrollments)
        .values({
          id: uuidv7(),
          tenantId: this.env.TENANT_ID,
          enrollKey: enrollKey(s.code, x.leadId, x.quoteId),
          sequenceId: s.id,
          leadId: x.leadId,
          quoteId: x.quoteId ?? null,
          variables: x.variables ?? {},
          status: "activa",
          currentStep: 0,
          nextAt: nextStepAt(x.enrolledAt, steps, first.ordinal),
          enrolledAt: x.enrolledAt,
          endsAt: enrollmentEndsAt(x.enrolledAt, s.maxDays, x.validUntil ?? null),
        })
        .onConflictDoNothing()
        .returning({ id: schema.enrollments.id });
      for (const r of rows) created.push(r.id);
    }
    return created;
  }

  /** Stops the lead's active enrolments (optionally only those of one quote, or enrolled at/before `upTo`). */
  async stopForLead(tx: MerTx, leadId: string, reason: StopReason, opts: { quoteId?: string | undefined; enrolledUpTo?: Date | undefined } = {}): Promise<number> {
    const e = schema.enrollments;
    const conds = [eq(e.tenantId, this.env.TENANT_ID), eq(e.leadId, leadId), eq(e.status, "activa")];
    if (opts.quoteId) conds.push(eq(e.quoteId, opts.quoteId));
    if (opts.enrolledUpTo) conds.push(lte(e.enrolledAt, opts.enrolledUpTo));
    const rows = await tx
      .update(e)
      .set({ status: "detenida", stopReason: reason, nextAt: null, updatedAt: new Date() })
      .where(and(...conds))
      .returning({ id: e.id });
    return rows.length;
  }

  /** Marks the quote accepted on its enrolments (the sweep's `quoteAccepted`) and stops them (`cotizacion_aceptada`). */
  async quoteAccepted(tx: MerTx, leadId: string, quoteId: string): Promise<number> {
    const e = schema.enrollments;
    await tx
      .update(e)
      .set({ variables: sql`${e.variables} || '{"quoteAccepted": true}'::jsonb`, updatedAt: new Date() })
      .where(and(eq(e.tenantId, this.env.TENANT_ID), eq(e.leadId, leadId), eq(e.quoteId, quoteId)));
    return this.stopForLead(tx, leadId, "cotizacion_aceptada", { quoteId });
  }

  /** `POST /enrollments/:id/stop {reason}` (§5.2): 409 no_activa unless active. */
  async stop(id: string, reason: "manual" | "respondio") {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(schema.enrollments)
        .where(and(eq(schema.enrollments.id, id), eq(schema.enrollments.tenantId, this.env.TENANT_ID)))
        .for("update");
      if (!row) throw fail.notFound(NOT_FOUND.enrollment);
      if (row.status !== "activa") throw fail.conflict("no_activa");
      const [updated] = await tx
        .update(schema.enrollments)
        .set({ status: "detenida", stopReason: reason, nextAt: null, updatedAt: new Date() })
        .where(eq(schema.enrollments.id, id))
        .returning();
      return view(updated as EnrollmentRow);
    });
  }

  /** `GET /sequences/:id/enrollments` (newest 500, with the lead's name and company). */
  async list(sequenceId: string) {
    const e = schema.enrollments;
    const rows = await this.db
      .select({ e, name: schema.leadRm.contactName, company: schema.leadRm.company })
      .from(e)
      .leftJoin(schema.leadRm, eq(schema.leadRm.leadId, e.leadId))
      .where(and(eq(e.tenantId, this.env.TENANT_ID), eq(e.sequenceId, sequenceId)))
      .orderBy(desc(e.enrolledAt))
      .limit(500);
    return rows.map((r) => ({ ...view(r.e), name: r.name ?? undefined, company: r.company ?? undefined }));
  }

  /** Counts by status of each sequence (`GET /sequences`). */
  async counts(sequenceIds: readonly string[]): Promise<Map<string, Record<string, number>>> {
    const out = new Map<string, Record<string, number>>();
    if (sequenceIds.length === 0) return out;
    const e = schema.enrollments;
    const rows = await this.db
      .select({ sequenceId: e.sequenceId, status: e.status, n: sql<number>`count(*)::int` })
      .from(e)
      .where(inArray(e.sequenceId, [...sequenceIds]))
      .groupBy(e.sequenceId, e.status);
    for (const r of rows) out.set(r.sequenceId, { ...(out.get(r.sequenceId) ?? {}), [r.status]: r.n });
    return out;
  }

  /** Active enrolments of a lead enrolled up to `at` (inbound reply rule). */
  async activeOf(tx: MerTx, leadId: string, since?: Date): Promise<EnrollmentRow[]> {
    const e = schema.enrollments;
    const conds = [eq(e.tenantId, this.env.TENANT_ID), eq(e.leadId, leadId), eq(e.status, "activa")];
    if (since) conds.push(gte(e.enrolledAt, since));
    return tx.select().from(e).where(and(...conds));
  }
}

export function view(r: EnrollmentRow) {
  return {
    id: r.id,
    sequenceId: r.sequenceId,
    leadId: r.leadId,
    quoteId: r.quoteId ?? undefined,
    status: r.status,
    stopReason: r.stopReason ?? undefined,
    currentStep: r.currentStep,
    nextAt: r.nextAt?.toISOString() ?? null,
    enrolledAt: r.enrolledAt.toISOString(),
    endsAt: r.endsAt.toISOString(),
  };
}
