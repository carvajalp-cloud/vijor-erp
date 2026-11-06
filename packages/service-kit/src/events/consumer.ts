import { Inject, Injectable, type OnModuleDestroy } from "@nestjs/common";
import { streamNameFor } from "@vijor/events";
import { eq } from "drizzle-orm";
import { JSONCodec, type ConsumerMessages, type JsMsg, type NatsConnection } from "nats";
import type { z } from "zod";

import type { Database, Tx } from "../db/database.js";
import { inbox } from "../db/schema.js";
import type { BaseEnv } from "../env.js";
import type { Logger } from "../logger.js";
import { DB, ENV, LOGGER, NATS } from "../tokens.js";

import { CONSUMER_MAX_DELIVER, ensureConsumer } from "./nats.js";

type EventDef = { subject: string; producer: string; schema: z.ZodTypeAny };

export interface HandlerContext {
  tx: Tx;
  log: Logger;
  /** JetStream delivery count (1 on first delivery). */
  delivery: number;
}
export type EventHandler<D extends EventDef> = (event: z.infer<D["schema"]>, ctx: HandlerContext) => Promise<void>;

interface Registration {
  def: EventDef;
  handler: EventHandler<EventDef>;
}

/**
 * Register handlers in `onModuleInit` of a provider:
 *   this.bus.subscribe(VentasEvents.ContratoFirmado, async (event, { tx }) => { ... });
 * `start()` is called by the bootstrap after the Nest app is listening, so a
 * service becomes healthy before it starts pulling from its streams.
 *
 * Idempotency (ADR-0004): the event id is inserted into `inbox` in the same
 * transaction as the handler's writes; a duplicate delivery is acked and skipped.
 */
@Injectable()
export class EventBus implements OnModuleDestroy {
  private readonly registrations = new Map<string, Registration>();
  private readonly loops: ConsumerMessages[] = [];
  private readonly codec = JSONCodec();
  private started = false;

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(NATS) private readonly nats: NatsConnection,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(ENV) private readonly env: BaseEnv,
  ) {}

  subscribe<D extends EventDef>(def: D, handler: EventHandler<D>): void {
    if (this.started) throw new Error(`subscribe(${def.subject}) after start()`);
    this.registrations.set(def.subject, { def, handler: handler as EventHandler<EventDef> });
  }

  get subjects(): string[] {
    return [...this.registrations.keys()];
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    const byStream = new Map<string, string[]>();
    for (const { def } of this.registrations.values()) {
      const stream = streamNameFor(def.producer);
      byStream.set(stream, [...(byStream.get(stream) ?? []), def.subject]);
    }
    const jsm = await this.nats.jetstreamManager();
    const js = this.nats.jetstream();
    for (const [stream, subjects] of byStream) {
      const durable = `${this.env.SERVICE_NAME}-on-${stream.replace(/^VIJOR_/, "").toLowerCase()}`;
      await ensureConsumer(jsm, stream, durable, subjects, this.log);
      const consumer = await js.consumers.get(stream, durable);
      const messages = await consumer.consume({ max_messages: 20 });
      this.loops.push(messages);
      void this.loop(messages, stream);
      this.log.info({ stream, durable, subjects }, "event consumer started");
    }
  }

  async onModuleDestroy() {
    await Promise.all(this.loops.map((m) => m.close()));
  }

  private async loop(messages: ConsumerMessages, stream: string): Promise<void> {
    try {
      for await (const m of messages) await this.handle(m);
    } catch (err) {
      if (!this.nats.isClosed()) this.log.error({ err, stream }, "event consumer loop ended unexpectedly");
    }
  }

  private async handle(m: JsMsg): Promise<void> {
    const reg = this.registrations.get(m.subject);
    if (!reg) {
      m.ack(); // filtered subjects only; anything else is noise
      return;
    }
    const delivery = m.info.redeliveryCount + 1;
    let raw: unknown;
    try {
      raw = this.codec.decode(m.data);
    } catch (err) {
      await this.deadLetter(m, "undecodable", err);
      return;
    }
    const parsed = reg.def.schema.safeParse(raw);
    if (!parsed.success) {
      await this.deadLetter(m, "schema", parsed.error);
      return;
    }
    const event = parsed.data as { id: string; subject?: string };
    try {
      await this.db.transaction(async (tx) => {
        const claimed = await tx
          .insert(inbox)
          .values({ eventId: event.id, subject: m.subject })
          .onConflictDoNothing()
          .returning({ eventId: inbox.eventId });
        if (claimed.length === 0) {
          this.log.debug({ id: event.id, subject: m.subject }, "duplicate event skipped");
          return;
        }
        await reg.handler(parsed.data, { tx, log: this.log.child({ subject: m.subject, eventId: event.id }), delivery });
        await tx.update(inbox).set({ processedAt: new Date() }).where(eq(inbox.eventId, event.id));
      });
      m.ack();
    } catch (err) {
      if (delivery >= CONSUMER_MAX_DELIVER) {
        await this.deadLetter(m, "handler", err);
      } else {
        this.log.warn({ err, subject: m.subject, delivery }, "event handler failed; redelivery scheduled");
        m.nak(Math.min(60_000, 1_000 * 2 ** delivery));
      }
    }
  }

  private async deadLetter(m: JsMsg, reason: string, err: unknown): Promise<void> {
    const subject = `dlq.${this.env.SERVICE_NAME}`;
    try {
      await this.nats.jetstream().publish(
        subject,
        this.codec.encode({ reason, error: err instanceof Error ? err.message : String(err), subject: m.subject, data: m.string() }),
      );
    } catch (dlqErr) {
      this.log.error({ dlqErr, subject: m.subject }, "could not write to the dead-letter stream");
    }
    this.log.error({ reason, err, subject: m.subject }, "event sent to dead-letter");
    m.term();
  }
}
