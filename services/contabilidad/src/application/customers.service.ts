import { Inject, Injectable } from "@nestjs/common";
import { ENV } from "@vijor/service-kit";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";

import * as schema from "../infrastructure/db/index.js";

import type { ContaConn, ContaEnv, ContaTx, EventMeta } from "./support.js";

/**
 * D1 / §18.2: only the account-level fields of `clientes.cuenta.creada|actualizada`. `cuenta.creada.contacts` may carry
 * Keycloak temporary passwords: the payload is picked through this schema before anything is logged or stored, and the
 * contacts are never read.
 */
export const accountPickSchema = z.object({
  accountId: z.string().uuid(),
  company: z.string().min(1),
  ruc: z.string().min(1).optional(),
  dv: z.string().min(1).optional(),
});
export type AccountPick = z.infer<typeof accountPickSchema>;

export function pickAccount(payload: unknown): AccountPick {
  const p = payload as Record<string, unknown>;
  return accountPickSchema.parse({ accountId: p["accountId"], company: p["company"], ruc: p["ruc"], dv: p["dv"] });
}

/** The third party of a document: company from the event, RUC/DV from `customer_rm` when known. */
export interface ThirdParty {
  accountId: string;
  ruc: string | null;
  dv: string | null;
  company: string | null;
}

@Injectable()
export class CustomersService {
  constructor(@Inject(ENV) private readonly env: ContaEnv) {}

  /** Upsert with the `last_event_at` guard: an older snapshot never overwrites a newer one. */
  async upsert(tx: ContaTx, payload: unknown, meta: EventMeta): Promise<void> {
    const a = pickAccount(payload);
    const at = new Date(meta.occurredAt);
    await tx
      .insert(schema.customerRm)
      .values({ accountId: a.accountId, company: a.company, ruc: a.ruc ?? null, dv: a.dv ?? null, lastEventAt: at, tenantId: this.env.TENANT_ID })
      .onConflictDoUpdate({
        target: schema.customerRm.accountId,
        set: { company: a.company, ruc: a.ruc ?? null, dv: a.dv ?? null, lastEventAt: at, updatedAt: new Date() },
        setWhere: sql`${schema.customerRm.lastEventAt} <= ${at.toISOString()}`,
      });
  }

  async find(conn: ContaConn, accountId: string): Promise<ThirdParty | null> {
    const [row] = await conn
      .select()
      .from(schema.customerRm)
      .where(and(eq(schema.customerRm.tenantId, this.env.TENANT_ID), eq(schema.customerRm.accountId, accountId)));
    return row ? { accountId, ruc: row.ruc, dv: row.dv, company: row.company } : null;
  }
}
