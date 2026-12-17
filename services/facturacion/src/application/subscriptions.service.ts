import { Inject, Injectable } from "@nestjs/common";
import type { ContratoActivado, ContratoRenovado, InstalacionAceptada, PayloadOf, PriceTerms } from "@vijor/events";
import { ENV, LOGGER, type Logger } from "@vijor/service-kit";
import { and, eq, gt, inArray, isNull, or } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import type { ComponentFacts } from "../domain/recurring.js";
import { type BillingTerms, TermsError, termsOf } from "../domain/terms.js";
import { addMonths } from "../domain/time.js";
import * as schema from "../infrastructure/db/index.js";

import { MethodsService } from "./methods.service.js";
import { SettingsService } from "./settings.service.js";
import type { EventMeta, FactTx } from "./support.js";

export type SubscriptionRow = typeof schema.subscriptions.$inferSelect;
export type ComponentRow = typeof schema.subscriptionComponents.$inferSelect;

/** Terms of a subscription row (null = sin_terminos or an unreadable snapshot). */
export function termsOfRow(sub: Pick<SubscriptionRow, "priceTerms">): BillingTerms | null {
  if (!sub.priceTerms) return null;
  try {
    return termsOf(sub.priceTerms as PriceTerms);
  } catch (err) {
    if (err instanceof TermsError) return null;
    throw err;
  }
}

export function factsOf(c: ComponentRow): ComponentFacts {
  return {
    componentId: c.id,
    subscriptionId: c.subscriptionId,
    kind: c.kind,
    startAt: c.startAt,
    effectiveEndAt: c.effectiveEndAt,
    contractUsers: c.contractUsers,
    sites: Array.isArray(c.sites) ? (c.sites as string[]) : [],
  };
}

/** §17 H7: any component of the account `activo` with no end or an end after `now`. */
export function inForce(components: readonly Pick<ComponentRow, "status" | "effectiveEndAt">[], now: Date): boolean {
  return components.some((c) => c.status === "activo" && (c.effectiveEndAt === null || c.effectiveEndAt.getTime() > now.getTime()));
}

/**
 * F1: one subscription per signed (ventas) contract, keyed by `sales_contract_id`, with one component per clientes
 * contract row (P1). Terms come only from the `priceTerms` snapshot carried by `clientes.contrato.activado` (P2).
 */
/**
 * Plan B: a contract that needs an installation (an installation line, waived or charged, or an internet component)
 * waits for the signed acta before billing.
 */
export function needsInstallation(terms: { installationValue?: string | null | undefined; installationWaived?: boolean | null | undefined } | null, kind: string): boolean {
  if (kind === "internet") return true;
  if (!terms) return false;
  return terms.installationWaived === true || (terms.installationValue !== null && terms.installationValue !== undefined && Number(terms.installationValue) > 0);
}

@Injectable()
export class SubscriptionsService {
  constructor(
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(MethodsService) private readonly methods: MethodsService,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(ENV) private readonly env: { BILLING_FROM_ACTA?: boolean },
  ) {}

  async onContractActivated(tx: FactTx, p: PayloadOf<typeof ContratoActivado>, meta: EventMeta): Promise<{ subscriptionId: string; created: boolean } | null> {
    if (await this.settings.beforeCutover(tx, meta)) return null;
    const startAt = new Date(p.startAt);
    let created = false;
    let [sub] = await tx.select().from(schema.subscriptions).where(eq(schema.subscriptions.salesContractId, p.salesContractId));
    if (!sub) {
      const terms = p.priceTerms ? safeTerms(p.priceTerms) : null;
      if (p.priceTerms && !terms) this.log.warn({ salesContractId: p.salesContractId }, "unreadable priceTerms: subscription sin_terminos");
      const termMonths = p.termMonths ?? 12;
      const inserted = await tx
        .insert(schema.subscriptions)
        .values({
          id: uuidv7(),
          accountId: p.accountId,
          salesContractId: p.salesContractId,
          contractNumber: p.number ?? null,
          templateVersion: p.templateVersion ?? null,
          priceTerms: terms ? p.priceTerms : null,
          itbmsRate: terms?.itbmsRate ?? null,
          comboPercent: terms?.comboPercent ?? null,
          signedMonthlyTotal: p.signedMonthlyTotal?.amount ?? null,
          slaCreditPercent: terms?.slaCreditPercent ?? null,
          slaCreditCapPercent: terms?.slaCreditCapPercent ?? null,
          installationValue: terms?.installationValue ?? null,
          installationWaived: terms?.installationWaived ?? false,
          termMonths,
          startAt,
          initialEndAt: addMonths(startAt, termMonths),
          endAt: new Date(p.endAt),
          // Plan B (Pablo 16-12): a contract with an installation is billed from the signed acta, not from the signature
          status: terms ? (this.env.BILLING_FROM_ACTA === true && needsInstallation(terms, p.kind) ? "por_instalar" : "activa") : "sin_terminos",
          correlationId: meta.correlationId,
          createdBy: "system",
          updatedBy: "system",
        })
        .onConflictDoNothing()
        .returning();
      created = inserted.length > 0;
      [sub] = created ? inserted : await tx.select().from(schema.subscriptions).where(eq(schema.subscriptions.salesContractId, p.salesContractId));
    }
    if (!sub) throw new Error(`subscription for ${p.salesContractId} not found after insert`);
    await tx
      .insert(schema.subscriptionComponents)
      .values({
        id: uuidv7(),
        subscriptionId: sub.id,
        accountId: p.accountId,
        contractId: p.contractId,
        kind: p.kind,
        planCode: p.planCode,
        planName: p.planName ?? p.planCode,
        contractUsers: p.users,
        sites: p.sites ?? [],
        startAt,
        createdBy: "system",
        updatedBy: "system",
      })
      .onConflictDoNothing();
    if (created && (sub.status === "activa" || sub.status === "por_instalar")) await this.methods.ensureSetup(tx, p.accountId, "alta", new Date(), meta.correlationId);
    return { subscriptionId: sub.id, created };
  }

  /**
   * Plan B: `mesa.instalacion.aceptada` → every `por_instalar` subscription of the account starts at the acta's date
   * (term, initial end and components move with it) and becomes `activa`.
   */
  async onInstallationAccepted(tx: FactTx, p: PayloadOf<typeof InstalacionAceptada>): Promise<number> {
    const at = new Date(p.at);
    const subs = await tx.select().from(schema.subscriptions).where(and(eq(schema.subscriptions.accountId, p.accountId), eq(schema.subscriptions.status, "por_instalar")));
    for (const s of subs) {
      const end = addMonths(at, s.termMonths);
      await tx.update(schema.subscriptions).set({ status: "activa", startAt: at, initialEndAt: end, endAt: end, updatedAt: new Date(), updatedBy: "mesa" }).where(eq(schema.subscriptions.id, s.id));
      await tx.update(schema.subscriptionComponents).set({ startAt: at, updatedAt: new Date(), updatedBy: "mesa" }).where(eq(schema.subscriptionComponents.subscriptionId, s.id));
    }
    if (subs.length > 0) this.log.info({ accountId: p.accountId, acta: p.actaNumber, subscriptions: subs.length }, "installation accepted: billing starts");
    return subs.length;
  }

  /** `clientes.contrato.renovado` → `end_at = newEndAt`, `renewed_count + 1` (once per new end, both rows carry it). */
  async onContractRenewed(tx: FactTx, p: PayloadOf<typeof ContratoRenovado>, meta: EventMeta): Promise<void> {
    if (await this.settings.beforeCutover(tx, meta)) return;
    const [c] = await tx.select().from(schema.subscriptionComponents).where(eq(schema.subscriptionComponents.contractId, p.contractId));
    if (!c) return;
    const newEnd = new Date(p.newEndAt);
    const [sub] = await tx.select().from(schema.subscriptions).where(eq(schema.subscriptions.id, c.subscriptionId));
    if (!sub || sub.endAt.getTime() >= newEnd.getTime()) return;
    await tx
      .update(schema.subscriptions)
      .set({ endAt: newEnd, renewedCount: sub.renewedCount + 1, updatedAt: new Date(), updatedBy: "system" })
      .where(eq(schema.subscriptions.id, sub.id));
  }

  async componentByContract(tx: FactTx, contractId: string): Promise<ComponentRow | undefined> {
    const [c] = await tx.select().from(schema.subscriptionComponents).where(eq(schema.subscriptionComponents.contractId, contractId));
    return c;
  }

  async accountComponents(tx: FactTx, accountId: string): Promise<ComponentRow[]> {
    return tx.select().from(schema.subscriptionComponents).where(eq(schema.subscriptionComponents.accountId, accountId));
  }

  async accountSubscriptions(tx: FactTx, accountId: string): Promise<SubscriptionRow[]> {
    return tx.select().from(schema.subscriptions).where(eq(schema.subscriptions.accountId, accountId)).orderBy(schema.subscriptions.startAt);
  }

  /** §17 H7: does the account still have a service in force at `now`? */
  async serviceInForce(tx: FactTx, accountId: string, now: Date): Promise<boolean> {
    const rows = await tx
      .select({ status: schema.subscriptionComponents.status, effectiveEndAt: schema.subscriptionComponents.effectiveEndAt })
      .from(schema.subscriptionComponents)
      .innerJoin(schema.subscriptions, eq(schema.subscriptions.id, schema.subscriptionComponents.subscriptionId))
      .where(
        and(
          eq(schema.subscriptionComponents.accountId, accountId),
          inArray(schema.subscriptions.status, ["activa", "sin_terminos", "por_instalar"]),
          eq(schema.subscriptionComponents.status, "activo"),
          or(isNull(schema.subscriptionComponents.effectiveEndAt), gt(schema.subscriptionComponents.effectiveEndAt, now)),
        ),
      );
    return inForce(rows, now);
  }
}

function safeTerms(pt: PriceTerms): BillingTerms | null {
  try {
    return termsOf(pt);
  } catch (err) {
    if (err instanceof TermsError) return null;
    throw err;
  }
}
