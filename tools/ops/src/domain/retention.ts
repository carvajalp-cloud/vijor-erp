// GFS retention of backup sets (CONTRACT §13.1.1, D20): newest complete set of each Panamá day / ISO week /
// month / year; keep the newest n buckets of each kind; the newest complete set is always kept.
import { DAY_MS, HOUR_MS, pad, panamaParts, parseSetId } from "./schedule.js";

export interface SetRef {
  id: string;
  complete: boolean;
}
export interface RetentionPolicy {
  daily: number;
  weekly: number;
  monthly: number;
  yearly: number;
}
export type KeepReason = "newest" | "daily" | "weekly" | "monthly" | "yearly" | "incomplete_recent";
export type DeleteReason = "expired" | "incomplete_stale";
export interface RetentionPlan {
  keep: string[];
  delete: string[];
  reasons: Record<string, KeepReason | DeleteReason>;
}

/** Incomplete sets younger than this are kept (a backup may still be running or retrying). */
export const INCOMPLETE_GRACE_MS = 48 * HOUR_MS;

type Tier = "daily" | "weekly" | "monthly" | "yearly";
const TIERS: readonly Tier[] = ["daily", "weekly", "monthly", "yearly"];

/** Bucket keys of an instant on the Panamá calendar: day, ISO week (Mon–Sun), month, year. */
export function panamaBuckets(at: Date): Record<Tier, string> {
  const p = panamaParts(at);
  const date = Date.UTC(p.y, p.m - 1, p.d);
  const dow = (new Date(date).getUTCDay() + 6) % 7; // Monday = 0
  const thursday = date + (3 - dow) * DAY_MS;
  const isoYear = new Date(thursday).getUTCFullYear();
  const week = 1 + Math.floor((thursday - Date.UTC(isoYear, 0, 1)) / (7 * DAY_MS));
  return {
    daily: `${p.y}-${pad(p.m)}-${pad(p.d)}`,
    weekly: `${isoYear}-W${pad(week)}`,
    monthly: `${p.y}-${pad(p.m)}`,
    yearly: String(p.y),
  };
}

export function planRetention(sets: readonly SetRef[], policy: RetentionPolicy, now: Date): RetentionPlan {
  for (const tier of TIERS) {
    const n = policy[tier];
    if (!Number.isInteger(n) || n < 0) throw new RangeError(`retention ${tier} must be a non-negative integer`);
  }
  const byId = new Map<string, { id: string; complete: boolean; at: Date }>();
  for (const s of sets) {
    const at = parseSetId(s.id);
    const prev = byId.get(s.id);
    byId.set(s.id, { id: s.id, complete: s.complete || (prev?.complete ?? false), at });
  }
  const all = [...byId.values()];
  const complete = all.filter((s) => s.complete).sort((a, b) => b.at.getTime() - a.at.getTime());
  const reasons: Record<string, KeepReason | DeleteReason> = {};
  const keep = new Set<string>();

  const newest = complete[0];
  if (newest) {
    keep.add(newest.id);
    reasons[newest.id] = "newest";
  }
  for (const tier of TIERS) {
    const n = policy[tier];
    if (n === 0) continue;
    const newestOfBucket = new Map<string, string>();
    for (const s of complete) {
      const key = panamaBuckets(s.at)[tier];
      if (!newestOfBucket.has(key)) newestOfBucket.set(key, s.id); // `complete` is sorted newest first
    }
    const kept = [...newestOfBucket.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).slice(0, n);
    for (const [, id] of kept) {
      if (keep.has(id)) continue;
      keep.add(id);
      reasons[id] = tier;
    }
  }
  const del: string[] = [];
  for (const s of all) {
    if (s.complete) {
      if (!keep.has(s.id)) {
        del.push(s.id);
        reasons[s.id] = "expired";
      }
    } else if (now.getTime() - s.at.getTime() < INCOMPLETE_GRACE_MS) {
      keep.add(s.id);
      reasons[s.id] = "incomplete_recent";
    } else {
      del.push(s.id);
      reasons[s.id] = "incomplete_stale";
    }
  }
  return { keep: [...keep].sort(), delete: del.sort(), reasons };
}
