import { Inject, Injectable } from "@nestjs/common";
import { type AuthUser, DB } from "@vijor/service-kit";
import { and, desc, eq, inArray } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { carrierCreditAmount } from "../domain/early-termination.js";
import * as schema from "../infrastructure/db/index.js";

import { resoldLinksOf } from "./link-termination.js";
import { termsOfRow } from "./subscriptions.service.js";
import { type FactDb, fail, m } from "./support.js";

export interface CarrierCreditBody {
  site: string;
  /** What the carrier recognized to Vijor for this site's link failures. */
  amount: string;
  /** The carrier's credit note, claim or ticket number. */
  reference: string;
  /** Panamá date the carrier recognized it (AAAA-MM-DD). */
  recognizedOn: string;
}

/**
 * A2 «Créditos del operador»: a credit the carrier actually recognized is passed to the customer on the account's next
 * invoice (negative `conecta` line `credito_operador`, posted by contabilidad as «Otros descuentos»), at most the site's
 * monthly link fee; Vijor gives no credits of its own for the link.
 */
@Injectable()
export class CarrierCreditsService {
  constructor(@Inject(DB) private readonly db: FactDb) {}

  async register(accountId: string, body: CarrierCreditBody, user: AuthUser | undefined) {
    const subs = await this.db
      .select()
      .from(schema.subscriptions)
      .where(and(eq(schema.subscriptions.accountId, accountId), inArray(schema.subscriptions.status, ["activa", "terminada"])))
      .orderBy(desc(schema.subscriptions.startAt));
    const comps = subs.length
      ? await this.db
          .select()
          .from(schema.subscriptionComponents)
          .where(and(inArray(schema.subscriptionComponents.subscriptionId, subs.map((s) => s.id)), eq(schema.subscriptionComponents.kind, "internet")))
      : [];
    for (const s of subs) {
      for (const c of comps.filter((x) => x.subscriptionId === s.id)) {
        const link = resoldLinksOf(termsOfRow(s), c).find((l) => l.site === body.site);
        if (!link) continue;
        const by = user?.sub ?? "system";
        const amount = carrierCreditAmount(body.amount, link.price);
        const [row] = await this.db
          .insert(schema.carrierCredits)
          .values({
            id: uuidv7(),
            accountId,
            subscriptionId: s.id,
            componentId: c.id,
            site: body.site,
            recognizedAmount: body.amount,
            amount,
            reference: body.reference,
            recognizedOn: body.recognizedOn,
            createdBy: by,
            updatedBy: by,
          })
          .onConflictDoNothing()
          .returning();
        if (!row) throw fail.conflict("credito_duplicado");
        return this.view(row);
      }
    }
    throw fail.badRequest("sede_sin_enlace");
  }

  async list(accountId: string) {
    const rows = await this.db.select().from(schema.carrierCredits).where(eq(schema.carrierCredits.accountId, accountId)).orderBy(desc(schema.carrierCredits.createdAt));
    return rows.map((r) => this.view(r));
  }

  private view(r: typeof schema.carrierCredits.$inferSelect) {
    return {
      id: r.id,
      site: r.site,
      recognizedAmount: m(r.recognizedAmount),
      amount: m(r.amount),
      capped: m(r.recognizedAmount) !== m(r.amount),
      reference: r.reference,
      recognizedOn: r.recognizedOn,
      status: r.status,
      invoiceLineId: r.invoiceLineId,
      createdAt: r.createdAt.toISOString(),
      createdBy: r.createdBy,
    };
  }
}
