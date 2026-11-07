import { Inject, Injectable } from "@nestjs/common";
import type { PayloadOf, SlaIncumplido } from "@vijor/events";
import { LOGGER, type Logger } from "@vijor/service-kit";
import { and, desc, eq, gt, isNotNull, isNull, lte, or } from "drizzle-orm";

import { slaExitWindow } from "../domain/sla.js";
import * as schema from "../infrastructure/db/index.js";

import { SettingsService } from "./settings.service.js";
import { termsOfRow } from "./subscriptions.service.js";
import type { EventMeta, FactDb, FactTx } from "./support.js";

export type BreachRow = typeof schema.slaBreaches.$inferSelect;

/**
 * SLA ledgers (F6.3, P7, P12, §17 H4): `sla_breaches` (credit ledger, one row per ticket) and `sla_breach_kinds`
 * (exit ledger, one row per ticket × kind). Simulated breaches (mesa's dev evaluation) are never stored.
 */
@Injectable()
export class SlaService {
  constructor(
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  async recordBreach(tx: FactTx, p: PayloadOf<typeof SlaIncumplido>, meta: EventMeta, opts: { ignoreCutover?: boolean } = {}): Promise<{ stored: boolean; ignoredReason: string | null }> {
    if (p.simulated) {
      this.log.info({ ticketId: p.ticketId, kind: p.kind }, "simulated SLA breach ignored (never credited)");
      return { stored: false, ignoredReason: null };
    }
    if (!opts.ignoreCutover && (await this.settings.beforeCutover(tx, meta))) return { stored: false, ignoredReason: null };
    const breachedAt = new Date(p.breachedAt);
    const [c] = await tx.select().from(schema.subscriptionComponents).where(eq(schema.subscriptionComponents.contractId, p.contractId));
    const sub = c ? (await tx.select().from(schema.subscriptions).where(eq(schema.subscriptions.id, c.subscriptionId)))[0] : undefined;
    const suspended = await this.suspendedAt(tx, p.accountId, breachedAt);
    // exit ledger: suspendida | conecta | sin_contrato (sin_credito counts for the exit, §17 H4)
    const exitReason = !c ? "sin_contrato" : c.kind === "internet" ? "conecta" : suspended ? "suspendida" : null;
    const terms = sub ? termsOfRow(sub) : null;
    const creditReason = exitReason ?? (!terms?.slaCreditPercent ? "sin_credito" : null);

    const [existing] = await tx.select().from(schema.slaBreaches).where(eq(schema.slaBreaches.ticketId, p.ticketId));
    if (!existing) {
      await tx
        .insert(schema.slaBreaches)
        .values({
          ticketId: p.ticketId,
          number: p.number,
          accountId: p.accountId,
          contractId: p.contractId,
          componentId: c?.id ?? null,
          kinds: [p.kind],
          period: p.period,
          breachedAt,
          ignoredReason: creditReason,
          createdBy: "system",
          updatedBy: "system",
        })
        .onConflictDoNothing();
    } else {
      const kinds = Array.isArray(existing.kinds) ? (existing.kinds as string[]) : [];
      if (!kinds.includes(p.kind)) {
        await tx
          .update(schema.slaBreaches)
          .set({ kinds: [...kinds, p.kind], updatedAt: new Date() })
          .where(eq(schema.slaBreaches.ticketId, p.ticketId));
      }
    }
    await tx
      .insert(schema.slaBreachKinds)
      .values({ ticketId: p.ticketId, kind: p.kind, accountId: p.accountId, contractId: p.contractId, componentId: c?.id ?? null, breachedAt, ignoredReason: exitReason })
      .onConflictDoNothing();
    return { stored: true, ignoredReason: existing ? existing.ignoredReason : creditReason };
  }

  /** Was the account suspended by billing at `at`? */
  async suspendedAt(tx: FactTx | FactDb, accountId: string, at: Date): Promise<boolean> {
    const rows = await tx
      .select({ id: schema.suspensions.id })
      .from(schema.suspensions)
      .where(and(eq(schema.suspensions.accountId, accountId), lte(schema.suspensions.suspendedAt, at), or(isNull(schema.suspensions.liftedAt), gt(schema.suspensions.liftedAt, at))));
    return rows.length > 0;
  }

  /** P12: SLA-exit eligibility from the exit ledger of the account's support contracts. */
  async exitWindow(tx: FactTx | FactDb, accountId: string, at: Date): Promise<{ eligible: boolean; count90: number; until: Date | null }> {
    const rows = await tx
      .select({ breachedAt: schema.slaBreachKinds.breachedAt })
      .from(schema.slaBreachKinds)
      .where(and(eq(schema.slaBreachKinds.accountId, accountId), isNull(schema.slaBreachKinds.ignoredReason), isNotNull(schema.slaBreachKinds.componentId)));
    return slaExitWindow(
      rows.map((r) => r.breachedAt),
      at,
    );
  }

  /** `GET /sla-breaches?accountId`. */
  async ledger(db: FactDb, accountId: string) {
    const rows = await db.select().from(schema.slaBreaches).where(eq(schema.slaBreaches.accountId, accountId)).orderBy(desc(schema.slaBreaches.breachedAt));
    return rows.map((r) => ({
      ticketId: r.ticketId,
      number: r.number,
      period: r.period,
      kinds: r.kinds as string[],
      breachedAt: r.breachedAt.toISOString(),
      ignoredReason: r.ignoredReason,
      creditAmount: r.creditAmount,
      creditApplied: r.creditApplied,
    }));
  }
}
