import { Inject, Injectable } from "@nestjs/common";
import { PromocionActualizada, PromocionAgotada } from "@vijor/events";
import { DB, type Database, LOGGER, type Logger, OutboxWriter, type Tx } from "@vijor/service-kit";
import { eq } from "drizzle-orm";

import { promotionAvailable } from "../domain/pricing.js";
import * as schema from "../infrastructure/db/index.js";

type Db = Database<typeof schema>;
export type CatalogoTx = Tx<typeof schema>;

@Injectable()
export class PromotionsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  list() {
    return this.db.query.promotions.findMany({ where: eq(schema.promotions.active, true) });
  }

  /**
   * `ventas.promocion.consumida`: a contract was signed with the promotion. The
   * counter moves here only (data-model.md); reaching the cap publishes `agotada`
   * so the site shows the fallback price.
   */
  async consume(tx: CatalogoTx, promoCode: string, contractId: string, now = new Date()): Promise<void> {
    const [promo] = await tx.select().from(schema.promotions).where(eq(schema.promotions.code, promoCode)).for("update");
    if (!promo) {
      this.log.warn({ promoCode, contractId }, "promotion consumed but unknown");
      return;
    }
    const wasAvailable = promotionAvailable({ ...promo, startsAt: promo.startsAt, endsAt: promo.endsAt }, now);
    const [updated] = await tx
      .update(schema.promotions)
      .set({ used: promo.used + 1, updatedAt: now, updatedBy: "ventas" })
      .where(eq(schema.promotions.id, promo.id))
      .returning();
    const u = updated!;
    await this.outbox.enqueue(tx, PromocionActualizada, {
      promoCode: u.code,
      kind: u.kind,
      cap: u.cap,
      used: u.used,
      startsAt: u.startsAt.toISOString(),
      endsAt: u.endsAt?.toISOString() ?? null,
      active: u.active,
      fallbackPrice: { amount: Number(u.fallbackPrice).toFixed(2), currency: "USD" },
    });
    if (wasAvailable && u.used >= u.cap) {
      await this.outbox.enqueue(tx, PromocionAgotada, { promoCode: u.code, exhaustedAt: now.toISOString(), fallbackPrice: { amount: Number(u.fallbackPrice).toFixed(2), currency: "USD" } });
      this.log.info({ promoCode }, "promotion exhausted");
    }
  }
}
