import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { eq, isNull } from "drizzle-orm";
import { JSONCodec, type NatsConnection } from "nats";
import { v7 as uuidv7 } from "uuid";
import type { z } from "zod";

import type { Database, Writable } from "../db/database.js";
import { outbox } from "../db/schema.js";
import type { BaseEnv } from "../env.js";
import type { Logger } from "../logger.js";
import { DB, ENV, LOGGER, NATS } from "../tokens.js";

type EventDef = {
  type: string;
  version: number;
  subject: string;
  producer: string;
  schema: z.ZodTypeAny;
  payload: z.ZodTypeAny;
};

export interface EnqueueOptions {
  correlationId?: string;
  causationId?: string;
  actor?: { kind: "user" | "system" | "webhook"; id?: string };
  occurredAt?: Date;
}

/**
 * Builds a validated envelope. Pure; exported for tests and for producers that
 * need the id before committing (e.g. to return it to the caller).
 */
export function buildEnvelope<D extends EventDef>(
  def: D,
  payload: z.infer<D["payload"]>,
  tenantId: string,
  opts: EnqueueOptions = {},
): z.infer<D["schema"]> {
  const envelope = {
    id: uuidv7(),
    type: def.type,
    version: def.version,
    occurredAt: (opts.occurredAt ?? new Date()).toISOString(),
    tenantId,
    producer: def.producer,
    correlationId: opts.correlationId ?? uuidv7(),
    ...(opts.causationId ? { causationId: opts.causationId } : {}),
    ...(opts.actor ? { actor: opts.actor } : {}),
    payload,
  };
  return def.schema.parse(envelope) as z.infer<D["schema"]>;
}

/** Writes events to the outbox INSIDE the caller's transaction (ADR-0004). */
@Injectable()
export class OutboxWriter {
  constructor(@Inject(ENV) private readonly env: BaseEnv) {}

  async enqueue<D extends EventDef>(
    tx: Writable,
    def: D,
    payload: z.infer<D["payload"]>,
    opts: EnqueueOptions = {},
  ): Promise<{ id: string; correlationId: string }> {
    const envelope = buildEnvelope(def, payload, this.env.TENANT_ID, opts) as {
      id: string;
      occurredAt: string;
      tenantId: string;
      correlationId: string;
      causationId?: string;
    };
    await tx.insert(outbox).values({
      id: envelope.id,
      subject: def.subject,
      type: def.type,
      version: def.version,
      occurredAt: new Date(envelope.occurredAt),
      tenantId: envelope.tenantId,
      correlationId: envelope.correlationId,
      causationId: envelope.causationId ?? null,
      envelope,
    });
    return { id: envelope.id, correlationId: envelope.correlationId };
  }
}

/**
 * Publishes outbox rows to JetStream. `FOR UPDATE SKIP LOCKED` lets several
 * replicas relay concurrently; `msgID = event id` makes a crash between publish
 * and commit harmless (JetStream de-duplicates for 2 minutes, the inbox forever).
 */
@Injectable()
export class OutboxRelay implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | undefined;
  private running = false;
  private stopped = false;
  private readonly codec = JSONCodec();

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(NATS) private readonly nats: NatsConnection,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(ENV) private readonly env: BaseEnv,
  ) {}

  onModuleInit() {
    if (this.env.ENV_NAME === "test") return;
    this.timer = setInterval(() => void this.tick(), 500);
    this.timer.unref();
  }

  async onModuleDestroy() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    while (this.running) await new Promise((r) => setTimeout(r, 50));
  }

  /** One pass; returns how many events were published. Public for tests and the demo. */
  async tick(): Promise<number> {
    if (this.running || this.stopped) return 0;
    this.running = true;
    let published = 0;
    try {
      const js = this.nats.jetstream();
      await this.db.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(outbox)
          .where(isNull(outbox.publishedAt))
          .orderBy(outbox.occurredAt)
          .limit(50)
          .for("update", { skipLocked: true });
        for (const row of rows) {
          try {
            await js.publish(row.subject, this.codec.encode(row.envelope), { msgID: row.id });
            await tx.update(outbox).set({ publishedAt: new Date() }).where(eq(outbox.id, row.id));
            published++;
          } catch (err) {
            await tx
              .update(outbox)
              .set({ attempts: row.attempts + 1, lastError: err instanceof Error ? err.message : String(err) })
              .where(eq(outbox.id, row.id));
            this.log.warn({ err, subject: row.subject, id: row.id }, "outbox publish failed; will retry");
          }
        }
      });
    } catch (err) {
      this.log.error({ err }, "outbox relay tick failed");
    } finally {
      this.running = false;
    }
    return published;
  }
}
