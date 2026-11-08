import { Inject, Injectable } from "@nestjs/common";
import { DB, ENV } from "@vijor/service-kit";
import { and, asc, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import * as schema from "../infrastructure/db/index.js";

import { type MerDb, type MerEnv, type MerTx, newToken } from "./support.js";

export type ContactPointRow = typeof schema.contactPoints.$inferSelect;
export type Channel = "whatsapp" | "email";

export interface ContactPointInput {
  channel: Channel;
  /** already normalized: WhatsApp digits or lower-case e-mail */
  address: string;
  leadId?: string | null | undefined;
  accountId?: string | null | undefined;
  name?: string | null | undefined;
  company?: string | null | undefined;
}

const escapeLike = (s: string) => s.replace(/[%_\\]/g, (c) => `\\${c}`);

/**
 * Contact points (CONTRACT D17, §7.2): one row per channel + normalized address, with its consent status and the
 * public preferences token (48 hex, `randomBytes(24)`, unique index). The newest lead and account that use an address
 * are linked to it (a person keeps one `person_key` across channels); the status is never reset by an upsert.
 */
@Injectable()
export class ContactPointsService {
  constructor(
    @Inject(DB) private readonly db: MerDb,
    @Inject(ENV) private readonly env: MerEnv,
  ) {}

  async upsert(tx: MerTx | MerDb, input: ContactPointInput): Promise<ContactPointRow> {
    const cp = schema.contactPoints;
    const set = {
      updatedAt: new Date(),
      ...(input.leadId ? { leadId: input.leadId } : {}),
      ...(input.accountId ? { accountId: input.accountId } : {}),
      ...(input.name ? { name: sql`coalesce(${cp.name}, ${input.name})` } : {}),
      ...(input.company ? { company: input.company } : {}),
    };
    const [row] = await tx
      .insert(cp)
      .values({
        id: uuidv7(),
        tenantId: this.env.TENANT_ID,
        channel: input.channel,
        address: input.address,
        leadId: input.leadId ?? null,
        accountId: input.accountId ?? null,
        name: input.name ?? null,
        company: input.company ?? null,
        publicToken: newToken(),
      })
      .onConflictDoUpdate({ target: [cp.tenantId, cp.channel, cp.address], set })
      .returning();
    return row as ContactPointRow;
  }

  async byAddress(tx: MerTx | MerDb, channel: Channel, address: string): Promise<ContactPointRow | undefined> {
    const [row] = await tx
      .select()
      .from(schema.contactPoints)
      .where(and(eq(schema.contactPoints.tenantId, this.env.TENANT_ID), eq(schema.contactPoints.channel, channel), eq(schema.contactPoints.address, address)));
    return row;
  }

  async byId(tx: MerTx | MerDb, id: string): Promise<ContactPointRow | undefined> {
    const [row] = await tx.select().from(schema.contactPoints).where(and(eq(schema.contactPoints.id, id), eq(schema.contactPoints.tenantId, this.env.TENANT_ID)));
    return row;
  }

  async byToken(token: string): Promise<ContactPointRow | undefined> {
    const [row] = await this.db.select().from(schema.contactPoints).where(eq(schema.contactPoints.publicToken, token));
    return row;
  }

  async ofLeads(tx: MerTx | MerDb, leadIds: readonly string[]): Promise<ContactPointRow[]> {
    if (leadIds.length === 0) return [];
    return tx
      .select()
      .from(schema.contactPoints)
      .where(and(eq(schema.contactPoints.tenantId, this.env.TENANT_ID), inArray(schema.contactPoints.leadId, [...leadIds])))
      .orderBy(asc(schema.contactPoints.createdAt));
  }

  async ofAccounts(tx: MerTx | MerDb, accountIds: readonly string[]): Promise<ContactPointRow[]> {
    if (accountIds.length === 0) return [];
    return tx
      .select()
      .from(schema.contactPoints)
      .where(and(eq(schema.contactPoints.tenantId, this.env.TENANT_ID), inArray(schema.contactPoints.accountId, [...accountIds])))
      .orderBy(asc(schema.contactPoints.createdAt));
  }

  /** `GET /contact-points?q=` (§5.2): phone digits, e-mail or company/name, newest first, with the consent history. */
  async search(q: string | undefined, limit: number) {
    const cp = schema.contactPoints;
    const term = (q ?? "").trim();
    const digits = term.replace(/\D/g, "");
    const conds = [eq(cp.tenantId, this.env.TENANT_ID)];
    if (term !== "") {
      const like = `%${escapeLike(term.toLowerCase())}%`;
      const ors = [ilike(cp.address, like), ilike(cp.company, like), ilike(cp.name, like)];
      if (digits.length >= 4) ors.push(ilike(cp.address, `%${digits}%`));
      const any = or(...ors);
      if (any) conds.push(any);
    }
    const rows = await this.db
      .select()
      .from(cp)
      .where(and(...conds))
      .orderBy(desc(cp.updatedAt))
      .limit(limit);
    const ids = rows.map((r) => r.id);
    const history =
      ids.length === 0
        ? []
        : await this.db.select().from(schema.consentEvents).where(inArray(schema.consentEvents.contactPointId, ids)).orderBy(asc(schema.consentEvents.at));
    return rows.map((r) => ({
      id: r.id,
      channel: r.channel,
      address: r.address,
      status: r.status,
      leadId: r.leadId ?? undefined,
      accountId: r.accountId ?? undefined,
      name: r.name ?? undefined,
      company: r.company ?? undefined,
      history: history
        .filter((h) => h.contactPointId === r.id)
        .map((h) => ({
          status: h.status,
          source: h.source,
          evidence: h.evidence ?? undefined,
          actorName: h.actorName ?? h.actorSub ?? undefined,
          at: h.at.toISOString(),
        })),
    }));
  }
}
