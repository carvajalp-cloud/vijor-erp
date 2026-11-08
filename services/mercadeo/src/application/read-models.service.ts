import { Inject, Injectable } from "@nestjs/common";
import type {
  ContratoActivado,
  ContratoCancelado,
  ContratoFirmado,
  CotizacionAceptada,
  CotizacionEnviada,
  CuentaActualizada,
  CuentaCreada,
  FacturaEmitida,
  LeadActualizado,
  LeadCreado,
  NotaCreditoEmitida,
  PagoRegistrado,
  PayloadOf,
  ReembolsoProcesado,
  VisitaSolicitada,
} from "@vijor/events";
import { ENV } from "@vijor/service-kit";
import { and, eq, isNull, lte } from "drizzle-orm";

import { type RevenueInput, revenueEffect } from "../domain/report.js";
import { isWhatsappCapable } from "../domain/sequence.js";
import { weekdayDateLabel } from "../domain/time.js";
import { campaignOf, classifyTouch, leadTouches, normalizeTouch } from "../domain/touch.js";
import * as schema from "../infrastructure/db/index.js";

import { ContactPointsService } from "./contact-points.service.js";
import { EnrollmentsService } from "./enrollments.service.js";
import { SettingsService } from "./settings.service.js";
import { type EventMeta, type MerEnv, type MerTx, emailAddress, waAddress } from "./support.js";

/** One contract of `account_rm.contracts` (segments: withSupport / withConecta / planCodes). */
export interface AccountContract {
  contractId: string;
  kind: string;
  planCode: string | null;
  status: string;
}

/** D16 (M2): the person initiated contact — site form, or a lead created automatically from an inbound WhatsApp. */
export function initiatedByContact(source: string, actorKind: EventMeta["actorKind"]): boolean {
  return source === "web" || (source === "whatsapp" && actorKind === "system");
}

/** A plan quote (`kind` plan or absent, A1). */
const isPlanQuote = (kind: string | undefined) => kind === undefined || kind === "plan";

/**
 * Read models of mercadeo (CONTRACT D15, D20, D32, F5, F8), fed by events only, each guarded by `last_event_at`
 * where events can arrive out of order. Triggers (enrolments) happen only for post-cutover events of leads that
 * initiated contact. `cuenta.creada.contacts` (temporary passwords) are never read.
 */
@Injectable()
export class ReadModelsService {
  constructor(
    @Inject(ENV) private readonly env: MerEnv,
    @Inject(ContactPointsService) private readonly cps: ContactPointsService,
    @Inject(EnrollmentsService) private readonly enrollments: EnrollmentsService,
    @Inject(SettingsService) private readonly settings: SettingsService,
  ) {}

  private async lead(tx: MerTx, leadId: string) {
    const [row] = await tx.select().from(schema.leadRm).where(eq(schema.leadRm.leadId, leadId));
    return row;
  }

  // ── ventas ──────────────────────────────────────────────────────────────────

  async onLeadCreated(tx: MerTx, p: PayloadOf<typeof LeadCreado>, meta: EventMeta): Promise<void> {
    const at = new Date(meta.occurredAt);
    const source = p.source;
    const hosts = this.env.MARKETING_SITE_HOSTS;
    const { first, last } = leadTouches(p.attribution);
    const firstN = normalizeTouch(first);
    const lastN = normalizeTouch(last);
    const initiated = initiatedByContact(p.source, meta.actorKind);
    const company = p.company?.trim() ? p.company.trim() : null;
    const inserted = await tx
      .insert(schema.leadRm)
      .values({
        leadId: p.leadId,
        tenantId: this.env.TENANT_ID,
        source: p.source,
        channel: p.channel,
        need: p.need,
        stage: "nuevo",
        contactName: p.contact.name,
        company,
        phone: p.contact.phone ?? null,
        email: p.contact.email ?? null,
        consent: p.consent,
        initiatedByContact: initiated,
        leadCreatedAt: at,
        firstTouch: firstN ?? null,
        lastTouch: lastN ?? null,
        firstChannel: classifyTouch(first, source, hosts),
        lastChannel: classifyTouch(last, source, hosts),
        firstCampaign: campaignOf(first) ?? null,
        lastCampaign: campaignOf(last) ?? null,
        lastEventAt: at,
      })
      .onConflictDoNothing()
      .returning({ leadId: schema.leadRm.leadId });
    if (inserted.length === 0) return; // replay of an already-known lead

    // F5.1: contact points — a WhatsApp address only for a WhatsApp-capable number (M4).
    const wa = waAddress(p.contact.phone);
    if (wa && isWhatsappCapable(wa)) await this.cps.upsert(tx, { channel: "whatsapp", address: wa, leadId: p.leadId, name: p.contact.name, company });
    const mail = emailAddress(p.contact.email);
    if (mail) await this.cps.upsert(tx, { channel: "email", address: mail, leadId: p.leadId, name: p.contact.name, company });

    if (initiated && (await this.settings.afterCutover(meta.occurredAt))) {
      await this.enrollments.enroll(tx, { trigger: "lead_nuevo", leadId: p.leadId, enrolledAt: at });
    }
  }

  async onLeadUpdated(tx: MerTx, p: PayloadOf<typeof LeadActualizado>, meta: EventMeta): Promise<void> {
    const at = new Date(meta.occurredAt);
    await tx
      .update(schema.leadRm)
      .set({ stage: p.stage, lastEventAt: at, updatedAt: new Date() })
      .where(and(eq(schema.leadRm.leadId, p.leadId), lte(schema.leadRm.lastEventAt, at)));
  }

  /** D19 (M1): a visit request stops the first sequence at the next tick (`visita_solicitada`); D32 funnel fact. */
  async onVisitRequested(tx: MerTx, p: PayloadOf<typeof VisitaSolicitada>, meta: EventMeta): Promise<void> {
    await tx
      .update(schema.leadRm)
      .set({ visitRequestedAt: new Date(meta.occurredAt), updatedAt: new Date() })
      .where(and(eq(schema.leadRm.leadId, p.leadId), isNull(schema.leadRm.visitRequestedAt)));
  }

  /** F5.2: plan quotes only; enrols `recordatorio_cotizacion` for a lead that initiated contact (post-cutover). */
  async onQuoteSent(tx: MerTx, p: PayloadOf<typeof CotizacionEnviada>, meta: EventMeta): Promise<void> {
    if (!isPlanQuote(p.kind)) return;
    const at = new Date(meta.occurredAt);
    await tx
      .update(schema.leadRm)
      .set({ quoteSentAt: at, updatedAt: new Date() })
      .where(and(eq(schema.leadRm.leadId, p.leadId), isNull(schema.leadRm.quoteSentAt)));
    const lead = await this.lead(tx, p.leadId);
    if (!lead?.initiatedByContact || !(await this.settings.afterCutover(meta.occurredAt))) return;
    const validUntil = new Date(p.validUntil);
    await this.enrollments.enroll(tx, {
      trigger: "cotizacion_enviada",
      leadId: p.leadId,
      quoteId: p.quoteId,
      enrolledAt: at,
      validUntil,
      variables: { cotizacion: p.number, enlace: p.link.url, vence: weekdayDateLabel(validUntil) },
    });
  }

  async onQuoteAccepted(tx: MerTx, p: PayloadOf<typeof CotizacionAceptada>, _meta: EventMeta): Promise<void> {
    if (!isPlanQuote(p.kind)) return;
    await this.enrollments.quoteAccepted(tx, p.leadId, p.quoteId);
  }

  /** D32: contracts count for their own lead (`signedAt` = `signature.at`). */
  async onContractSigned(tx: MerTx, p: PayloadOf<typeof ContratoFirmado>, _meta: EventMeta): Promise<void> {
    await tx
      .insert(schema.contractRm)
      .values({
        salesContractId: p.contractId,
        tenantId: this.env.TENANT_ID,
        leadId: p.leadId,
        number: p.number,
        monthlyTotal: p.monthlyTotal.amount,
        currency: p.monthlyTotal.currency,
        signedAt: new Date(p.signature.at),
      })
      .onConflictDoNothing();
  }

  // ── clientes ────────────────────────────────────────────────────────────────

  /** Account-level fields only (`contacts[]` carry temporary passwords and are never read). */
  private async upsertAccount(
    tx: MerTx,
    a: { accountId: string; leadId?: string | undefined; company: string; status: string; whatsapp: string; billingEmail: string; contracts?: AccountContract[] | undefined },
    meta: EventMeta,
  ): Promise<boolean> {
    const at = new Date(meta.occurredAt);
    const wa = waAddress(a.whatsapp);
    const mail = emailAddress(a.billingEmail);
    const values = {
      accountId: a.accountId,
      tenantId: this.env.TENANT_ID,
      leadId: a.leadId ?? null,
      company: a.company,
      status: a.status,
      whatsapp: wa,
      billingEmail: mail,
      ...(a.contracts ? { contracts: a.contracts } : {}),
      lastEventAt: at,
    };
    const rows = await tx
      .insert(schema.accountRm)
      .values(values)
      .onConflictDoUpdate({
        target: schema.accountRm.accountId,
        set: {
          ...(a.leadId ? { leadId: a.leadId } : {}),
          company: a.company,
          status: a.status,
          whatsapp: wa,
          billingEmail: mail,
          ...(a.contracts ? { contracts: a.contracts } : {}),
          lastEventAt: at,
          updatedAt: new Date(),
        },
        setWhere: lte(schema.accountRm.lastEventAt, at),
      })
      .returning({ accountId: schema.accountRm.accountId });
    if (rows.length === 0) return false;
    if (a.leadId) {
      await tx.update(schema.leadRm).set({ accountId: a.accountId, updatedAt: new Date() }).where(eq(schema.leadRm.leadId, a.leadId));
    }
    if (wa && isWhatsappCapable(wa)) await this.cps.upsert(tx, { channel: "whatsapp", address: wa, accountId: a.accountId, company: a.company });
    if (mail) await this.cps.upsert(tx, { channel: "email", address: mail, accountId: a.accountId, company: a.company });
    return true;
  }

  async onAccountCreated(tx: MerTx, p: PayloadOf<typeof CuentaCreada>, meta: EventMeta): Promise<void> {
    await this.upsertAccount(
      tx,
      { accountId: p.accountId, leadId: p.leadId, company: p.company, status: "activo", whatsapp: p.whatsapp, billingEmail: p.billingEmail },
      meta,
    );
  }

  async onAccountUpdated(tx: MerTx, p: PayloadOf<typeof CuentaActualizada>, meta: EventMeta): Promise<void> {
    const contracts: AccountContract[] = p.contracts.map((c) => ({ contractId: c.contractId, kind: c.kind, planCode: c.planCode, status: c.status }));
    await this.upsertAccount(
      tx,
      { accountId: p.accountId, leadId: p.leadId, company: p.company, status: p.status, whatsapp: p.whatsapp, billingEmail: p.billingEmail, contracts },
      meta,
    );
  }

  private async setContract(tx: MerTx, accountId: string, c: AccountContract, meta: EventMeta): Promise<void> {
    const [acc] = await tx.select().from(schema.accountRm).where(eq(schema.accountRm.accountId, accountId)).for("update");
    if (!acc) return; // cuenta.creada precedes contrato.* in the clientes stream; a missing account is a gap we ignore
    const list = (Array.isArray(acc.contracts) ? (acc.contracts as AccountContract[]) : []).filter((x) => x.contractId !== c.contractId);
    const at = new Date(meta.occurredAt);
    await tx
      .update(schema.accountRm)
      .set({ contracts: [...list, c], updatedAt: new Date(), ...(at > acc.lastEventAt ? { lastEventAt: at } : {}) })
      .where(eq(schema.accountRm.accountId, accountId));
  }

  async onContractActivated(tx: MerTx, p: PayloadOf<typeof ContratoActivado>, meta: EventMeta): Promise<void> {
    await this.setContract(tx, p.accountId, { contractId: p.contractId, kind: p.kind, planCode: p.planCode, status: "activo" }, meta);
  }

  async onContractCancelled(tx: MerTx, p: PayloadOf<typeof ContratoCancelado>, meta: EventMeta): Promise<void> {
    const [acc] = await tx.select().from(schema.accountRm).where(eq(schema.accountRm.accountId, p.accountId));
    const prev = (Array.isArray(acc?.contracts) ? (acc.contracts as AccountContract[]) : []).find((x) => x.contractId === p.contractId);
    await this.setContract(tx, p.accountId, { contractId: p.contractId, kind: p.kind, planCode: prev?.planCode ?? null, status: "cancelado" }, meta);
  }

  // ── facturacion (D32) ───────────────────────────────────────────────────────

  private async revenue(tx: MerTx, docKey: string, accountId: string, input: RevenueInput, at: string): Promise<void> {
    const { net, collected } = revenueEffect(input);
    await tx
      .insert(schema.revenueRm)
      .values({ docKey, tenantId: this.env.TENANT_ID, accountId, kind: input.kind, net, collected, at: new Date(at) })
      .onConflictDoNothing();
  }

  async onInvoiceIssued(tx: MerTx, p: PayloadOf<typeof FacturaEmitida>, _meta: EventMeta): Promise<void> {
    await this.revenue(tx, `factura:${p.invoiceId}`, p.accountId, { kind: "factura", subtotal: p.subtotal.amount, discount: p.discount.amount }, p.issuedAt);
  }

  async onCreditNoteIssued(tx: MerTx, p: PayloadOf<typeof NotaCreditoEmitida>, _meta: EventMeta): Promise<void> {
    await this.revenue(tx, `nota_credito:${p.creditNoteId}`, p.accountId, { kind: "nota_credito", subtotal: p.subtotal.amount }, p.issuedAt);
  }

  async onPaymentRecorded(tx: MerTx, p: PayloadOf<typeof PagoRegistrado>, _meta: EventMeta): Promise<void> {
    await this.revenue(tx, `pago:${p.paymentId}`, p.accountId, { kind: "pago", amount: p.amount.amount, paymentKind: p.kind }, p.paidAt);
  }

  async onRefundProcessed(tx: MerTx, p: PayloadOf<typeof ReembolsoProcesado>, _meta: EventMeta): Promise<void> {
    await this.revenue(tx, `reembolso:${p.refundId}`, p.accountId, { kind: "reembolso", amount: p.amount.amount, status: p.status }, p.at);
  }
}
