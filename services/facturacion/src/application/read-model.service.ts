import { Injectable } from "@nestjs/common";
import type { CuentaActualizada, CuentaCreada, PayloadOf, ReglaDescuentoActualizada } from "@vijor/events";
import { sql } from "drizzle-orm";

import * as schema from "../infrastructure/db/index.js";

import type { EventMeta, FactTx } from "./support.js";

/**
 * Read models (§3.4, P19): `account_rm` from clientes and the informational `discount_rule_rm` from catalogo.
 * Always applied (no cutover), guarded by `last_event_at` so order and redelivery do not matter.
 */
@Injectable()
export class ReadModelService {
  async applyAccountCreated(tx: FactTx, p: PayloadOf<typeof CuentaCreada>, meta: EventMeta): Promise<void> {
    await this.upsertAccount(tx, { ...p, status: "activo" }, meta);
  }

  async applyAccountUpdated(tx: FactTx, p: PayloadOf<typeof CuentaActualizada>, meta: EventMeta): Promise<void> {
    await this.upsertAccount(tx, p, meta);
  }

  private async upsertAccount(
    tx: FactTx,
    p: { accountId: string; company: string; ruc: string; dv: string; billingEmail: string; whatsapp: string; status: "activo" | "suspendido" | "cancelado" },
    meta: EventMeta,
  ): Promise<void> {
    const at = new Date(meta.occurredAt);
    const row = { accountId: p.accountId, company: p.company, ruc: p.ruc, dv: p.dv, billingEmail: p.billingEmail, whatsapp: p.whatsapp, status: p.status, lastEventAt: at };
    await tx
      .insert(schema.accountRm)
      .values(row)
      .onConflictDoUpdate({
        target: schema.accountRm.accountId,
        set: { company: p.company, ruc: p.ruc, dv: p.dv, billingEmail: p.billingEmail, whatsapp: p.whatsapp, status: p.status, lastEventAt: at, updatedAt: new Date() },
        setWhere: sql`${schema.accountRm.lastEventAt} <= ${at}`,
      });
  }

  async applyDiscountRule(tx: FactTx, p: PayloadOf<typeof ReglaDescuentoActualizada>, meta: EventMeta): Promise<void> {
    const at = new Date(meta.occurredAt);
    await tx
      .insert(schema.discountRuleRm)
      .values({ code: p.ruleCode, kind: p.kind, percent: p.percent, capPercent: p.capPercent, active: p.active, lastEventAt: at })
      .onConflictDoUpdate({
        target: schema.discountRuleRm.code,
        set: { kind: p.kind, percent: p.percent, capPercent: p.capPercent, active: p.active, lastEventAt: at, updatedAt: new Date() },
        setWhere: sql`${schema.discountRuleRm.lastEventAt} <= ${at}`,
      });
  }
}
