import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { DB, ENV, LOGGER, type Logger } from "@vijor/service-kit";
import { and, asc, eq } from "drizzle-orm";

import * as schema from "../infrastructure/db/index.js";

import { PostingService } from "./posting.service.js";
import type { ContaDb, ContaEnv } from "./support.js";

const MAX_PER_TICK = 50;

/**
 * §11 retry loop (`ACCOUNTING_RETRY_MS`, in-process; correctness never depends on Redis): pending documents re-posted,
 * each in its own transaction with `FOR UPDATE SKIP LOCKED`. `ENV_NAME=test` starts no loop (tests call `retryPending`).
 */
@Injectable()
export class RetryService implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(
    @Inject(DB) private readonly db: ContaDb,
    @Inject(ENV) private readonly env: ContaEnv,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(PostingService) private readonly posting: PostingService,
  ) {}

  onModuleInit(): void {
    if (this.env.ENV_NAME === "test") return;
    this.timer = setInterval(() => void this.tick(), this.env.ACCOUNTING_RETRY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    try {
      await this.retryPending();
    } catch (err) {
      this.log.error({ err }, "accounting retry tick failed");
    }
  }

  /** One pass over at most 50 pending documents; returns how many were posted. */
  async retryPending(now = new Date()): Promise<{ attempted: number; posted: number }> {
    // a caller (PUT /roles) waits for a running tick instead of skipping: its mapping change must be retried
    while (this.running) await new Promise((r) => setTimeout(r, 50));
    this.running = true;
    try {
      const ids = await this.db
        .select({ id: schema.sourceDocuments.id })
        .from(schema.sourceDocuments)
        .where(and(eq(schema.sourceDocuments.tenantId, this.env.TENANT_ID), eq(schema.sourceDocuments.status, "pendiente")))
        .orderBy(asc(schema.sourceDocuments.documentAt))
        .limit(MAX_PER_TICK);
      let attempted = 0;
      let posted = 0;
      for (const { id } of ids) {
        try {
          const status = await this.db.transaction(async (tx) => {
            const [row] = await tx
              .select()
              .from(schema.sourceDocuments)
              .where(and(eq(schema.sourceDocuments.id, id), eq(schema.sourceDocuments.status, "pendiente")))
              .for("update", { skipLocked: true });
            if (!row) return null;
            return this.posting.process(tx, row, now);
          });
          if (status !== null) attempted++;
          if (status === "contabilizado") posted++;
        } catch (err) {
          this.log.warn({ err, id }, "pending document retry failed");
        }
      }
      if (posted > 0) this.log.info({ attempted, posted }, "pending documents posted");
      return { attempted, posted };
    } finally {
      this.running = false;
    }
  }
}
