import { Inject, Injectable } from "@nestjs/common";
import { and, count, eq, inArray, ne, notInArray } from "drizzle-orm";

import { activeOfKind } from "../domain/contract.js";
import { periodEnd, periodStart, quotaView } from "../domain/quota.js";
import type { QuotaView } from "../http/views.js";
import * as schema from "../infrastructure/db/index.js";

import type { MesaTx } from "./agenda.service.js";
import { ReadModelService } from "./read-model.service.js";

export type QuotaRow = typeof schema.visitQuotas.$inferSelect;

const QUOTA_KINDS: ("soporte" | "preventiva")[] = ["soporte", "preventiva"];

/** The instant of a period used to pick its plan: now inside the period, else its first (future) or last (past) instant. */
function instantIn(period: string, now: Date): Date {
  const start = periodStart(period);
  const end = periodEnd(period);
  if (now < start) return start;
  if (now >= end) return new Date(end.getTime() - 1);
  return now;
}

/**
 * Included visits per account and Panamá month (F6, decision 28). `visits` is the single source
 * of truth: "committed" is always counted from it; `visit_quotas` keeps `included`, the contract
 * and `used`/`extra_used`, recomputed at every check-out (never incremented blindly).
 */
@Injectable()
export class QuotaService {
  constructor(@Inject(ReadModelService) private readonly readModel: ReadModelService) {}

  /** included = visits_included of the soporte contract active at `at` (none → 0); contract = soporte ?? internet (F6.1). */
  async planAt(tx: MesaTx, accountId: string, at: Date): Promise<{ included: number; contractId: string | null }> {
    const contracts = await this.readModel.contracts(tx, accountId);
    const soporte = activeOfKind(contracts, "soporte", at);
    const internet = activeOfKind(contracts, "internet", at);
    return { included: soporte?.visitsIncluded ?? 0, contractId: soporte?.contractId ?? internet?.contractId ?? null };
  }

  /** F6.1: upsert `(account, period)` with the plan at `at`, then lock it (serializes the bookings of the account and month). */
  async lockForBooking(tx: MesaTx, accountId: string, period: string, at: Date, now: Date): Promise<{ row: QuotaRow; committed: number }> {
    const plan = await this.planAt(tx, accountId, at);
    await tx
      .insert(schema.visitQuotas)
      .values({ accountId, period, included: plan.included, contractId: plan.contractId, createdAt: now, updatedAt: now })
      .onConflictDoUpdate({
        target: [schema.visitQuotas.accountId, schema.visitQuotas.period],
        set: { included: plan.included, contractId: plan.contractId, updatedAt: now },
      });
    const [row] = await tx
      .select()
      .from(schema.visitQuotas)
      .where(and(eq(schema.visitQuotas.accountId, accountId), eq(schema.visitQuotas.period, period)))
      .for("update");
    return { row: row!, committed: await this.committed(tx, accountId, period) };
  }

  /** Non-extra soporte|preventiva visits of the month that are not cancelada|no_show. */
  async committed(tx: MesaTx, accountId: string, period: string): Promise<number> {
    const [r] = await tx
      .select({ n: count() })
      .from(schema.visits)
      .where(
        and(
          eq(schema.visits.accountId, accountId),
          eq(schema.visits.period, period),
          inArray(schema.visits.kind, QUOTA_KINDS),
          notInArray(schema.visits.status, ["cancelada", "no_show"]),
          eq(schema.visits.billableExtra, false),
        ),
      );
    return Number(r?.n ?? 0);
  }

  /** Extra visits of the month that were not cancelled. */
  async extraScheduled(tx: MesaTx, accountId: string, period: string): Promise<number> {
    const [r] = await tx
      .select({ n: count() })
      .from(schema.visits)
      .where(
        and(
          eq(schema.visits.accountId, accountId),
          eq(schema.visits.period, period),
          inArray(schema.visits.kind, QUOTA_KINDS),
          ne(schema.visits.status, "cancelada"),
          eq(schema.visits.billableExtra, true),
        ),
      );
    return Number(r?.n ?? 0);
  }

  private async done(tx: MesaTx, accountId: string, period: string, extra: boolean): Promise<number> {
    const [r] = await tx
      .select({ n: count() })
      .from(schema.visits)
      .where(
        and(
          eq(schema.visits.accountId, accountId),
          eq(schema.visits.period, period),
          inArray(schema.visits.kind, QUOTA_KINDS),
          eq(schema.visits.status, "hecha"),
          eq(schema.visits.billableExtra, extra),
        ),
      );
    return Number(r?.n ?? 0);
  }

  /** F6.3: `used` = non-extra hecha, `extra_used` = extra hecha, recomputed under `FOR UPDATE`. */
  async recompute(tx: MesaTx, accountId: string, period: string, at: Date, now: Date): Promise<QuotaRow> {
    const where = and(eq(schema.visitQuotas.accountId, accountId), eq(schema.visitQuotas.period, period));
    let [row] = await tx.select().from(schema.visitQuotas).where(where).for("update");
    if (!row) {
      const plan = await this.planAt(tx, accountId, at);
      await tx
        .insert(schema.visitQuotas)
        .values({ accountId, period, included: plan.included, contractId: plan.contractId, createdAt: now, updatedAt: now })
        .onConflictDoNothing();
      [row] = await tx.select().from(schema.visitQuotas).where(where).for("update");
    }
    const used = await this.done(tx, accountId, period, false);
    const extraUsed = await this.done(tx, accountId, period, true);
    const [updated] = await tx.update(schema.visitQuotas).set({ used, extraUsed, updatedAt: now }).where(eq(schema.visitQuotas.id, row!.id)).returning();
    return updated ?? row!;
  }

  /** `QuotaView` (F6.5); computed without writing when the month has no row yet. */
  async view(tx: MesaTx, accountId: string, period: string, now: Date): Promise<QuotaView> {
    const [row] = await tx
      .select()
      .from(schema.visitQuotas)
      .where(and(eq(schema.visitQuotas.accountId, accountId), eq(schema.visitQuotas.period, period)));
    const committed = await this.committed(tx, accountId, period);
    const extra = await this.extraScheduled(tx, accountId, period);
    if (row) return quotaView(row, committed, extra);
    const plan = await this.planAt(tx, accountId, instantIn(period, now));
    const used = await this.done(tx, accountId, period, false);
    return quotaView({ accountId, period, contractId: plan.contractId, included: plan.included, used }, committed, extra);
  }
}
