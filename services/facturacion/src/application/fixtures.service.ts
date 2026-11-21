import { Inject, Injectable } from "@nestjs/common";
import type { PriceTerms } from "@vijor/events";
import { DB } from "@vijor/service-kit";
import { and, desc, eq } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { addMonths } from "../domain/time.js";
import * as schema from "../infrastructure/db/index.js";

import { InvoicingService } from "./invoicing.service.js";
import { MethodsService } from "./methods.service.js";
import { PacService } from "./pac.service.js";
import { SettingsService } from "./settings.service.js";
import { SubscriptionsService } from "./subscriptions.service.js";
import { type FactDb, oneAccount } from "./support.js";

/** The built-in sample snapshot S1 of CONTRACT §5.4 (Negocio 17 users + Conecta 1 site, combo 10 %): full month 484.18. */
export function samplePriceTerms(at: Date): PriceTerms {
  return {
    pricedAt: at.toISOString(),
    currency: "USD",
    itbmsRate: "0.07",
    supportPlan: { code: "negocio", name: "Negocio", price: "375.00", maxUsers: 15, visitsIncluded: 1 },
    internetPlan: { code: "conecta", name: "Conecta: internet gestionado por sede", pricePerSite: "79.00" },
    extraUserPrice: "20.00",
    extraVisitPrice: "40.00",
    installationValue: "200.00",
    installationWaived: true,
    comboPercent: "10.00",
    slaCreditPercent: "10.00",
    slaCreditCapPercent: "100.00",
  };
}
export const SAMPLE_USERS = 17;
export const SAMPLE_MONTHLY_TOTAL = "484.18";

/**
 * `POST /dev/fixtures/billing` (§17 M13, dev/test): a held TEST account with the S1 subscription, one emitted
 * simulated invoice and an open payment-method setup, for the e2e specs. Goes through the real application paths.
 */
@Injectable()
export class FixturesService {
  constructor(
    @Inject(DB) private readonly db: FactDb,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(SubscriptionsService) private readonly subs: SubscriptionsService,
    @Inject(InvoicingService) private readonly invoicing: InvoicingService,
    @Inject(PacService) private readonly pac: PacService,
    @Inject(MethodsService) private readonly methods: MethodsService,
  ) {}

  /**
   * With `existingAccountId` (Phase 5 §5.3, e.g. the account of a clientes portal fixture) the account is reused:
   * `account_rm` is inserted from the body only when missing (with an epoch `last_event_at`, so clientes' own events
   * still win), the account is held, and a second call finds the S1 subscription already active (idempotent).
   */
  async billing(company: string, now = new Date(), existingAccountId?: string) {
    const accountId = existingAccountId ?? uuidv7();
    const salesContractId = uuidv7();
    const pt = samplePriceTerms(now);
    const meta = { correlationId: uuidv7(), causationId: uuidv7(), occurredAt: now.toISOString() };
    const endAt = addMonths(now, 12).toISOString();
    const subscriptionId = await this.db.transaction(async (tx) => {
      await this.settings.setHold(tx, { on: true, accountId });
      if (existingAccountId) {
        const [active] = await tx
          .select({ id: schema.subscriptions.id })
          .from(schema.subscriptions)
          .where(and(eq(schema.subscriptions.accountId, accountId), eq(schema.subscriptions.status, "activa")))
          .orderBy(desc(schema.subscriptions.startAt))
          .limit(1);
        if (active) return active.id;
      }
      await tx
        .insert(schema.accountRm)
        .values({
          accountId,
          company,
          ruc: `TEST-${accountId.slice(-8)}`,
          dv: "00",
          billingEmail: "facturas@vijor.test",
          whatsapp: `5076${String(Date.now()).slice(-7)}`,
          status: "activo",
          lastEventAt: existingAccountId ? new Date(0) : now,
        })
        .onConflictDoNothing();
      const base = {
        accountId,
        salesContractId,
        visitsIncluded: 1,
        slaPolicy: { responseMin: 120, onsiteNextBusinessDay: true },
        startAt: now.toISOString(),
        endAt,
        autoRenew: true,
        priceTerms: pt,
        termMonths: 12,
        templateVersion: "2026-11-A1",
        signedMonthlyTotal: { amount: SAMPLE_MONTHLY_TOTAL, currency: "USD" as const },
      };
      const r = await this.subs.onContractActivated(tx, { ...base, contractId: uuidv7(), kind: "soporte", planCode: "negocio", planName: "Negocio", users: SAMPLE_USERS }, meta);
      await this.subs.onContractActivated(tx, { ...base, contractId: uuidv7(), kind: "internet", planCode: "conecta", planName: "Conecta", users: 0, sites: ["TEST Sede principal"] }, meta);
      if (!r) throw new Error("fixture subscription not created");
      return r.subscriptionId;
    });
    await this.db.transaction((tx) => this.invoicing.issueForAccount(tx, accountId, now));
    await this.pac.submitPac(now, oneAccount(accountId));
    await this.pac.renderAndEmit(now, oneAccount(accountId));
    const [inv] = await this.db.select().from(schema.invoices).where(eq(schema.invoices.accountId, accountId)).orderBy(desc(schema.invoices.issuedAt)).limit(1);
    let [setup] = await this.db
      .select()
      .from(schema.paymentSetups)
      .where(and(eq(schema.paymentSetups.accountId, accountId), eq(schema.paymentSetups.status, "pendiente")))
      .orderBy(desc(schema.paymentSetups.createdAt))
      .limit(1);
    // a reused account whose open setup was used or expired gets a fresh silent one (no medio_pago.solicitado)
    if (!setup && existingAccountId) setup = (await this.db.transaction((tx) => this.methods.portalSetup(tx, accountId, "system", now))).setup;
    if (!inv || !setup) throw new Error("fixture invoice or setup missing");
    return { accountId, subscriptionId, invoiceId: inv.id, invoiceNumber: inv.number, invoiceStatus: inv.status, invoiceToken: inv.publicToken, setupId: setup.id, setupToken: setup.publicToken };
  }
}
