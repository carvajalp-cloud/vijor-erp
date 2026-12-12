/**
 * Phase 13: when catalogo asks Cloudflare to rebuild the public site (Workers Builds deploy hook). The site renders
 * the catalogue from a snapshot taken at build time, so every change the site shows (plan, add-on, service or
 * promotion price, content flag, product) needs a new build. Pure: the loop passes what it read from the database.
 *
 * Rules:
 * - a change is any outbox row of catalogo newer than the last trigger;
 * - wait until the catalogue has been quiet for `quietMs` (an admin editing five prices = one build);
 * - never two triggers closer than `minIntervalMs` (Workers Builds allows 10 builds/minute; a build takes minutes);
 * - a promotion that starts or ends after the last trigger also needs a build (the site decides "available" at build
 *   time), even when nothing was edited;
 * - a failed call is retried after `retryMs`, still respecting the minimum interval.
 */
export interface RebuildInput {
  /** Newest catalogo outbox `occurred_at` (null = no event ever). */
  lastChangeAt: Date | null;
  /** Last successful trigger (or the loop's start when there is none: no build at boot). */
  lastTriggerAt: Date;
  /** Last attempt, successful or not (null = none). */
  lastAttemptAt: Date | null;
  /** Starts and ends of active promotions. */
  boundaries: readonly Date[];
  now: Date;
  quietMs: number;
  minIntervalMs: number;
  retryMs: number;
}

export type RebuildDecision =
  | { action: "idle" }
  | { action: "wait"; until: Date; reason: RebuildReason }
  | { action: "trigger"; reason: RebuildReason };

export type RebuildReason = "catalogo_cambio" | "promocion_limite";

export const SITE_REBUILD_DEFAULTS = { quietMs: 120_000, minIntervalMs: 300_000, retryMs: 300_000 } as const;

/** The subjects that change what the site shows: every event catalogo produces. */
export function isSiteSubject(subject: string): boolean {
  return subject.startsWith("catalogo.");
}

function laterOf(a: Date, b: Date): Date {
  return a.getTime() >= b.getTime() ? a : b;
}

export function decideRebuild(input: RebuildInput): RebuildDecision {
  const { lastChangeAt, lastTriggerAt, lastAttemptAt, boundaries, now, quietMs, minIntervalMs, retryMs } = input;
  const t = lastTriggerAt.getTime();
  const changed = lastChangeAt !== null && lastChangeAt.getTime() > t;
  const crossed = boundaries.some((b) => b.getTime() > t && b.getTime() <= now.getTime());
  if (!changed && !crossed) return { action: "idle" };
  const reason: RebuildReason = changed ? "catalogo_cambio" : "promocion_limite";

  let earliest = new Date(t + minIntervalMs);
  if (changed && lastChangeAt) earliest = laterOf(earliest, new Date(lastChangeAt.getTime() + quietMs));
  // a failed attempt after the last success: wait retryMs from it
  if (lastAttemptAt && lastAttemptAt.getTime() > t) earliest = laterOf(earliest, new Date(lastAttemptAt.getTime() + retryMs));

  return earliest.getTime() <= now.getTime() ? { action: "trigger", reason } : { action: "wait", until: earliest, reason };
}

/** Only a Workers Builds deploy hook (https, api.cloudflare.com) is accepted, so a typo never posts elsewhere. */
export function validDeployHook(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname === "api.cloudflare.com" && /^\/client\/v4\/workers\/builds\/deploy_hooks\/[A-Za-z0-9-]+$/.test(u.pathname);
  } catch {
    return false;
  }
}
