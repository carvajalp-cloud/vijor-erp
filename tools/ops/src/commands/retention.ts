/**
 * `ops retention [--dry-run]` (D20, §13.1.1): GFS plan on Panamá dates over the sets of BACKUP_ENV; partial sets
 * (`--only`) count as incomplete (kept 48 h, then deleted); never deletes the newest complete set.
 */
import { LocalTarget } from "../adapters/local.js";
import { planRetention, type RetentionPlan } from "../domain/retention.js";

import type { OpsContext } from "./context.js";
import { listSets } from "./sets.js";

export interface RetentionOutcome {
  plan: RetentionPlan;
  deletedObjects: number;
  dryRun: boolean;
}

export async function runRetention(ctx: OpsContext, opts: { dryRun: boolean }): Promise<RetentionOutcome> {
  const env = ctx.env;
  const sets = await listSets(ctx.target, env.BACKUP_ENV);
  const plan = planRetention(
    sets.map((s) => ({ id: s.id, complete: s.full })),
    { daily: env.BACKUP_RETENTION_DAILY, weekly: env.BACKUP_RETENTION_WEEKLY, monthly: env.BACKUP_RETENTION_MONTHLY, yearly: env.BACKUP_RETENTION_YEARLY },
    ctx.now(),
  );
  let deletedObjects = 0;
  if (!opts.dryRun) {
    for (const id of plan.delete) {
      const set = sets.find((s) => s.id === id);
      if (!set) continue;
      // DONE first: a half-deleted set is never mistaken for a complete one.
      const keys = set.objects.map((o) => set.prefix + o.key).sort((a, b) => (a.endsWith("/DONE") ? -1 : b.endsWith("/DONE") ? 1 : 0));
      await ctx.target.delete(keys);
      deletedObjects += keys.length;
      ctx.log(`retention: deleted ${set.prefix} (${plan.reasons[id] ?? "expired"}, ${keys.length} objects)`);
    }
    if (ctx.target instanceof LocalTarget) await ctx.target.pruneEmptyDirs(`${env.BACKUP_ENV}/`);
  }
  return { plan, deletedObjects, dryRun: opts.dryRun };
}

export function retentionTable(plan: RetentionPlan): string {
  const ids = [...plan.keep, ...plan.delete].sort();
  const lines = ids.map((id) => `${plan.keep.includes(id) ? "keep  " : "delete"}  ${id}  ${plan.reasons[id] ?? ""}`);
  return [`retention: keep ${plan.keep.length}, delete ${plan.delete.length}`, ...lines].join("\n");
}
