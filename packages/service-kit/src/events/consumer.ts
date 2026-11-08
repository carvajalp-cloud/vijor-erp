import { Inject, Injectable, type OnModuleDestroy, Optional } from "@nestjs/common";
import { streamNameFor } from "@vijor/events";
import { eq } from "drizzle-orm";
import { JSONCodec, type ConsumerMessages, type JsMsg, type NatsConnection } from "nats";
import type { z } from "zod";

import type { Database, Tx } from "../db/database.js";
import { inbox } from "../db/schema.js";
import type { BaseEnv } from "../env.js";
import type { Logger } from "../logger.js";
import { MetricsRegistry } from "../metrics/metrics.js";
import { DB, ENV, LOGGER, NATS } from "../tokens.js";

import { CONSUMER_MAX_DELIVER, ensureConsumer } from "./nats.js";

type EventDef = { subject: string; producer: string; schema: z.ZodTypeAny };
type HandleOutcome = "ok" | "retry" | "dead_letter";

/** Phase 7 (CONTRACT 4.4): counter of handled deliveries per durable and outcome. */
export const EVENTS_HANDLED_METRIC = "vijor_events_handled_total";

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
  private readonly handled: (labels?: Record<string, string>, by?: number) => void;

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(NATS) private readonly nats: NatsConnection,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(ENV) private readonly env: BaseEnv,
    @Optional() @Inject(MetricsRegistry) metrics?: MetricsRegistry,
  ) {
    this.handled = metrics
      ? metrics.counter(EVENTS_HANDLED_METRIC, "Event deliveries handled by the durable consumers of this service, by outcome (ok, retry, dead_letter).")
      : () => undefined;
  }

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
      void this.loop(messages, stream, durable);
      this.log.info({ stream, durable, subjects }, "event consumer started");
    }
  }

  async onModuleDestroy() {
    await Promise.all(this.loops.map((m) => m.close()));
  }

  private async loop(messages: ConsumerMessages, stream: string, durable: string): Promise<void> {
    try {
      for await (const m of messages) {
        const outcome = await this.handle(m);
        this.handled({ durable, outcome });
      }
    } catch (err) {
      if (!this.nats.isClosed()) this.log.error({ err, stream }, "event consumer loop ended unexpectedly");
    }
  }

  private async handle(m: JsMsg): Promise<HandleOutcome> {
    const reg = this.registrations.get(m.subject);
    if (!reg) {
      m.ack(); // filtered subjects only; anything else is noise
      return "ok";
    }
    const delivery = m.info.redeliveryCount + 1;
    let raw: unknown;
    try {
      raw = this.codec.decode(m.data);
    } catch (err) {
      await this.deadLetter(m, "undecodable", err);
      return "dead_letter";
    }
    const parsed = reg.def.schema.safeParse(raw);
    if (!parsed.success) {
      await this.deadLetter(m, "schema", parsed.error);
      return "dead_letter";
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
      return "ok";
    } catch (err) {
      if (delivery >= CONSUMER_MAX_DELIVER) {
        await this.deadLetter(m, "handler", err);
        return "dead_letter";
      }
      this.log.warn({ err, subject: m.subject, delivery }, "event handler failed; redelivery scheduled");
      m.nak(Math.min(60_000, 1_000 * 2 ** delivery));
      return "retry";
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
