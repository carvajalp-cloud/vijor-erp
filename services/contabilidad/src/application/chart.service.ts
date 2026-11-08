import { Inject, Injectable } from "@nestjs/common";
import { DB, ENV } from "@vijor/service-kit";
import { and, asc, eq, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { ROLE_LABELS, ROLES, isRole } from "../domain/index.js";
import * as schema from "../infrastructure/db/index.js";
import type { AccountKind } from "../infrastructure/db/index.js";

import { type Actor, type ContaDb, type ContaEnv, type ContaTx, fail, isUniqueViolation } from "./support.js";

type AccountRow = typeof schema.chartAccounts.$inferSelect;

/** Accounts that carry a debit balance by nature (D3: the side is data, shown to the accountant). */
const NORMAL_SIDE: Readonly<Record<AccountKind, "debito" | "credito">> = {
  activo: "debito",
  gasto: "debito",
  pasivo: "credito",
  patrimonio: "credito",
  ingreso: "credito",
};

/**
 * Chart of accounts and the role → account mapping (D3, §5.1). Codes and kinds are immutable once an account has lines;
 * a mapped account cannot be deactivated. Mapping changes never rewrite history (entries keep their snapshots).
 */
@Injectable()
export class ChartService {
  constructor(
    @Inject(DB) private readonly db: ContaDb,
    @Inject(ENV) private readonly env: ContaEnv,
  ) {}

  private async used(conn: ContaDb | ContaTx, accountId: string): Promise<boolean> {
    const [r] = await conn
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.journalLines)
      .where(and(eq(schema.journalLines.tenantId, this.env.TENANT_ID), eq(schema.journalLines.accountId, accountId)));
    return (r?.n ?? 0) > 0;
  }

  async accounts() {
    const t = this.env.TENANT_ID;
    const rows = await this.db
      .select({
        account: schema.chartAccounts,
        used: sql<boolean>`exists (select 1 from journal_lines l where l.tenant_id = ${t} and l.account_id = ${schema.chartAccounts.id})`,
      })
      .from(schema.chartAccounts)
      .where(eq(schema.chartAccounts.tenantId, t))
      .orderBy(asc(schema.chartAccounts.code));
    const roles = await this.db.select().from(schema.accountRoles).where(eq(schema.accountRoles.tenantId, t));
    return rows.map(({ account: a, used }) => ({
      id: a.id,
      code: a.code,
      name: a.name,
      kind: a.kind,
      normalSide: a.normalSide,
      active: a.active,
      seeded: a.seeded,
      roles: roles.filter((r) => r.accountId === a.id).map((r) => r.role),
      used: Boolean(used),
    }));
  }

  private view(a: AccountRow, used: boolean, roles: string[]) {
    return { id: a.id, code: a.code, name: a.name, kind: a.kind, normalSide: a.normalSide, active: a.active, seeded: a.seeded, roles, used };
  }

  async create(body: { code: string; name: string; kind: AccountKind }, actor: Actor) {
    try {
      const [a] = await this.db
        .insert(schema.chartAccounts)
        .values({
          id: uuidv7(),
          tenantId: this.env.TENANT_ID,
          code: body.code,
          name: body.name,
          kind: body.kind,
          normalSide: NORMAL_SIDE[body.kind],
          createdBy: actor.sub,
          updatedBy: actor.sub,
        })
        .returning();
      return this.view(a as AccountRow, false, []);
    } catch (err) {
      if (isUniqueViolation(err)) throw fail.conflict("codigo_existe");
      throw err;
    }
  }

  async update(id: string, body: { name?: string | undefined; active?: boolean | undefined; code?: string | undefined; kind?: AccountKind | undefined }, actor: Actor) {
    return this.db.transaction(async (tx) => {
      const [a] = await tx
        .select()
        .from(schema.chartAccounts)
        .where(and(eq(schema.chartAccounts.tenantId, this.env.TENANT_ID), eq(schema.chartAccounts.id, id)))
        .for("update");
      if (!a) throw fail.notFound("No encontramos esa cuenta.");
      const used = await this.used(tx, id);
      const changesCode = body.code !== undefined && body.code !== a.code;
      const changesKind = body.kind !== undefined && body.kind !== a.kind;
      if (used && (changesCode || changesKind)) throw fail.conflict("cuenta_usada");
      const roles = (await tx.select().from(schema.accountRoles).where(and(eq(schema.accountRoles.tenantId, this.env.TENANT_ID), eq(schema.accountRoles.accountId, id)))).map((r) => r.role);
      if (body.active === false && roles.length > 0) throw fail.conflict("cuenta_asignada");
      try {
        const [next] = await tx
          .update(schema.chartAccounts)
          .set({
            ...(body.name !== undefined ? { name: body.name } : {}),
            ...(body.active !== undefined ? { active: body.active } : {}),
            ...(changesCode ? { code: body.code } : {}),
            ...(changesKind && body.kind ? { kind: body.kind, normalSide: NORMAL_SIDE[body.kind] } : {}),
            updatedAt: new Date(),
            updatedBy: actor.sub,
          })
          .where(eq(schema.chartAccounts.id, id))
          .returning();
        return this.view(next as AccountRow, used, roles);
      } catch (err) {
        if (isUniqueViolation(err)) throw fail.conflict("codigo_existe");
        throw err;
      }
    });
  }

  async roles() {
    const rows = await this.db
      .select({ role: schema.accountRoles.role, accountId: schema.accountRoles.accountId, code: schema.chartAccounts.code, name: schema.chartAccounts.name })
      .from(schema.accountRoles)
      .leftJoin(schema.chartAccounts, eq(schema.chartAccounts.id, schema.accountRoles.accountId))
      .where(eq(schema.accountRoles.tenantId, this.env.TENANT_ID));
    const byRole = new Map(rows.map((r) => [r.role, r]));
    return ROLES.map((role) => {
      const r = byRole.get(role);
      return {
        role,
        label: ROLE_LABELS[role],
        accountId: r?.accountId ?? null,
        ...(r?.code ? { accountCode: r.code } : {}),
        ...(r?.name ? { accountName: r.name } : {}),
      };
    });
  }

  /** Roles without an active account (`/status.unmappedRoles`, demo step 0). */
  async unmappedRoles(): Promise<string[]> {
    const rows = await this.db
      .select({ role: schema.accountRoles.role, active: schema.chartAccounts.active })
      .from(schema.accountRoles)
      .leftJoin(schema.chartAccounts, eq(schema.chartAccounts.id, schema.accountRoles.accountId))
      .where(eq(schema.accountRoles.tenantId, this.env.TENANT_ID));
    const ok = new Set(rows.filter((r) => r.active === true).map((r) => r.role));
    return ROLES.filter((r) => !ok.has(r));
  }

  /** `PUT /roles/:role {accountId|null}` — the caller retries pending documents after this commit. */
  async setRole(role: string, accountId: string | null, actor: Actor) {
    if (!isRole(role)) throw fail.notFound("No encontramos ese concepto.");
    await this.db.transaction(async (tx) => {
      if (accountId !== null) {
        const [a] = await tx
          .select()
          .from(schema.chartAccounts)
          .where(and(eq(schema.chartAccounts.tenantId, this.env.TENANT_ID), eq(schema.chartAccounts.id, accountId)));
        if (!a) throw fail.notFound("No encontramos esa cuenta.");
        if (!a.active) throw fail.conflict("cuenta_inactiva");
      }
      await tx
        .insert(schema.accountRoles)
        .values({ role, accountId, tenantId: this.env.TENANT_ID, createdBy: actor.sub, updatedBy: actor.sub })
        .onConflictDoUpdate({ target: [schema.accountRoles.tenantId, schema.accountRoles.role], set: { accountId, updatedAt: new Date(), updatedBy: actor.sub } });
    });
    return (await this.roles()).find((r) => r.role === role);
  }

  async count(): Promise<number> {
    const [r] = await this.db.select({ n: sql<number>`count(*)::int` }).from(schema.chartAccounts).where(eq(schema.chartAccounts.tenantId, this.env.TENANT_ID));
    return r?.n ?? 0;
  }
}
