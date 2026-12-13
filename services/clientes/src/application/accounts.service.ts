import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  ITEMS_PLAN_CODE,
  ITEMS_PLAN_NAME,
  ContratoActivado,
  ContratoCancelado,
  type ContratoFirmado,
  ContratoPorVencer,
  ContratoRenovado,
  CuentaActualizada,
  CuentaCreada,
  type EventOf,
  type IntegracionUsoMensual,
  type PayloadOf,
  UsuariosActualizados,
  SERVICES_PLAN_CODE,
  SERVICES_PLAN_NAME,
} from "@vijor/events";
import {
  type AuthUser,
  DB,
  type Database,
  type EnqueueOptions,
  KeycloakAdminClient,
  LOGGER,
  type Logger,
  OutboxWriter,
  type Tx,
} from "@vijor/service-kit";
import { and, asc, desc, eq, gt, inArray, lte, ne } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import {
  type AccountStatus,
  type CancelExit,
  type CancellationError,
  type ContractExitKind,
  DEFAULT_SLA,
  addMonths,
  billingStatusChange,
  cancellationPlan,
  daysLeft,
  expiryDue,
  itemsAutoRenew,
  noticeDue,
  renew,
  renewalDue,
  serviceEnded,
} from "../domain/lifecycle.js";
import { billingContractAt, countedFromUsage, shouldPublishUserCount, userCountOutcome } from "../domain/user-count.js";
import * as schema from "../infrastructure/db/index.js";

import { type SnapshotAccountRow, type SnapshotReason, accountSnapshot } from "./snapshot.js";

type Db = Database<typeof schema>;
export type ClientesTx = Tx<typeof schema>;

/** Envelope facts a consumer hands to its use case (CONTRACT C3). Service-local on purpose: not part of @vijor/events. */
export interface EventMeta {
  correlationId: string;
  causationId: string;
  occurredAt: string;
}

export type UsageCountResult =
  | { recorded: false; reason: "sin_contrato_soporte" }
  | { recorded: true; contractId: string; counted: number; billed: number; published: boolean };

/** `GET /accounts/:id/user-counts` row (CONTRACT §4.5). `rmm` rows are history (Phase ≤ 7); new rows are `netops`. */
export interface UserCountView {
  contractId: string;
  period: string;
  counted: number;
  billed: number;
  source: "rmm" | "manual" | "netops";
  approved: boolean;
  createdAt: string;
}

/** `POST /contracts/:id/cancel` body (Phase 4, CONTRACT §7.2.2). */
export interface CancelInput {
  reason?: string | undefined;
  exit?: CancelExit | undefined;
  effectiveDate?: string | undefined;
  /** A2: set by the ERP «Calcular terminación anticipada» form after it saved the carrier penalties in facturacion. */
  terminationReviewed?: boolean | undefined;
}

/** A2: a Conecta contract with a resold link is cancelled only through the termination calculation. */
export const TERMINATION_REQUIRED_MESSAGE =
  "Este Conecta tiene enlace revendido por Vijor: cancélalo con «Calcular terminación anticipada» para que el cargo del enlace quede calculado.";

/** `POST /contracts/:id/cancel` response; `inputIgnored` = inside the guarantee the exit and the date of the body do not apply. */
export interface CancelResult {
  contractId: string;
  withinGuarantee: boolean;
  effectiveAt: string;
  exit: ContractExitKind;
  inputIgnored: boolean;
}

export type BillingStatusResult =
  | { changed: true; status: AccountStatus }
  | { changed: false; reason: "cuenta_desconocida" }
  | { changed: false; reason: "cuenta_cancelada" | "sin_cambio"; status: string };

const errorPath = (code: CancellationError): string => (code === "motivo_requerido" ? "reason" : "effectiveDate");

/** `POST /accounts` (ERP "Nuevo cliente"): an existing customer registered by hand. */
/** A customer created from «Nuevo lead» has no fiscal data yet: these placeholders mark it until it is completed. */
export const PENDING_RUC_PREFIX = "PEND-";
export const PENDING_EMAIL = "pendiente@vijornetworks.com";
export const PENDING_WHATSAPP = "pendiente";
const foldName = (s: string): string => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export interface FiscalInput { company: string; ruc: string; dv: string; legalRepresentative?: string | undefined; billingEmail: string; whatsapp: string }

export interface ManualAccountInput {
  company: string;
  ruc: string;
  dv: string;
  legalRepresentative?: string | undefined;
  billingEmail: string;
  whatsapp: string;
  contact: { name: string; role?: string | undefined; phone?: string | undefined; email?: string | undefined };
  portalAccess: boolean;
  welcome: boolean;
  leadId?: string | undefined;
}

/** `GET /dev/outbox` row (CONTRACT §4.1 `DevOutboxRow`). */
export interface DevOutboxRow {
  id: string;
  subject: string;
  occurredAt: string;
  publishedAt: string | null;
  payload: Record<string, unknown>;
}

/** Accounts per transaction of a republish (F13.5): bounded row locks and bounded outbox batches. */
const REPUBLISH_BATCH = 50;

const payloadOf = (envelope: unknown): Record<string, unknown> => {
  const p = (envelope as { payload?: unknown } | null)?.payload;
  return p !== null && typeof p === "object" ? (p as Record<string, unknown>) : {};
};

/**
 * The only module that may say "X is a customer with plan Y" (data-model.md).
 * Onboarding happens here, automatically, from `ventas.contrato.firmado`.
 *
 * Lock order (every writer of an account snapshot): the account's contract rows first, then the account row —
 * onboard() (existing customer), cancel(), closeEndedAccounts() and republish() take it, so they serialize without
 * deadlocks and a snapshot never misses a change committed by a concurrent writer.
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
   * Public on purpose: the `ventas.contrato.firmado` consumer and the dev portal fixture (Phase 5) both call it.
   * Portal users go through `ensureCustomerUser` (§19 B4): a refused contact is stored without portal access.
   * Idempotent: the sales contract id is unique per kind; a redelivery finds the rows and stops.
   * A new customer gets `cuenta.creada`; an existing one gets `cuenta.actualizada {reason "contrato_nuevo"}` with
   * its new contacts, sites and contract list (trap #47) and, when it had been cancelled, is active again.
   */
  async onboard(
    tx: ClientesTx,
    p: EventOf<typeof ContratoFirmado>["payload"],
    meta?: EventMeta,
    now = new Date(),
  ): Promise<{ accountId: string; created: boolean }> {
    const existingContract = await tx.query.contracts.findFirst({ where: eq(schema.contracts.salesContractId, p.contractId) });
    if (existingContract) return { accountId: existingContract.accountId, created: false };
    const causedBy: EnqueueOptions = meta ? { correlationId: meta.correlationId, causationId: meta.causationId } : {};

    const [known] = await tx.select({ id: schema.accounts.id }).from(schema.accounts).where(eq(schema.accounts.ruc, p.account.ruc));
    if (known) {
      await tx.select({ id: schema.contracts.id }).from(schema.contracts).where(eq(schema.contracts.accountId, known.id)).for("share");
      await tx.select({ id: schema.accounts.id }).from(schema.accounts).where(eq(schema.accounts.id, known.id)).for("update");
    }
    let account = known
      ? await tx.query.accounts.findFirst({ where: eq(schema.accounts.id, known.id), with: { contacts: true, sites: true } })
      : undefined;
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
      let portalAccess = c.portalAccess || (existing?.portalAccess ?? false);
      if (c.portalAccess && c.email && !keycloakUserId) {
        temporaryPassword = KeycloakAdminClient.temporaryPassword();
        const [firstName, ...rest] = c.name.split(" ");
        // Phase 5 (§19 B4, D4): a user of another account is never moved here and a staff user never gets `cliente`
        const user = await this.keycloak.ensureCustomerUser({ email: c.email, firstName: firstName ?? c.name, lastName: rest.join(" ") || undefined, roles: ["cliente"], accountId, temporaryPassword });
        if (user.refused) {
          // stored without portal access; staff resolve it by hand (owner item O8). No e-mail in the log.
          this.log.warn({ contactId, reason: user.refused }, "portal access refused");
          temporaryPassword = undefined;
          keycloakUserId = undefined;
          portalAccess = false;
        } else {
          keycloakUserId = user.id;
          if (!user.created) temporaryPassword = undefined;
          keycloakUserIds.add(user.id);
        }
      }
      if (existing) {
        await tx.update(schema.contacts).set({ name: c.name, role: c.role ?? existing.role, portalAccess, keycloakUserId: keycloakUserId ?? null, updatedAt: now, updatedBy: "ventas" }).where(eq(schema.contacts.id, existing.id));
      } else {
        await tx.insert(schema.contacts).values({ id: contactId, accountId, name: c.name, role: c.role ?? null, phone: c.phone ?? null, email: c.email ?? null, portalAccess, keycloakUserId: keycloakUserId ?? null, createdBy: "ventas", updatedBy: "ventas" });
      }
      contactsOut.push({ contactId, name: c.name, ...(c.role ? { role: c.role } : {}), ...(c.phone ? { phone: c.phone } : {}), ...(c.email ? { email: c.email } : {}), portalAccess, ...(keycloakUserId ? { keycloakUserId } : {}), ...(temporaryPassword ? { temporaryPassword } : {}) });
    }
    await tx.update(schema.accounts).set({ keycloakUserIds: [...keycloakUserIds], updatedAt: now }).where(eq(schema.accounts.id, accountId));
    if (!created && account.status === "cancelado") {
      // a new signed contract brings a former customer back; a suspension stays (billing lifts it, Phase 4)
      await tx.update(schema.accounts).set({ status: "activo", updatedAt: now, updatedBy: "ventas" }).where(eq(schema.accounts.id, accountId));
    }

    // sites
    const sitesOut: EventOf<typeof CuentaCreada>["payload"]["sites"] = [];
    for (const s of p.account.sites) {
      const existing = account.sites.find((x) => x.name === s.name);
      const siteId = existing?.id ?? uuidv7();
      if (!existing) await tx.insert(schema.sites).values({ id: siteId, accountId, name: s.name, address: s.address, onsiteCoverage: s.onsiteCoverage, createdBy: "ventas", updatedBy: "ventas" });
      sitesOut.push({ siteId, name: s.name, address: s.address, onsiteCoverage: s.onsiteCoverage });
    }

    // contracts: one per kind (support, internet; A3: productos = the "Otros productos y servicios" lines)
    const startAt = new Date(p.startAt);
    const endAt = addMonths(startAt, p.termMonths);
    type Row = { kind: "soporte" | "internet" | "productos" | "servicios"; planCode: string; planName: string; users: number; visitsIncluded: number; sites: string[]; resoldLinkSites: string[]; monthlyTotal: string; autoRenew: boolean };
    const kinds: Row[] = [];
    // A3: planCode "productos" = a contract with only product lines (no support contract for it)
    // A4 (Phase 9): a 2027 services contract is one row "servicios" with every site (NetOps watches them) and the sites
    // whose link Vijor resells; billing reads the lines from priceTerms.services
    const svc = p.planCode === SERVICES_PLAN_CODE ? p.priceTerms?.services : undefined;
    if (svc) {
      const names = p.account.sites.map((s) => s.name);
      const resold = [...new Set(svc.lines.filter((l) => (l.code === "internet_vijor" || l.code === "internet_empresarial") && l.site).map((l) => names[l.site! - 1]).filter((n): n is string => !!n))];
      kinds.push({ kind: "servicios", planCode: SERVICES_PLAN_CODE, planName: SERVICES_PLAN_NAME, users: p.users, visitsIncluded: 0, sites: names, resoldLinkSites: resold, monthlyTotal: p.monthlyTotal.amount, autoRenew: true });
    } else if (p.planCode !== "conecta" && p.planCode !== ITEMS_PLAN_CODE) {
      kinds.push({ kind: "soporte", planCode: p.planCode, planName: p.planName, users: p.users, visitsIncluded: p.visitsIncluded, sites: [], resoldLinkSites: [], monthlyTotal: p.monthlyTotal.amount, autoRenew: true });
    }
    if (p.internet) {
      const internetSites = p.internet.sites;
      const resold = [...new Set((p.priceTerms?.internetLinks ?? []).map((l) => l.site).filter((s) => internetSites.includes(s)))];
      kinds.push({ kind: "internet", planCode: p.internet.planCode, planName: "Conecta", users: 0, visitsIncluded: 0, sites: internetSites, resoldLinkSites: resold, monthlyTotal: "0.00", autoRenew: true });
    }
    const items = p.priceTerms?.items ?? [];
    if (items.length > 0) {
      // 0 users, 0 visits, no sites; renews only with a monthly line (one-time only → ends at the end of the term)
      const alone = kinds.length === 0;
      kinds.push({ kind: "productos", planCode: ITEMS_PLAN_CODE, planName: ITEMS_PLAN_NAME, users: 0, visitsIncluded: 0, sites: [], resoldLinkSites: [], monthlyTotal: alone ? p.monthlyTotal.amount : "0.00", autoRenew: itemsAutoRenew(items) });
    }
    if (kinds.length === 0) this.log.warn({ salesContractId: p.contractId, planCode: p.planCode }, "signed contract without support, Conecta or product lines: no contract row");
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
        resoldLinkSites: k.resoldLinkSites,
        monthlyTotal: k.monthlyTotal,
        promoCode: p.promoCode ?? null,
        slaPolicy: DEFAULT_SLA,
        termMonths: p.termMonths,
        startAt,
        endAt,
        autoRenew: k.autoRenew,
        status: "activo",
        pdfKey: p.pdfKey,
        createdBy: "ventas",
        updatedBy: "ventas",
      });
      await this.outbox.enqueue(
        tx,
        ContratoActivado,
        {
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
          autoRenew: k.autoRenew,
          ...(p.promoCode ? { promoCode: p.promoCode } : {}),
          // Phase 3 (decision 19): mesa and integraciones (Vijor NetOps, Phase 8) build their contract read models from
          // these; integraciones reads the internet sites for the NetOps customer snapshot
          number: p.number,
          planName: k.planName,
          sites: k.sites,
          // Phase 4 (CONTRACT §7.2.1): pass-through of the signed snapshot, so billing never reads today's catalogue;
          // signedMonthlyTotal is the whole signed contract's monthly total, the same on every row (§17 M1). Not stored.
          ...(p.priceTerms ? { priceTerms: p.priceTerms } : {}),
          termMonths: p.termMonths,
          ...(p.templateVersion ? { templateVersion: p.templateVersion } : {}),
          signedMonthlyTotal: p.monthlyTotal,
        },
        causedBy,
      );
    }

    if (created) {
      await this.outbox.enqueue(
        tx,
        CuentaCreada,
        {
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
        },
        causedBy,
      );
    } else {
      await this.publishSnapshot(tx, accountId, "contrato_nuevo", causedBy);
    }
    this.log.info({ accountId, created, contracts: kinds.length, salesContractId: p.contractId }, "customer onboarded");
    return { accountId, created };
  }

  /**
   * "Nuevo cliente" in the ERP: an existing customer registered by hand, without a signed contract (its contracts
   * arrive later through ventas, onboard() finds the account by RUC). Same account, contact and portal user rules
   * as onboard(); `cuenta.creada` carries `origin "manual"` and the welcome choice.
   */
  async createManual(input: ManualAccountInput, actor: AuthUser | undefined): Promise<{ id: string; portalAccess: boolean }> {
    const by = actor?.email ?? actor?.name ?? actor?.sub ?? "erp";
    const ruc = input.ruc.trim().toUpperCase();
    return this.db.transaction(async (tx) => {
      const [known] = await tx.select({ id: schema.accounts.id, company: schema.accounts.company }).from(schema.accounts).where(eq(schema.accounts.ruc, ruc));
      if (known) {
        const message = `Ya existe un cliente con ese RUC: ${known.company}.`;
        throw new ConflictException({ message, errors: [{ path: "ruc", code: "cliente_ruc_existe", message }] });
      }
      const accountId = uuidv7();
      await tx.insert(schema.accounts).values({
        id: accountId,
        company: input.company.trim(),
        ruc,
        dv: input.dv.trim(),
        legalRepresentative: input.legalRepresentative?.trim() || null,
        billingEmail: input.billingEmail.trim().toLowerCase(),
        whatsapp: input.whatsapp.trim(),
        leadId: input.leadId ?? null,
        createdBy: by,
        updatedBy: by,
      });

      const c = input.contact;
      const contactId = uuidv7();
      const email = c.email?.trim().toLowerCase() || undefined;
      const phone = c.phone?.trim() || undefined;
      let keycloakUserId: string | undefined;
      let temporaryPassword: string | undefined;
      let portalAccess = false;
      if (input.portalAccess && email) {
        temporaryPassword = KeycloakAdminClient.temporaryPassword();
        const [firstName, ...rest] = c.name.trim().split(" ");
        const user = await this.keycloak.ensureCustomerUser({ email, firstName: firstName ?? c.name, lastName: rest.join(" ") || undefined, roles: ["cliente"], accountId, temporaryPassword });
        if (user.refused) {
          this.log.warn({ contactId, reason: user.refused }, "portal access refused");
          temporaryPassword = undefined;
        } else {
          keycloakUserId = user.id;
          portalAccess = true;
          if (!user.created) temporaryPassword = undefined;
        }
      }
      await tx.insert(schema.contacts).values({ id: contactId, accountId, name: c.name.trim(), role: c.role?.trim() || null, phone: phone ?? null, email: email ?? null, portalAccess, keycloakUserId: keycloakUserId ?? null, createdBy: by, updatedBy: by });
      const keycloakUserIds = keycloakUserId ? [keycloakUserId] : [];
      if (keycloakUserId) await tx.update(schema.accounts).set({ keycloakUserIds }).where(eq(schema.accounts.id, accountId));

      await this.outbox.enqueue(tx, CuentaCreada, {
        accountId,
        company: input.company.trim(),
        ruc,
        dv: input.dv.trim(),
        ...(input.leadId ? { leadId: input.leadId } : {}),
        billingEmail: input.billingEmail.trim().toLowerCase(),
        whatsapp: input.whatsapp.trim(),
        contacts: [{ contactId, name: c.name.trim(), ...(c.role?.trim() ? { role: c.role.trim() } : {}), ...(phone ? { phone } : {}), ...(email ? { email } : {}), portalAccess, ...(keycloakUserId ? { keycloakUserId } : {}), ...(temporaryPassword ? { temporaryPassword } : {}) }],
        sites: [],
        keycloakUserIds,
        origin: "manual",
        welcome: input.welcome,
      });
      this.log.info({ accountId, portalAccess }, "customer registered by hand");
      return { id: accountId, portalAccess };
    });
  }

  /**
   * «Nuevo lead»: the company typed there becomes a customer when no customer has that name (accents, case and
   * punctuation ignored). Fiscal data stays pending (RUC `PEND-…`) until it is completed on the customer page.
   */
  async ensureQuick(input: { company: string; contact: { name: string; phone?: string | undefined; email?: string | undefined } }, actor: AuthUser | undefined): Promise<{ id: string; created: boolean }> {
    const key = foldName(input.company);
    const known = await this.db.select({ id: schema.accounts.id, company: schema.accounts.company }).from(schema.accounts);
    const same = known.find((a) => foldName(a.company) === key);
    if (same) return { id: same.id, created: false };
    const email = input.contact.email?.trim() || undefined;
    const phone = input.contact.phone?.trim() || undefined;
    const r = await this.createManual(
      {
        company: input.company,
        ruc: `${PENDING_RUC_PREFIX}${uuidv7().slice(-8).toUpperCase()}`,
        dv: "0",
        billingEmail: email ?? PENDING_EMAIL,
        whatsapp: phone && phone.replace(/\D+/g, "").length >= 6 ? phone : PENDING_WHATSAPP,
        contact: { name: input.contact.name, phone, email },
        portalAccess: false,
        welcome: false,
      },
      actor,
    );
    return { id: r.id, created: true };
  }

  /** Company and fiscal data of a customer (completing a «Nuevo lead» one, or a correction); consumers get the new snapshot. */
  async updateFiscal(id: string, input: FiscalInput, actor: AuthUser | undefined): Promise<{ id: string }> {
    const by = actor?.email ?? actor?.name ?? actor?.sub ?? "erp";
    const ruc = input.ruc.trim().toUpperCase();
    return this.db.transaction(async (tx) => {
      const [row] = await tx.select({ id: schema.accounts.id }).from(schema.accounts).where(eq(schema.accounts.id, id));
      if (!row) throw new NotFoundException({ message: "Cliente no encontrado." });
      const [other] = await tx.select({ company: schema.accounts.company }).from(schema.accounts).where(and(eq(schema.accounts.ruc, ruc), ne(schema.accounts.id, id)));
      if (other) {
        const message = `Ya existe un cliente con ese RUC: ${other.company}.`;
        throw new ConflictException({ message, errors: [{ path: "ruc", code: "cliente_ruc_existe", message }] });
      }
      const now = new Date();
      await tx
        .update(schema.accounts)
        .set({ company: input.company.trim(), ruc, dv: input.dv.trim(), legalRepresentative: input.legalRepresentative?.trim() || null, billingEmail: input.billingEmail.trim().toLowerCase(), whatsapp: input.whatsapp.trim(), updatedAt: now, updatedBy: by })
        .where(eq(schema.accounts.id, id));
      await this.publishSnapshot(tx, id, "republish", { occurredAt: now, actor: { kind: "system" } });
      this.log.info({ accountId: id }, "customer fiscal data updated");
      return { id };
    });
  }

  /**
   * Daily job: 60-day notices and automatic renewals (brief §7, promise "contrato 12 meses"), then the accounts whose
   * last contract in force reached its effective end (closeEndedAccounts). A1: `contractId` limits the pass to that
   * contract and its account (the dev run `POST /dev/jobs/lifecycle`, demo:a1 step 8); the notice carries the number,
   * kind, term and auto-renewal so notificaciones sends one renewal notice per signed contract number (D14, D39).
   */
  async dailyLifecycle(now = new Date(), opts: { contractId?: string | undefined } = {}): Promise<{ notices: number; renewals: number; expiries: number; closedAccounts: number }> {
    let notices = 0;
    let renewals = 0;
    let expiries = 0;
    const candidates = await this.db
      .select()
      .from(schema.contracts)
      .where(
        and(
          inArray(schema.contracts.status, ["activo", "por_vencer", "renovado"]),
          lte(schema.contracts.endAt, new Date(now.getTime() + 61 * 86_400_000)),
          ...(opts.contractId ? [eq(schema.contracts.id, opts.contractId)] : []),
        ),
      );
    for (const c of candidates) {
      await this.db.transaction(async (tx) => {
        if (noticeDue(c, now)) {
          await tx.update(schema.contracts).set({ status: "por_vencer", noticeSentAt: now, updatedAt: now, updatedBy: "system" }).where(eq(schema.contracts.id, c.id));
          await this.outbox.enqueue(tx, ContratoPorVencer, {
            accountId: c.accountId,
            contractId: c.id,
            endAt: c.endAt.toISOString(),
            daysLeft: daysLeft(c.endAt, now),
            number: c.number,
            kind: c.kind,
            termMonths: c.termMonths,
            autoRenew: c.autoRenew,
          });
          notices++;
        }
        if (renewalDue(c, now)) {
          const newEnd = renew(c);
          await tx.update(schema.contracts).set({ status: "renovado", endAt: newEnd, noticeSentAt: null, renewedCount: c.renewedCount + 1, updatedAt: now, updatedBy: "system" }).where(eq(schema.contracts.id, c.id));
          await this.outbox.enqueue(tx, ContratoRenovado, { accountId: c.accountId, contractId: c.id, newEndAt: newEnd.toISOString() });
          renewals++;
        }
        if (expiryDue(c, now)) {
          // A3: a "productos" row with only one-time lines ends at the end of its term, without a renewal or a charge
          const [locked] = await tx.select().from(schema.contracts).where(eq(schema.contracts.id, c.id)).for("update");
          if (locked && expiryDue(locked, now)) {
            await tx
              .update(schema.contracts)
              .set({ status: "cancelado", cancelledAt: now, effectiveEndAt: locked.endAt, withinGuarantee: false, cancelReason: "vencimiento", updatedAt: now, updatedBy: "system" })
              .where(eq(schema.contracts.id, c.id));
            await this.outbox.enqueue(tx, ContratoCancelado, {
              accountId: c.accountId,
              contractId: c.id,
              kind: locked.kind,
              cancelledAt: now.toISOString(),
              effectiveAt: locked.endAt.toISOString(),
              withinGuarantee: false,
              reason: "vencimiento",
              exit: "no_renovacion",
              renewedCount: locked.renewedCount,
              number: locked.number,
            });
            expiries++;
          }
        }
      });
    }
    if (opts.contractId) {
      const [target] = await this.db.select({ accountId: schema.contracts.accountId }).from(schema.contracts).where(eq(schema.contracts.id, opts.contractId)).limit(1);
      const closedAccounts = target ? await this.closeEndedAccounts({ accountId: target.accountId }, now) : 0;
      return { notices, renewals, expiries, closedAccounts };
    }
    const closedAccounts = await this.closeEndedAccounts({}, now);
    return { notices, renewals, expiries, closedAccounts };
  }

  /**
   * Part of the daily job: an account whose last contract in force reached its effective end (a cancellation outside
   * the guarantee serves the term to its end) becomes `cancelado` and emits `cuenta.actualizada {reason "estado"}`
   * (trap #45, F13.5). Each account in its own transaction, with cancel()'s lock order and the rule re-checked under
   * the locks, so a run twice or concurrent with a cancellation or an onboarding changes an account once.
   * `accountId` limits the pass to one account.
   */
  async closeEndedAccounts(opts: { accountId?: string | undefined } = {}, now = new Date()): Promise<number> {
    const term = { status: schema.contracts.status, effectiveEndAt: schema.contracts.effectiveEndAt, withinGuarantee: schema.contracts.withinGuarantee };
    // accounts still open that have a contract whose service already ended; the rest of their contracts decides
    const candidates = (
      await this.db
        .selectDistinct({ accountId: schema.contracts.accountId })
        .from(schema.contracts)
        .innerJoin(schema.accounts, eq(schema.accounts.id, schema.contracts.accountId))
        .where(
          and(
            eq(schema.contracts.status, "cancelado"),
            lte(schema.contracts.effectiveEndAt, now),
            ne(schema.accounts.status, "cancelado"),
            ...(opts.accountId ? [eq(schema.accounts.id, opts.accountId)] : []),
          ),
        )
    ).map((r) => r.accountId);
    if (candidates.length === 0) return 0;
    const terms = await this.db.select({ accountId: schema.contracts.accountId, ...term }).from(schema.contracts).where(inArray(schema.contracts.accountId, candidates));
    const ended = candidates.filter((id) => serviceEnded(terms.filter((t) => t.accountId === id), now));
    let closed = 0;
    for (const accountId of ended) {
      const changed = await this.db.transaction(async (tx) => {
        const contracts = await tx.select(term).from(schema.contracts).where(eq(schema.contracts.accountId, accountId)).for("share");
        const [account] = await tx.select({ status: schema.accounts.status }).from(schema.accounts).where(eq(schema.accounts.id, accountId)).for("update");
        if (!account || account.status === "cancelado" || !serviceEnded(contracts, now)) return false;
        await tx.update(schema.accounts).set({ status: "cancelado", updatedAt: now, updatedBy: "system" }).where(eq(schema.accounts.id, accountId));
        await this.publishSnapshot(tx, accountId, "estado", { actor: { kind: "system" } });
        return true;
      });
      if (changed) closed++;
    }
    if (closed > 0) this.log.info({ closed }, "accounts whose last contract reached its effective end set to cancelado");
    return closed;
  }

  /**
   * Records a cancellation (Phase 4: with the exit kind and the last day of service, CONTRACT §7.2.2 and F12; the rules
   * are `cancellationPlan`). Inside the 30-day guarantee it is effective now (exit `garantia`); `no_renovacion` serves
   * the term to its end; an early exit (`anticipada`, `salida_sla`, `incumplimiento_proveedor`) ends the service at
   * 00:00 Panamá after the date given. When no contract of the account is in force any more the account becomes
   * `cancelado` and `cuenta.actualizada {reason "estado"}` tells mesa, integraciones and notificaciones (trap #45, F13.5);
   * an account that still has service stays as it is until closeEndedAccounts() closes it at the effective end.
   * `input` may be a bare reason (Phase-2/3 callers). An actor without the admin role cannot record a breach by Vijor;
   * no actor (system, dev run) counts as admin.
   */
  async cancel(contractId: string, input: string | CancelInput | undefined, actor: AuthUser | undefined, now = new Date()): Promise<CancelResult> {
    const body: CancelInput = typeof input === "string" ? { reason: input } : (input ?? {});
    const reason = body.reason;
    return this.db.transaction(async (tx) => {
      const [c] = await tx.select().from(schema.contracts).where(eq(schema.contracts.id, contractId)).for("update");
      if (!c) throw new NotFoundException(`contract ${contractId} not found`);
      if (c.status === "cancelado") throw new ConflictException("already cancelled");
      const resold = Array.isArray(c.resoldLinkSites) ? c.resoldLinkSites : [];
      if (c.kind === "internet" && resold.length > 0 && body.terminationReviewed !== true) {
        throw new ConflictException({
          message: TERMINATION_REQUIRED_MESSAGE,
          errors: [{ path: "terminationReviewed", code: "calculo_terminacion_requerido", message: TERMINATION_REQUIRED_MESSAGE }],
        });
      }
      // A3: the first-month guarantee never covers the "productos" row
      const plan = cancellationPlan(c, { ...body, byAdmin: !actor || actor.roles.includes("admin"), guarantee: c.kind !== "productos" }, now);
      if (!plan.ok) {
        const err = { message: plan.message, errors: [{ path: plan.status === 403 ? "exit" : errorPath(plan.code), code: plan.code, message: plan.message }] };
        throw plan.status === 403 ? new ForbiddenException(err) : new BadRequestException(err);
      }
      // the account row serializes cancellations of the same account, so "no contract in force left" is seen exactly once
      const [account] = await tx.select({ status: schema.accounts.status }).from(schema.accounts).where(eq(schema.accounts.id, c.accountId)).for("update");
      const guarantee = plan.withinGuarantee;
      const effectiveAt = plan.effectiveAt;
      const by = actor?.sub ?? "system";
      await tx
        .update(schema.contracts)
        .set({ status: "cancelado", autoRenew: false, cancelledAt: now, effectiveEndAt: effectiveAt, withinGuarantee: guarantee, cancelReason: reason ?? null, updatedAt: now, updatedBy: by })
        .where(eq(schema.contracts.id, contractId));
      // this contract included (own write); outside the guarantee it stays in force until its effective end
      const contracts = await tx
        .select({ status: schema.contracts.status, effectiveEndAt: schema.contracts.effectiveEndAt, withinGuarantee: schema.contracts.withinGuarantee })
        .from(schema.contracts)
        .where(eq(schema.contracts.accountId, c.accountId));
      // (guarantee cancellations count as ended at once: concurrent cancellations may carry their `now` in either order)
      const statusChanged = account !== undefined && account.status !== "cancelado" && serviceEnded(contracts, now);
      if (statusChanged) await tx.update(schema.accounts).set({ status: "cancelado", updatedAt: now, updatedBy: by }).where(eq(schema.accounts.id, c.accountId));
      const opts: EnqueueOptions = { actor: actor ? { kind: "user", id: actor.sub } : { kind: "system" } };
      await this.outbox.enqueue(
        tx,
        ContratoCancelado,
        {
          accountId: c.accountId,
          contractId,
          kind: c.kind,
          cancelledAt: now.toISOString(),
          effectiveAt: effectiveAt.toISOString(),
          withinGuarantee: guarantee,
          ...(reason ? { reason } : {}),
          // Phase 4 (CONTRACT §7.2.2): billing computes the termination charge from these
          exit: plan.exit,
          renewedCount: c.renewedCount,
          number: c.number,
        },
        opts,
      );
      if (statusChanged) await this.publishSnapshot(tx, c.accountId, "estado", opts);
      return { contractId, withinGuarantee: guarantee, effectiveAt: effectiveAt.toISOString(), exit: plan.exit, inputIgnored: plan.inputIgnored };
    });
  }

  /**
   * `facturacion.cuenta.suspendida` / `reactivada` → the account status (P16, CONTRACT §7.2.4). clientes owns the
   * status; mesa, integraciones and notificaciones honour it from `clientes.cuenta.actualizada {reason "estado"}`, published
   * once per change. Lock order of every snapshot writer: the account's contract rows (share), then the account row
   * (update), and the rule (`billingStatusChange`) is decided under the locks: a `cancelado` account never changes and
   * the same status (a redelivery, a replay) is a no-op.
   */
  async applyBillingStatus(tx: ClientesTx, accountId: string, target: "suspendido" | "activo", meta: EventMeta, now = new Date()): Promise<BillingStatusResult> {
    await tx.select({ id: schema.contracts.id }).from(schema.contracts).where(eq(schema.contracts.accountId, accountId)).for("share");
    const [account] = await tx.select({ status: schema.accounts.status }).from(schema.accounts).where(eq(schema.accounts.id, accountId)).for("update");
    if (!account) {
      this.log.warn({ accountId, target }, "billing status for an unknown account; nothing changed");
      return { changed: false, reason: "cuenta_desconocida" };
    }
    const next = billingStatusChange(account.status, target);
    if (next === null) return { changed: false, reason: account.status === "cancelado" ? "cuenta_cancelada" : "sin_cambio", status: account.status };
    await tx.update(schema.accounts).set({ status: next, updatedAt: now, updatedBy: "facturacion" }).where(eq(schema.accounts.id, accountId));
    await this.publishSnapshot(tx, accountId, "estado", { correlationId: meta.correlationId, causationId: meta.causationId, actor: { kind: "system" } });
    this.log.info({ accountId, from: account.status, to: next }, "account status set by billing");
    return { changed: true, status: next };
  }

  /**
   * `POST /admin/republish` (decision 20, F13.5–F13.6): one `clientes.cuenta.actualizada {reason "republish"}` per
   * account, in account-id order, 50 accounts per transaction. Rebuilds read models older than the 30-day stream
   * retention; `cuenta.creada` is never re-emitted (no welcome, no password). Every event carries `occurredAt = now`,
   * never later than the state it describes, so a consumer's `last_event_at` guard keeps any newer change.
   */
  async republish(actor?: AuthUser, now = new Date()): Promise<{ accounts: number }> {
    const opts: EnqueueOptions = { occurredAt: now, actor: actor ? { kind: "user", id: actor.sub } : { kind: "system" } };
    let emitted = 0;
    let skipped = 0;
    let after: string | undefined;
    for (;;) {
      const page = await this.db
        .select({ id: schema.accounts.id })
        .from(schema.accounts)
        .where(after ? gt(schema.accounts.id, after) : undefined)
        .orderBy(asc(schema.accounts.id))
        .limit(REPUBLISH_BATCH);
      const ids = page.map((r) => r.id);
      if (ids.length === 0) break;
      const n = await this.db.transaction(async (tx) => {
        await tx.select({ id: schema.contracts.id }).from(schema.contracts).where(inArray(schema.contracts.accountId, ids)).for("share");
        await tx.select({ id: schema.accounts.id }).from(schema.accounts).where(inArray(schema.accounts.id, ids)).for("share");
        const rows = await tx.query.accounts.findMany({ where: inArray(schema.accounts.id, ids), orderBy: [asc(schema.accounts.id)], with: { contacts: true, sites: true, contracts: true } });
        let count = 0;
        for (const a of rows) if (await this.enqueueSnapshot(tx, a, "republish", opts)) count++;
        return count;
      });
      emitted += n;
      skipped += ids.length - n;
      after = ids[ids.length - 1];
      if (ids.length < REPUBLISH_BATCH) break;
    }
    this.log.info({ accounts: emitted, skipped }, "accounts republished as clientes.cuenta.actualizada");
    return { accounts: emitted };
  }

  /**
   * Phase 8 (ADR-0016, CONTRACT §6.9): `integraciones.uso.mensual` (Vijor NetOps' monthly usage) →
   * `contract_user_counts` (F12.3, REQ-14). counted = `devicesCounted` (`countedFromUsage`: the signed contract bills
   * the device count; `usersCounted`/`servers` are informative and stay in integraciones). The newest support contract
   * active at `now` carries the count; billed = max(contracted users, counted). `clientes.usuarios.actualizados
   * {source "netops_count"}` leaves only when the count is new or changed for the period and the new or the previous
   * count exceeds the contract (Phase 4: a recount back to the plan publishes, so billing drops a stale higher count),
   * so a redelivery, a replay of the durable, a NetOps correction (`revision`) with the same number publishes nothing
   * (C5). A Phase ≤ 7 `rmm` row of the same period is taken over (source becomes `netops`).
   */
  async applyUsage(tx: ClientesTx, p: PayloadOf<typeof IntegracionUsoMensual>, meta: EventMeta, now = new Date()): Promise<UsageCountResult> {
    const counted = countedFromUsage(p);
    const candidates = await tx
      .select()
      .from(schema.contracts)
      .where(and(eq(schema.contracts.accountId, p.accountId), eq(schema.contracts.kind, "soporte")));
    const contract = billingContractAt(candidates, now);
    if (!contract) {
      this.log.info({ accountId: p.accountId, period: p.period, counted, revision: p.revision }, "NetOps usage for an account without an active support contract; nothing recorded");
      return { recorded: false, reason: "sin_contrato_soporte" };
    }
    const { billed } = userCountOutcome(contract.users, counted);
    const inserted = await tx
      .insert(schema.contractUserCounts)
      .values({ id: uuidv7(), contractId: contract.id, period: p.period, counted, billed, source: "netops" })
      .onConflictDoNothing({ target: [schema.contractUserCounts.contractId, schema.contractUserCounts.period] })
      .returning({ id: schema.contractUserCounts.id });
    let previous: number | null = null;
    if (inserted.length === 0) {
      const [row] = await tx
        .select()
        .from(schema.contractUserCounts)
        .where(and(eq(schema.contractUserCounts.contractId, contract.id), eq(schema.contractUserCounts.period, p.period)))
        .for("update");
      if (row) {
        previous = row.counted;
        if (row.counted !== counted || row.billed !== billed || row.source !== "netops") {
          await tx.update(schema.contractUserCounts).set({ counted, billed, source: "netops" }).where(eq(schema.contractUserCounts.id, row.id));
        }
      }
    }
    const published = shouldPublishUserCount(contract.users, counted, previous);
    if (published) {
      await this.outbox.enqueue(
        tx,
        UsuariosActualizados,
        { accountId: p.accountId, contractId: contract.id, period: p.period, users: counted, contractedUsers: contract.users, billedUsers: billed, source: "netops_count" },
        { correlationId: meta.correlationId, causationId: meta.causationId },
      );
    }
    return { recorded: true, contractId: contract.id, counted, billed, published };
  }

  /** `GET /accounts/:id/user-counts`: every recorded month of the account's support contracts, newest period first. */
  async userCounts(accountId: string): Promise<UserCountView[]> {
    const account = await this.db.query.accounts.findFirst({ where: eq(schema.accounts.id, accountId), columns: { id: true } });
    if (!account) throw new NotFoundException({ message: "cuenta no encontrada", errors: [{ path: "", code: "account_unknown", message: "cuenta no encontrada" }] });
    const rows = await this.db
      .select({
        contractId: schema.contractUserCounts.contractId,
        period: schema.contractUserCounts.period,
        counted: schema.contractUserCounts.counted,
        billed: schema.contractUserCounts.billed,
        source: schema.contractUserCounts.source,
        approved: schema.contractUserCounts.approved,
        createdAt: schema.contractUserCounts.createdAt,
      })
      .from(schema.contractUserCounts)
      .innerJoin(schema.contracts, eq(schema.contracts.id, schema.contractUserCounts.contractId))
      .where(eq(schema.contracts.accountId, accountId))
      .orderBy(desc(schema.contractUserCounts.period), desc(schema.contractUserCounts.createdAt));
    return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
  }

  /** `GET /dev/outbox` (N23): recent outbox rows of the given (already allow-listed) subjects, newest first. */
  async devOutbox(subjects: string[], limit: number): Promise<DevOutboxRow[]> {
    const rows = await this.db.select().from(schema.outbox).where(inArray(schema.outbox.subject, subjects)).orderBy(desc(schema.outbox.occurredAt)).limit(limit);
    return rows.map((r) => ({
      id: r.id,
      subject: r.subject,
      occurredAt: r.occurredAt.toISOString(),
      publishedAt: r.publishedAt ? r.publishedAt.toISOString() : null,
      payload: payloadOf(r.envelope),
    }));
  }

  async list(status?: string, limit = 100) {
    const rows = await this.db.query.accounts.findMany({
      where: status ? eq(schema.accounts.status, status as "activo" | "suspendido" | "cancelado") : undefined,
      orderBy: [desc(schema.accounts.createdAt)],
      limit,
      with: { contracts: { columns: { id: true, kind: true, planName: true, users: true, status: true, endAt: true, monthlyTotal: true } } },
    });
    return rows.map((r) => ({ ...r, contracts: r.contracts.map(money2) }));
  }

  async get(id: string) {
    const a = await this.db.query.accounts.findFirst({ where: eq(schema.accounts.id, id), with: { contacts: { orderBy: [asc(schema.contacts.createdAt)] }, sites: true, contracts: { orderBy: [asc(schema.contracts.createdAt)] } } });
    if (!a) throw new NotFoundException(`account ${id} not found`);
    return { ...a, contracts: a.contracts.map(money2) };
  }

  listContracts(status?: string) {
    return this.db.query.contracts.findMany({
      where: status ? eq(schema.contracts.status, status as "activo" | "por_vencer" | "renovado" | "cancelado") : undefined,
      orderBy: [desc(schema.contracts.createdAt)],
      limit: 200,
      with: { account: { columns: { id: true, company: true, ruc: true } } },
    });
  }

  /**
   * Dev portal fixture only (Phase 5): gives a contact the portal user the fixture re-bound to this account (an orphan
   * whose account was deleted). Contact gets portal access, the account lists the user, and read models get the
   * new contact state through `cuenta.actualizada {reason "republish"}` (a refresh, no side effect). Takes the
   * snapshot lock order (contracts, then the account). Idempotent.
   */
  async bindPortalUser(tx: ClientesTx, accountId: string, contactId: string, keycloakUserId: string, actor: string, now = new Date()): Promise<void> {
    await tx.select({ id: schema.contracts.id }).from(schema.contracts).where(eq(schema.contracts.accountId, accountId)).for("share");
    const [account] = await tx.select().from(schema.accounts).where(eq(schema.accounts.id, accountId)).for("update");
    if (!account) throw new NotFoundException({ message: "cuenta no encontrada", errors: [{ path: "", code: "account_unknown", message: "cuenta no encontrada" }] });
    const [contact] = await tx
      .select({ keycloakUserId: schema.contacts.keycloakUserId, portalAccess: schema.contacts.portalAccess })
      .from(schema.contacts)
      .where(and(eq(schema.contacts.id, contactId), eq(schema.contacts.accountId, accountId)));
    if (!contact) throw new NotFoundException({ message: "contacto no encontrado", errors: [{ path: "", code: "contact_unknown", message: "contacto no encontrado" }] });
    const ids = new Set<string>((account.keycloakUserIds as string[]) ?? []);
    if (contact.keycloakUserId === keycloakUserId && contact.portalAccess && ids.has(keycloakUserId)) return;
    ids.add(keycloakUserId);
    await tx.update(schema.contacts).set({ keycloakUserId, portalAccess: true, updatedAt: now, updatedBy: actor }).where(eq(schema.contacts.id, contactId));
    await tx.update(schema.accounts).set({ keycloakUserIds: [...ids], updatedAt: now, updatedBy: actor }).where(eq(schema.accounts.id, accountId));
    await this.publishSnapshot(tx, accountId, "republish", { occurredAt: now, actor: { kind: "system" } });
  }

  /** Reads one account inside `tx` (this transaction's own writes included) and emits its snapshot. */
  private async publishSnapshot(tx: ClientesTx, accountId: string, reason: SnapshotReason, opts: EnqueueOptions): Promise<boolean> {
    const a = await tx.query.accounts.findFirst({ where: eq(schema.accounts.id, accountId), with: { contacts: true, sites: true, contracts: true } });
    return a ? this.enqueueSnapshot(tx, a, reason, opts) : false;
  }

  /** A row that cannot be represented is logged and skipped: it never blocks an onboarding, a cancellation or a batch. */
  private async enqueueSnapshot(tx: ClientesTx, a: SnapshotAccountRow, reason: SnapshotReason, opts: EnqueueOptions): Promise<boolean> {
    const snapshot = accountSnapshot(a, reason);
    if (!snapshot.ok) {
      this.log.error({ accountId: a.id, reason, issues: snapshot.issues }, "account snapshot does not validate; clientes.cuenta.actualizada not emitted");
      return false;
    }
    await this.outbox.enqueue(tx, CuentaActualizada, snapshot.payload, opts);
    return true;
  }
}

/** numeric(12,2) read through a relational query (`with`) comes back via JSON, so 40.50 → "40.5" and 0.00 → "0": the API keeps 2 decimals. */
function money2<T extends { monthlyTotal: string }>(c: T): T {
  return { ...c, monthlyTotal: Number(c.monthlyTotal).toFixed(2) };
}
