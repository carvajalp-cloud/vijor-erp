import { ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { ContratoActivado, ContratoCancelado, ContratoPorVencer, ContratoRenovado, type ContratoFirmado, CuentaCreada, type EventOf } from "@vijor/events";
import { type AuthUser, DB, type Database, KeycloakAdminClient, LOGGER, type Logger, OutboxWriter, type Tx } from "@vijor/service-kit";
import { and, asc, desc, eq, inArray, lte } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { DEFAULT_SLA, addMonths, daysLeft, effectiveEnd, noticeDue, renew, renewalDue, withinGuarantee } from "../domain/lifecycle.js";
import * as schema from "../infrastructure/db/index.js";

type Db = Database<typeof schema>;
export type ClientesTx = Tx<typeof schema>;

/**
 * The only module that may say "X is a customer with plan Y" (data-model.md).
 * Onboarding happens here, automatically, from `ventas.contrato.firmado`.
 */
@Injectable()
export class AccountsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(KeycloakAdminClient) private readonly keycloak: KeycloakAdminClient,
  ) {}

  /**
   * Signed contract → account (new or existing by RUC) + contacts + sites + contract(s) + portal users.
   * Idempotent: the sales contract id is unique per kind; a redelivery finds the rows and stops.
   */
  async onboard(tx: ClientesTx, p: EventOf<typeof ContratoFirmado>["payload"], now = new Date()): Promise<{ accountId: string; created: boolean }> {
    const existingContract = await tx.query.contracts.findFirst({ where: eq(schema.contracts.salesContractId, p.contractId) });
    if (existingContract) return { accountId: existingContract.accountId, created: false };

    let account = await tx.query.accounts.findFirst({ where: eq(schema.accounts.ruc, p.account.ruc), with: { contacts: true, sites: true } });
    const created = !account;
    if (!account) {
      const id = uuidv7();
      await tx.insert(schema.accounts).values({
        id,
        company: p.account.company,
        ruc: p.account.ruc,
        dv: p.account.dv,
        legalRepresentative: p.account.legalRepresentative,
        billingEmail: p.account.billingEmail,
        whatsapp: p.account.whatsapp,
        leadId: p.leadId,
        createdBy: "ventas",
        updatedBy: "ventas",
      });
      account = { ...(await tx.query.accounts.findFirst({ where: eq(schema.accounts.id, id) }))!, contacts: [], sites: [] };
    }
    const accountId = account.id;

    // contacts (+ portal users in Keycloak: role cliente, attribute accountId, temporary password)
    const contactsOut: EventOf<typeof CuentaCreada>["payload"]["contacts"] = [];
    const keycloakUserIds = new Set<string>((account.keycloakUserIds as string[]) ?? []);
    for (const c of p.account.contacts) {
      const existing = account.contacts.find((x) => (c.email && x.email === c.email) || (c.phone && x.phone === c.phone));
      const contactId = existing?.id ?? uuidv7();
      let keycloakUserId = existing?.keycloakUserId ?? undefined;
      let temporaryPassword: string | undefined;
      if (c.portalAccess && c.email && !keycloakUserId) {
        temporaryPassword = KeycloakAdminClient.temporaryPassword();
        const [firstName, ...rest] = c.name.split(" ");
        const user = await this.keycloak.ensureUser({ email: c.email, firstName: firstName ?? c.name, lastName: rest.join(" ") || undefined, roles: ["cliente"], attributes: { accountId }, temporaryPassword });
        keycloakUserId = user.id;
        if (!user.created) temporaryPassword = undefined;
        keycloakUserIds.add(user.id);
      }
      if (existing) {
        await tx.update(schema.contacts).set({ name: c.name, role: c.role ?? existing.role, portalAccess: c.portalAccess || existing.portalAccess, keycloakUserId: keycloakUserId ?? null, updatedAt: now, updatedBy: "ventas" }).where(eq(schema.contacts.id, existing.id));
      } else {
        await tx.insert(schema.contacts).values({ id: contactId, accountId, name: c.name, role: c.role ?? null, phone: c.phone ?? null, email: c.email ?? null, portalAccess: c.portalAccess, keycloakUserId: keycloakUserId ?? null, createdBy: "ventas", updatedBy: "ventas" });
      }
      contactsOut.push({ contactId, name: c.name, ...(c.role ? { role: c.role } : {}), ...(c.phone ? { phone: c.phone } : {}), ...(c.email ? { email: c.email } : {}), portalAccess: c.portalAccess, ...(keycloakUserId ? { keycloakUserId } : {}), ...(temporaryPassword ? { temporaryPassword } : {}) });
    }
    await tx.update(schema.accounts).set({ keycloakUserIds: [...keycloakUserIds], updatedAt: now }).where(eq(schema.accounts.id, accountId));

    // sites
    const sitesOut: EventOf<typeof CuentaCreada>["payload"]["sites"] = [];
    for (const s of p.account.sites) {
      const existing = account.sites.find((x) => x.name === s.name);
      const siteId = existing?.id ?? uuidv7();
      if (!existing) await tx.insert(schema.sites).values({ id: siteId, accountId, name: s.name, address: s.address, onsiteCoverage: s.onsiteCoverage, createdBy: "ventas", updatedBy: "ventas" });
      sitesOut.push({ siteId, name: s.name, address: s.address, onsiteCoverage: s.onsiteCoverage });
    }

    // contracts: one per kind (support, internet)
    const startAt = new Date(p.startAt);
    const endAt = addMonths(startAt, p.termMonths);
    const kinds: { kind: "soporte" | "internet"; planCode: string; planName: string; users: number; visitsIncluded: number; sites: string[]; monthlyTotal: string }[] = [];
    if (p.planCode !== "conecta") kinds.push({ kind: "soporte", planCode: p.planCode, planName: p.planName, users: p.users, visitsIncluded: p.visitsIncluded, sites: [], monthlyTotal: p.monthlyTotal.amount });
    if (p.internet) kinds.push({ kind: "internet", planCode: p.internet.planCode, planName: "Conecta", users: 0, visitsIncluded: 0, sites: p.internet.sites, monthlyTotal: "0.00" });
    for (const k of kinds) {
      const contractId = uuidv7();
      await tx.insert(schema.contracts).values({
        id: contractId,
        accountId,
        salesContractId: p.contractId,
        number: p.number,
        kind: k.kind,
        planCode: k.planCode,
        planName: k.planName,
        users: k.users,
        visitsIncluded: k.visitsIncluded,
        sites: k.sites,
        monthlyTotal: k.monthlyTotal,
        promoCode: p.promoCode ?? null,
        slaPolicy: DEFAULT_SLA,
        termMonths: p.termMonths,
        startAt,
        endAt,
        autoRenew: true,
        status: "activo",
        pdfKey: p.pdfKey,
        createdBy: "ventas",
        updatedBy: "ventas",
      });
      await this.outbox.enqueue(tx, ContratoActivado, {
        accountId,
        contractId,
        salesContractId: p.contractId,
        kind: k.kind,
        planCode: k.planCode,
        users: k.users,
        visitsIncluded: k.visitsIncluded,
        slaPolicy: DEFAULT_SLA,
        startAt: startAt.toISOString(),
        endAt: endAt.toISOString(),
        autoRenew: true,
        ...(p.promoCode ? { promoCode: p.promoCode } : {}),
      });
    }

    if (created) {
      await this.outbox.enqueue(tx, CuentaCreada, {
        accountId,
        company: p.account.company,
        ruc: p.account.ruc,
        dv: p.account.dv,
        leadId: p.leadId,
        billingEmail: p.account.billingEmail,
        whatsapp: p.account.whatsapp,
        contacts: contactsOut,
        sites: sitesOut,
        keycloakUserIds: [...keycloakUserIds],
      });
    }
    this.log.info({ accountId, created, contracts: kinds.length, salesContractId: p.contractId }, "customer onboarded");
    return { accountId, created };
  }

  /** Daily job: 60-day notices and automatic renewals (brief §7, promise "contrato 12 meses"). */
  async dailyLifecycle(now = new Date()): Promise<{ notices: number; renewals: number }> {
    let notices = 0;
    let renewals = 0;
    const candidates = await this.db.select().from(schema.contracts).where(and(inArray(schema.contracts.status, ["activo", "por_vencer", "renovado"]), lte(schema.contracts.endAt, new Date(now.getTime() + 61 * 86_400_000))));
    for (const c of candidates) {
      await this.db.transaction(async (tx) => {
        if (noticeDue(c, now)) {
          await tx.update(schema.contracts).set({ status: "por_vencer", noticeSentAt: now, updatedAt: now, updatedBy: "system" }).where(eq(schema.contracts.id, c.id));
          await this.outbox.enqueue(tx, ContratoPorVencer, { accountId: c.accountId, contractId: c.id, endAt: c.endAt.toISOString(), daysLeft: daysLeft(c.endAt, now) });
          notices++;
        }
        if (renewalDue(c, now)) {
          const newEnd = renew(c);
          await tx.update(schema.contracts).set({ status: "renovado", endAt: newEnd, noticeSentAt: null, renewedCount: c.renewedCount + 1, updatedAt: now, updatedBy: "system" }).where(eq(schema.contracts.id, c.id));
          await this.outbox.enqueue(tx, ContratoRenovado, { accountId: c.accountId, contractId: c.id, newEndAt: newEnd.toISOString() });
          renewals++;
        }
      });
    }
    return { notices, renewals };
  }

  async cancel(contractId: string, reason: string | undefined, actor: AuthUser | undefined, now = new Date()) {
    return this.db.transaction(async (tx) => {
      const c = await tx.query.contracts.findFirst({ where: eq(schema.contracts.id, contractId) });
      if (!c) throw new NotFoundException(`contract ${contractId} not found`);
      if (c.status === "cancelado") throw new ConflictException("already cancelled");
      const guarantee = withinGuarantee(c.startAt, now);
      const effectiveAt = effectiveEnd(c, now);
      await tx
        .update(schema.contracts)
        .set({ status: "cancelado", autoRenew: false, cancelledAt: now, effectiveEndAt: effectiveAt, withinGuarantee: guarantee, cancelReason: reason ?? null, updatedAt: now, updatedBy: actor?.sub ?? "system" })
        .where(eq(schema.contracts.id, contractId));
      const open = await tx.select({ id: schema.contracts.id }).from(schema.contracts).where(and(eq(schema.contracts.accountId, c.accountId), inArray(schema.contracts.status, ["activo", "por_vencer", "renovado"])));
      if (open.length === 0) await tx.update(schema.accounts).set({ status: "cancelado", updatedAt: now, updatedBy: actor?.sub ?? "system" }).where(eq(schema.accounts.id, c.accountId));
      await this.outbox.enqueue(
        tx,
        ContratoCancelado,
        { accountId: c.accountId, contractId, kind: c.kind, cancelledAt: now.toISOString(), effectiveAt: effectiveAt.toISOString(), withinGuarantee: guarantee, ...(reason ? { reason } : {}) },
        { actor: actor ? { kind: "user", id: actor.sub } : { kind: "system" } },
      );
      return { contractId, withinGuarantee: guarantee, effectiveAt: effectiveAt.toISOString() };
    });
  }

  list(status?: string, limit = 100) {
    return this.db.query.accounts.findMany({
      where: status ? eq(schema.accounts.status, status as "activo" | "suspendido" | "cancelado") : undefined,
      orderBy: [desc(schema.accounts.createdAt)],
      limit,
      with: { contracts: { columns: { id: true, kind: true, planName: true, users: true, status: true, endAt: true, monthlyTotal: true } } },
    });
  }

  async get(id: string) {
    const a = await this.db.query.accounts.findFirst({ where: eq(schema.accounts.id, id), with: { contacts: { orderBy: [asc(schema.contacts.createdAt)] }, sites: true, contracts: { orderBy: [asc(schema.contracts.createdAt)] } } });
    if (!a) throw new NotFoundException(`account ${id} not found`);
    return a;
  }

  listContracts(status?: string) {
    return this.db.query.contracts.findMany({
      where: status ? eq(schema.contracts.status, status as "activo" | "por_vencer" | "renovado" | "cancelado") : undefined,
      orderBy: [desc(schema.contracts.createdAt)],
      limit: 200,
      with: { account: { columns: { id: true, company: true, ruc: true } } },
    });
  }
}
