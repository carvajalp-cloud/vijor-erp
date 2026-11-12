import { Inject, Injectable } from "@nestjs/common";
import { LOGGER, type Logger, NATS } from "@vijor/service-kit";

/**
 * The producers whose streams reportes reads (§3.7); the first four feed the report (D21). Phase 8 (CONTRACT §4.3):
 * `integraciones` (NetOps report link, remote accesses) replaces the retired `monitoreo`.
 */
export const LAG_PRODUCERS = ["clientes", "mesa", "integraciones", "facturacion", "notificaciones"] as const;
export const DATA_PRODUCERS = ["clientes", "mesa", "integraciones", "facturacion"] as const;
export type LagProducer = (typeof LAG_PRODUCERS)[number];
export type DataProducer = (typeof DATA_PRODUCERS)[number];

export const durableOf = (producer: string) => `reportes-on-${producer}`;
export const streamOf = (producer: string) => `VIJOR_${producer.toUpperCase()}`;

/** The slice of the NATS JetStream manager this service reads (typed locally: no new dependency, D25). */
interface JsmLike {
  consumers: { info(stream: string, durable: string): Promise<{ num_pending: number; num_ack_pending: number }> };
  streams: { info(stream: string): Promise<{ state: { first_ts?: string | undefined; messages?: number | undefined } }> };
}
interface NatsLike {
  jetstreamManager(): Promise<JsmLike>;
}

/** §19 minor 6: lag = not yet delivered + delivered but not acknowledged. Pure. */
export function consumerLag(info: { num_pending: number; num_ack_pending: number }): number {
  return info.num_pending + info.num_ack_pending;
}

/**
 * JetStream lag of reportes' durables (freshness, D21; `/status.lag`) and the oldest event each producer stream still
 * holds (`/status.oldestEventAt`, §19 M1). Read through the kit's NATS connection; a failure gives null, never throws.
 */
@Injectable()
export class LagService {
  constructor(
    @Inject(NATS) private readonly nats: NatsLike,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  private async jsm(): Promise<JsmLike | null> {
    try {
      return await this.nats.jetstreamManager();
    } catch (err) {
      this.log.warn({ err }, "jetstream manager unavailable");
      return null;
    }
  }

  async lag(producers: readonly LagProducer[] = LAG_PRODUCERS): Promise<Record<string, number | null>> {
    const jsm = await this.jsm();
    const out: Record<string, number | null> = {};
    for (const p of producers) {
      try {
        out[p] = jsm ? consumerLag(await jsm.consumers.info(streamOf(p), durableOf(p))) : null;
      } catch {
        out[p] = null; // durable not created yet (first boot) or NATS down
      }
    }
    return out;
  }

  /**
   * Freshness input of the sweep: the summed lag of the four data durables; null when it cannot be read (the sweep then
   * generates: an unreadable lag must never block the report forever).
   */
  async dataLag(): Promise<number | null> {
    const l = await this.lag(DATA_PRODUCERS);
    const values = Object.values(l);
    if (values.some((v) => v === null)) return null;
    return values.reduce<number>((a, v) => a + (v ?? 0), 0);
  }

  async oldestEventAt(): Promise<Record<string, string | null>> {
    const jsm = await this.jsm();
    const out: Record<string, string | null> = {};
    for (const p of DATA_PRODUCERS) {
      try {
        const info = jsm ? await jsm.streams.info(streamOf(p)) : null;
        const first = info?.state.first_ts;
        out[p] = info && (info.state.messages ?? 1) > 0 && first && !first.startsWith("0001-") ? new Date(first).toISOString() : null;
      } catch {
        out[p] = null;
      }
    }
    return out;
  }
}
