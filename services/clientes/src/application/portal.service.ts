import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { DB, type Database, ENV } from "@vijor/service-kit";
import { and, asc, eq } from "drizzle-orm";

import * as schema from "../infrastructure/db/index.js";

type Db = Database<typeof schema>;

/** `GET /portal/me` (CONTRACT §5.1): the signed-in customer's own account, never staff-only data. */
export interface PortalMe {
  accountId: string;
  company: string;
  ruc: string;
  dv: string;
  status: "activo" | "suspendido" | "cancelado";
  whatsapp: string;
  billingEmail: string;
  sites: { siteId: string; name: string; address: string }[];
  contracts: {
    number: string;
    kind: "soporte" | "internet" | "productos" | "servicios";
    planName: string;
    users: number;
    visitsIncluded: number;
    startAt: string;
    endAt: string;
    status: "activo" | "por_vencer" | "renovado" | "cancelado";
  }[];
  m365: { linked: boolean; portalChangesEnabled: boolean };
}

/** Portal reads of clientes. The account always comes from the token (`@PortalAccount()`), never from the request. */
@Injectable()
export class PortalService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: { TENANT_ID: string },
  ) {}

  async me(accountId: string): Promise<PortalMe> {
    const [a] = await this.db
      .select()
      .from(schema.accounts)
      .where(and(eq(schema.accounts.id, accountId), eq(schema.accounts.tenantId, this.env.TENANT_ID)));
    if (!a) throw new NotFoundException({ message: "No encontramos tu cuenta.", errors: [{ path: "", code: "no_encontrado", message: "No encontramos tu cuenta." }] });
    const sites = await this.db.select().from(schema.sites).where(eq(schema.sites.accountId, accountId)).orderBy(asc(schema.sites.createdAt));
    const contracts = await this.db.select().from(schema.contracts).where(eq(schema.contracts.accountId, accountId)).orderBy(asc(schema.contracts.createdAt));
    const [t] = await this.db
      .select({ portalChangesEnabled: schema.m365Tenants.portalChangesEnabled })
      .from(schema.m365Tenants)
      .where(and(eq(schema.m365Tenants.accountId, accountId), eq(schema.m365Tenants.tenantId, this.env.TENANT_ID)));
    return {
      accountId: a.id,
      company: a.company,
      ruc: a.ruc,
      dv: a.dv,
      status: a.status,
      whatsapp: a.whatsapp,
      billingEmail: a.billingEmail,
      sites: sites.map((s) => ({ siteId: s.id, name: s.name, address: s.address })),
      contracts: contracts.map((c) => ({
        number: c.number,
        kind: c.kind,
        planName: c.planName,
        users: c.users,
        visitsIncluded: c.visitsIncluded,
        startAt: c.startAt.toISOString(),
        endAt: (c.effectiveEndAt ?? c.endAt).toISOString(),
        status: c.status,
      })),
      m365: { linked: !!t, portalChangesEnabled: t?.portalChangesEnabled ?? false },
    };
  }
}
