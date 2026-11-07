import { Inject, Injectable } from "@nestjs/common";
import type { CotizacionAceptada, PayloadOf, UsuariosActualizados, VisitaCheckout, VisitaExtraAnulada } from "@vijor/events";
import { and, eq, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { periodOf } from "../domain/time.js";
import * as schema from "../infrastructure/db/index.js";

import { SettingsService } from "./settings.service.js";
import type { EventMeta, FactTx } from "./support.js";

/**
 * Usage ledgers (F6.1, F6.2): counted users per support component and period, and extra visits
 * (accepted + checked out + not voided → billable at the accepted price, §17 H9).
 */
@Injectable()
export class UsageService {
  constructor(@Inject(SettingsService) private readonly settings: SettingsService) {}

  /** F6.1: `clientes.usuarios.actualizados` → `usage_user_counts` (a newer count replaces the stored one). */
  async onUsersUpdated(tx: FactTx, p: PayloadOf<typeof UsuariosActualizados>, meta: EventMeta): Promise<boolean> {
    if (await this.settings.beforeCutover(tx, meta)) return false;
    const [c] = await tx
      .select()
      .from(schema.subscriptionComponents)
      .where(and(eq(schema.subscriptionComponents.contractId, p.contractId), eq(schema.subscriptionComponents.kind, "soporte")));
    if (!c) return false;
    const at = new Date(meta.occurredAt);
    await tx
      .insert(schema.usageUserCounts)
      .values({ id: uuidv7(), componentId: c.id, period: p.period, counted: p.users, contractedUsers: p.contractedUsers, lastEventAt: at, createdBy: "system", updatedBy: "system" })
      .onConflictDoUpdate({
        target: [schema.usageUserCounts.componentId, schema.usageUserCounts.period],
        set: { counted: p.users, contractedUsers: p.contractedUsers, lastEventAt: at, updatedAt: new Date() },
        setWhere: sql`${schema.usageUserCounts.lastEventAt} <= ${at}`,
      });
    return true;
  }

  /** F6.2 accept: only `kind "visita_extra"` with `extraVisit`; the accepted pre-ITBMS price is stored (§17 H9). */
  async onQuoteAccepted(tx: FactTx, p: PayloadOf<typeof CotizacionAceptada>, meta: EventMeta): Promise<boolean> {
    if (p.kind !== "visita_extra" || !p.extraVisit) return false;
    if (await this.settings.beforeCutover(tx, meta)) return false;
    const ev = p.extraVisit;
    const acceptedAt = new Date(p.acceptedAt);
    const unitPrice = ev.unitPrice?.amount ?? null;
    await tx
      .insert(schema.extraVisits)
      .values({
        visitId: ev.visitId,
        accountId: p.accountId ?? ev.accountId,
        quoteId: p.quoteId,
        ticketNumber: ev.ticketNumber ?? null,
        acceptedAt,
        unitPrice,
        createdBy: "system",
        updatedBy: "system",
      })
      .onConflictDoUpdate({
        target: schema.extraVisits.visitId,
        set: {
          quoteId: p.quoteId,
          acceptedAt,
          ...(ev.ticketNumber ? { ticketNumber: ev.ticketNumber } : {}),
          ...(unitPrice ? { unitPrice } : {}),
          updatedAt: new Date(),
        },
      });
    return true;
  }

  /** F6.2 checkout: only `billableExtra: true`; period = Panamá month of the checkout. */
  async onVisitCheckout(tx: FactTx, p: PayloadOf<typeof VisitaCheckout>, meta: EventMeta): Promise<boolean> {
    if (!p.billableExtra || !p.accountId) return false;
    if (await this.settings.beforeCutover(tx, meta)) return false;
    const at = new Date(p.at);
    const period = p.period ?? periodOf(at);
    await tx
      .insert(schema.extraVisits)
      .values({ visitId: p.visitId, accountId: p.accountId, contractId: p.contractId ?? null, checkedOutAt: at, billableExtra: true, period, createdBy: "system", updatedBy: "system" })
      .onConflictDoUpdate({
        target: schema.extraVisits.visitId,
        set: { checkedOutAt: at, billableExtra: true, period, ...(p.contractId ? { contractId: p.contractId } : {}), updatedAt: new Date() },
      });
    return true;
  }

  /** F6.2 void: `mesa.visita_extra.anulada` → never billed. */
  async onExtraVoided(tx: FactTx, p: PayloadOf<typeof VisitaExtraAnulada>, meta: EventMeta): Promise<boolean> {
    if (await this.settings.beforeCutover(tx, meta)) return false;
    const at = new Date(p.at);
    await tx
      .insert(schema.extraVisits)
      .values({
        visitId: p.visitId,
        accountId: p.accountId,
        quoteId: p.quoteId ?? null,
        ticketNumber: p.ticketNumber ?? null,
        voidedAt: at,
        voidReason: p.reason,
        createdBy: "system",
        updatedBy: "system",
      })
      .onConflictDoUpdate({ target: schema.extraVisits.visitId, set: { voidedAt: at, voidReason: p.reason, updatedAt: new Date() } });
    return true;
  }
}
