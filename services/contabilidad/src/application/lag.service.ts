import { Inject, Injectable } from "@nestjs/common";
import { LOGGER, type Logger, NATS } from "@vijor/service-kit";

/** The producers whose streams contabilidad reads (CONTRACT §3.7), in `/status.lag` order. */
export const LAG_PRODUCERS = ["facturacion", "clientes"] as const;
export type LagProducer = (typeof LAG_PRODUCERS)[number];

export const durableOf = (producer: string) => `contabilidad-on-${producer}`;
export const streamOf = (producer: string) => `VIJOR_${producer.toUpperCase()}`;

/** The slice of the NATS JetStream manager this service reads (typed locally: no new dependency). */
interface JsmLike {
  consumers: { info(stream: string, durable: string): Promise<{ num_pending: number; num_ack_pending: number }> };
}
interface NatsLike {
  jetstreamManager(): Promise<JsmLike>;
}

/** lag = not yet delivered + delivered but not acknowledged (reportes' pattern). Pure. */
export function consumerLag(info: { num_pending: number; num_ack_pending: number }): number {
  return info.num_pending + info.num_ack_pending;
}

/**
 * JetStream lag of contabilidad's durables (copy of reportes' `lag.service.ts`): `/status.lag` and the close rule D10 (c).
 * A failure gives null, never throws.
 */
@Injectable()
export class LagService {
  constructor(
    @Inject(NATS) private readonly nats: NatsLike,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  async lag(producers: readonly LagProducer[] = LAG_PRODUCERS): Promise<Record<LagProducer, number | null>> {
    let jsm: JsmLike | null = null;
    try {
      jsm = await this.nats.jetstreamManager();
    } catch (err) {
      this.log.warn({ err }, "jetstream manager unavailable");
    }
    const out: Record<LagProducer, number | null> = { facturacion: null, clientes: null };
    for (const p of producers) {
      try {
        out[p] = jsm ? consumerLag(await jsm.consumers.info(streamOf(p), durableOf(p))) : null;
      } catch {
        out[p] = null; // durable not created yet (first boot) or NATS down
      }
    }
    return out;
  }

  /** D10 (c): lag of `contabilidad-on-facturacion`; null when it cannot be read (the close then refuses). */
  async facturacionLag(): Promise<number | null> {
    return (await this.lag(["facturacion"])).facturacion;
  }
}
