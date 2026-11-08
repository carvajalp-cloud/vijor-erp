import type { Database, Logger } from "@vijor/service-kit";
import { and, asc, eq, sql } from "drizzle-orm";
import { v5 as uuidv5, v7 as uuidv7 } from "uuid";

import { upnNorm } from "../../domain/m365.js";

import { m365SimDirectory } from "./sim-directory.schema.js";
import { GraphError, type GraphDirectory, type GraphSku, type GraphUser, type NewGraphUser } from "./types.js";

/** Namespace of the simulated SKU ids (uuidv5 of the Microsoft tenant id): stable across restarts and machines. */
export const SIM_SKU_NAMESPACE = "6f1c2a7e-3b4d-5e6f-8a9b-0c1d2e3f4a5b";
export const SIM_SKU_PART_NUMBER = "O365_BUSINESS_ESSENTIALS";
export const SIM_SLOW_MS = 3_000;

export type SimBehaviour = "falla" | "existe" | "lento" | "licencia" | null;

/** Dev behaviours by alias prefix (CONTRACT §6): `falla-`, `existe-`, `lento-`, `licencia-`. */
export function simBehaviour(upn: string): SimBehaviour {
  const alias = upnNorm(upn).split("@")[0] ?? "";
  if (alias.startsWith("falla-")) return "falla";
  if (alias.startsWith("existe-")) return "existe";
  if (alias.startsWith("lento-")) return "lento";
  if (alias.startsWith("licencia-")) return "licencia";
  return null;
}

/** The one SKU of a simulated tenant. */
export function simulatedSkuId(msTenantId: string): string {
  return uuidv5(msTenantId.toLowerCase(), SIM_SKU_NAMESPACE);
}

export const SIM_ERRORS = {
  unavailable: () => new GraphError(503, "serviceUnavailable", "The service is temporarily unavailable (simulated)."),
  exists: () => new GraphError(400, "Request_BadRequest", "Another object with the same value for property userPrincipalName already exists."),
  licenceFailed: () => new GraphError(400, "Request_BadRequest", "License assignment failed"),
  noLicences: () => new GraphError(400, "Request_BadRequest", "License assignment cannot be done because the subscription does not have any available licenses."),
  unknownSku: () => new GraphError(400, "Request_BadRequest", "The skuId is not valid for this tenant."),
  notFound: () => new GraphError(404, "Request_ResourceNotFound", "Resource does not exist or one of its queried reference-property objects are not present."),
};

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

type Row = typeof m365SimDirectory.$inferSelect;
const toUser = (r: Row): GraphUser => ({ id: r.userId, userPrincipalName: r.userPrincipalName, displayName: r.displayName, accountEnabled: r.accountEnabled, skuIds: [...r.skuIds] });

export interface SimSeedUser {
  userPrincipalName: string;
  displayName: string;
  accountEnabled?: boolean | undefined;
  /** true (default) = holds the tenant's simulated SKU. */
  licensed?: boolean | undefined;
  directoryRoles?: string[] | undefined;
}

/**
 * The fake directory over `m365_sim_directory` (dev/test only; `buildGraph` refuses it elsewhere). One SKU per tenant
 * (`simulatedSkuId`, `O365_BUSINESS_ESSENTIALS`, `M365_SIM_LICENCES` licences, consumed = users holding it). Any
 * tenant id works (an unknown tenant is an empty directory). Never logs a password.
 */
export class SimulatedGraphDirectory implements GraphDirectory {
  readonly mode = "simulated" as const;

  constructor(
    private readonly db: Database<{ m365SimDirectory: typeof m365SimDirectory }>,
    private readonly licences: number,
    private readonly log: Logger,
    private readonly slowMs = SIM_SLOW_MS,
  ) {}

  async listSubscribedSkus(tenantId: string): Promise<GraphSku[]> {
    const skuId = simulatedSkuId(tenantId);
    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(m365SimDirectory)
      .where(and(eq(m365SimDirectory.msTenantId, tenantId), sql`${m365SimDirectory.skuIds} @> ${JSON.stringify([skuId])}::jsonb`));
    return [{ skuId, skuPartNumber: SIM_SKU_PART_NUMBER, total: this.licences, consumed: row?.n ?? 0 }];
  }

  async listUsers(tenantId: string): Promise<GraphUser[]> {
    const rows = await this.db.select().from(m365SimDirectory).where(eq(m365SimDirectory.msTenantId, tenantId)).orderBy(asc(m365SimDirectory.userPrincipalName));
    return rows.map(toUser);
  }

  async findUser(tenantId: string, upn: string): Promise<GraphUser | null> {
    await this.behave(upn, "findUser");
    const [row] = await this.db
      .select()
      .from(m365SimDirectory)
      .where(and(eq(m365SimDirectory.msTenantId, tenantId), eq(m365SimDirectory.userPrincipalName, upnNorm(upn))));
    return row ? toUser(row) : null;
  }

  async createUser(tenantId: string, input: NewGraphUser): Promise<GraphUser> {
    const behaviour = await this.behave(input.userPrincipalName, "createUser");
    if (behaviour === "existe") throw SIM_ERRORS.exists();
    const [row] = await this.db
      .insert(m365SimDirectory)
      .values({ msTenantId: tenantId, userId: uuidv7(), userPrincipalName: upnNorm(input.userPrincipalName), displayName: input.displayName, accountEnabled: true, skuIds: [], directoryRoles: [] })
      .onConflictDoNothing()
      .returning();
    if (!row) throw SIM_ERRORS.exists();
    this.log.info({ tenantId, userId: row.userId, upn: row.userPrincipalName }, "m365 (simulated): user created");
    return toUser(row);
  }

  async assignLicense(tenantId: string, userId: string, add: string[], remove: string[]): Promise<void> {
    const row = await this.row(tenantId, userId);
    const behaviour = await this.behave(row.userPrincipalName, "assignLicense");
    if (behaviour === "licencia" && add.length > 0) throw SIM_ERRORS.licenceFailed();
    const skuId = simulatedSkuId(tenantId);
    if (add.some((s) => s !== skuId)) throw SIM_ERRORS.unknownSku();
    const adding = add.length > 0 && !row.skuIds.includes(skuId) && !remove.includes(skuId);
    if (adding) {
      const [sku] = await this.listSubscribedSkus(tenantId);
      if (sku && sku.consumed >= sku.total) throw SIM_ERRORS.noLicences();
    }
    const next = [...new Set([...row.skuIds.filter((s) => !remove.includes(s)), ...add])];
    await this.db.update(m365SimDirectory).set({ skuIds: next, updatedAt: new Date() }).where(and(eq(m365SimDirectory.msTenantId, tenantId), eq(m365SimDirectory.userId, userId)));
  }

  async disableUser(tenantId: string, userId: string): Promise<void> {
    const row = await this.row(tenantId, userId);
    await this.behave(row.userPrincipalName, "disableUser");
    await this.db
      .update(m365SimDirectory)
      .set({ accountEnabled: false, updatedAt: new Date() })
      .where(and(eq(m365SimDirectory.msTenantId, tenantId), eq(m365SimDirectory.userId, userId)));
    this.log.info({ tenantId, userId, upn: row.userPrincipalName }, "m365 (simulated): user disabled");
  }

  async revokeSessions(tenantId: string, userId: string): Promise<void> {
    const row = await this.row(tenantId, userId);
    await this.behave(row.userPrincipalName, "revokeSessions");
  }

  async directoryRoles(tenantId: string, userId: string): Promise<string[]> {
    const row = await this.row(tenantId, userId);
    await this.behave(row.userPrincipalName, "directoryRoles");
    return [...row.directoryRoles];
  }

  /**
   * Dev helper outside the port (fixtures, reconciliation tests): adds a user "out of band", as an admin would in the
   * Microsoft admin center. Idempotent by UPN (an existing row is returned unchanged). No behaviour applies.
   */
  async seedUser(tenantId: string, input: SimSeedUser): Promise<GraphUser> {
    const upn = upnNorm(input.userPrincipalName);
    await this.db
      .insert(m365SimDirectory)
      .values({
        msTenantId: tenantId,
        userId: uuidv7(),
        userPrincipalName: upn,
        displayName: input.displayName,
        accountEnabled: input.accountEnabled ?? true,
        skuIds: input.licensed === false ? [] : [simulatedSkuId(tenantId)],
        directoryRoles: input.directoryRoles ?? [],
      })
      .onConflictDoNothing();
    const [row] = await this.db.select().from(m365SimDirectory).where(and(eq(m365SimDirectory.msTenantId, tenantId), eq(m365SimDirectory.userPrincipalName, upn)));
    if (!row) throw SIM_ERRORS.notFound();
    return toUser(row);
  }

  private async row(tenantId: string, userId: string): Promise<Row> {
    const [row] = await this.db.select().from(m365SimDirectory).where(and(eq(m365SimDirectory.msTenantId, tenantId), eq(m365SimDirectory.userId, userId)));
    if (!row) throw SIM_ERRORS.notFound();
    return row;
  }

  /** Applies the alias behaviour of `upn` to one call: `falla-` throws 503, `lento-` waits, the others are returned. */
  private async behave(upn: string, call: string): Promise<SimBehaviour> {
    const behaviour = simBehaviour(upn);
    if (behaviour === "falla") {
      this.log.info({ upn: upnNorm(upn), call }, "m365 (simulated): forced failure");
      throw SIM_ERRORS.unavailable();
    }
    if (behaviour === "lento") await wait(this.slowMs);
    return behaviour;
  }
}
