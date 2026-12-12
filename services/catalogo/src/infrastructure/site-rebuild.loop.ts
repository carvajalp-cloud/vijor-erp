import { Inject, Injectable, type OnApplicationBootstrap, type OnModuleDestroy } from "@nestjs/common";
import { DB, type Database, ENV, LOGGER, type Logger } from "@vijor/service-kit";
import { and, desc, eq, like, max, sql } from "drizzle-orm";

import { SITE_REBUILD_DEFAULTS, decideRebuild, type RebuildReason, validDeployHook } from "../domain/site-rebuild.js";

import * as schema from "./db/schema.js";

type Db = Database<typeof schema>;

export interface SiteRebuildEnv {
  TENANT_ID: string;
  SITE_DEPLOY_HOOK_URL?: string | undefined;
  SITE_DEPLOY_HOOK_QUIET_MS: number;
  SITE_DEPLOY_HOOK_MIN_INTERVAL_MS: number;
}

/** Postgres advisory lock key of the loop (one decision at a time when catalogo runs more than one replica). */
const LOCK_KEY = 7_013_013;
const TICK_MS = 30_000;

/**
 * Phase 13: asks Workers Builds to rebuild the public site after the catalogue changed (decision in
 * `domain/site-rebuild.ts`). In-process loop (no BullMQ): reads the newest catalogo outbox row, the active promotion
 * boundaries and the last attempt; posts the deploy hook outside any transaction; records each attempt.
 * Without a valid `SITE_DEPLOY_HOOK_URL` it does nothing (dev, test, and production until the hook exists).
 */
@Injectable()
export class SiteRebuildLoop implements OnApplicationBootstrap, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private readonly startedAt = new Date();

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: SiteRebuildEnv,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.env.SITE_DEPLOY_HOOK_URL) {
      this.log.info("SITE_DEPLOY_HOOK_URL unset — the public site is not rebuilt automatically");
      return;
    }
    if (!validDeployHook(this.env.SITE_DEPLOY_HOOK_URL)) {
      this.log.warn("SITE_DEPLOY_HOOK_URL is not a Workers Builds deploy hook — ignored");
      return;
    }
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** One decision; public so the integration test can drive it with a clock and a fake fetch. */
  async tick(now = new Date(), post: typeof fetch = fetch): Promise<{ action: string; reason?: RebuildReason }> {
    if (this.running) return { action: "busy" };
    this.running = true;
    try {
      const claim = await this.db.transaction(async (tx) => {
        const locked = await tx.execute(sql`select pg_try_advisory_xact_lock(${LOCK_KEY}) as ok`);
        const row = (locked as unknown as { rows?: { ok: boolean }[] }).rows?.[0] ?? (locked as unknown as { ok: boolean }[])[0];
        if (!row?.ok) return null;
        const tenant = this.env.TENANT_ID;
        const [change] = await tx
          .select({ at: max(schema.outbox.occurredAt) })
          .from(schema.outbox)
          .where(and(eq(schema.outbox.tenantId, tenant), like(schema.outbox.subject, "catalogo.%")));
        const [lastOk] = await tx
          .select({ at: schema.siteRebuilds.attemptedAt })
          .from(schema.siteRebuilds)
          .where(and(eq(schema.siteRebuilds.tenantId, tenant), eq(schema.siteRebuilds.status, "ok")))
          .orderBy(desc(schema.siteRebuilds.attemptedAt))
          .limit(1);
        const [lastAny] = await tx
          .select({ at: schema.siteRebuilds.attemptedAt })
          .from(schema.siteRebuilds)
          .where(eq(schema.siteRebuilds.tenantId, tenant))
          .orderBy(desc(schema.siteRebuilds.attemptedAt))
          .limit(1);
        const promos = await tx
          .select({ startsAt: schema.promotions.startsAt, endsAt: schema.promotions.endsAt })
          .from(schema.promotions)
          .where(and(eq(schema.promotions.tenantId, tenant), eq(schema.promotions.active, true)));
        const boundaries = promos.flatMap((p) => (p.endsAt ? [p.startsAt, p.endsAt] : [p.startsAt]));
        const decision = decideRebuild({
          lastChangeAt: change?.at ?? null,
          lastTriggerAt: lastOk?.at ?? this.startedAt,
          lastAttemptAt: lastAny?.at ?? null,
          boundaries,
          now,
          quietMs: this.env.SITE_DEPLOY_HOOK_QUIET_MS,
          minIntervalMs: this.env.SITE_DEPLOY_HOOK_MIN_INTERVAL_MS,
          retryMs: SITE_REBUILD_DEFAULTS.retryMs,
        });
        if (decision.action !== "trigger") return { decision };
        // claim the attempt inside the lock, then call Cloudflare after the commit
        const [attempt] = await tx
          .insert(schema.siteRebuilds)
          .values({ tenantId: tenant, reason: decision.reason, status: "fallo", error: "en_curso", attemptedAt: now })
          .returning({ id: schema.siteRebuilds.id });
        return { decision, attemptId: attempt?.id };
      });
      if (!claim) return { action: "locked" };
      if (claim.decision.action !== "trigger" || !claim.attemptId) return { action: claim.decision.action };

      const reason = claim.decision.reason;
      let status: "ok" | "fallo" = "fallo";
      let httpStatus: number | null = null;
      let error: string | null = null;
      try {
        const res = await post(this.env.SITE_DEPLOY_HOOK_URL as string, { method: "POST", signal: AbortSignal.timeout(15_000) });
        httpStatus = res.status;
        status = res.ok ? "ok" : "fallo";
        if (!res.ok) error = `http_${res.status}`;
      } catch (err) {
        error = err instanceof Error ? err.message.slice(0, 200) : "error";
      }
      await this.db
        .update(schema.siteRebuilds)
        .set({ status, httpStatus, error, updatedAt: new Date() })
        .where(eq(schema.siteRebuilds.id, claim.attemptId));
      // the hook URL is a secret: never logged
      if (status === "ok") this.log.info({ reason }, "public site rebuild requested");
      else this.log.warn({ reason, httpStatus, error }, "public site rebuild request failed; retried later");
      return { action: status === "ok" ? "triggered" : "failed", reason };
    } catch (err) {
      this.log.error({ err }, "site rebuild loop failed");
      return { action: "error" };
    } finally {
      this.running = false;
    }
  }
}
