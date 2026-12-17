import { randomBytes } from "node:crypto";

import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { CotizacionAceptada, CotizacionEnviada, type EventOf, type PriceTerms, SECURITY_CONTACT_ROLE, type VisitaExtraAnulada, type VisitaExtraRequerida, VisitaExtraRechazada } from "@vijor/events";
import { type AuthUser, type BaseEnv, DB, type Database, ENV, LOGGER, type Logger, OutboxWriter, PdfService, StorageService } from "@vijor/service-kit";
import { and, asc, desc, eq, type SQL } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { normalizeRuc } from "../domain/contract.js";
import { normalizePhone, randomToken } from "../domain/lead.js";
import {
  type AddonSnapshot,
  LINK_ADDON_CODE,
  QUOTE_VALID_DAYS,
  QuoteError,
  type QuoteLine,
  type QuoteRequest,
  buildQuote,
  extraVisitAcceptBy,
  priceTermsOf,
  type QuoteSplit,
  quoteSplit,
} from "../domain/quote.js";
import { publicLines } from "../domain/serviceProposal.js";
import * as schema from "../infrastructure/db/index.js";
import { dateWithWeekday } from "../infrastructure/pdf/layout.js";
import { type QuoteView, quoteHtml } from "../infrastructure/pdf/quote.html.js";

import { CatalogRmService, type VentasTx } from "./catalog-rm.service.js";
import { type AccountDraft, ContractsService } from "./contracts.service.js";
import type { AcceptQuoteBody, ListQuotesQuery, PublicQuantitiesBody, QuoteRequestBody, RejectExtraVisitBody } from "./inputs.js";
import { nextNumber } from "./numbering.js";
import { PipelineService } from "./pipeline.service.js";

type Db = Database<typeof schema>;
export type VentasEnv = BaseEnv & { PUBLIC_SITE_URL: string; EXTRA_VISIT_ACCEPT_LEAD_MIN: number; SIGN_OTP_CHANNELS: Set<string> };

/** A4 (Phase 9): a services proposal travels with its two totals and the channel the salesperson chose. */
export interface SendOptions {
  services?: { proposalNumber: string; mrcTotal: { amount: string; currency: "USD" }; nrcTotal: { amount: string; currency: "USD" }; sellerName?: string };
  channels?: ("whatsapp" | "email")[];
}

export interface RequestContext {
  ip?: string | undefined;
  userAgent?: string | undefined;
}

/** The ids an event-driven write carries (C3: the ticket's correlation travels on). */
export interface EventMeta {
  correlationId: string;
  causationId?: string | undefined;
  occurredAt?: string | undefined;
}

type QuoteRow = typeof schema.quotes.$inferSelect;
type LeadRow = typeof schema.leads.$inferSelect;

/** What an extra-visit quote keeps in `quotes.request` (A1 §3.4 step 8). */
export interface ExtraVisitRequest {
  kind: "visita_extra";
  accountId: string;
  contractId: string;
  ticketId: string;
  ticketNumber?: string | undefined;
  visitId: string;
  scheduledAt: string;
  period: string;
  visitsUsed: number;
  visitsIncluded: number;
  company: string | null;
  contact: { name: string; phone?: string | undefined; email?: string | undefined };
  correlationId: string;
  priceSource: "contrato" | "catalogo";
}

const conflict = (message: string, path = "quote") => new ConflictException({ message, errors: [{ path, message }] });

const MSG = {
  extraOnPlanAccept: "Esta cotización se acepta con el botón «Aceptar la visita adicional».",
  preA1: "Esta cotización ya no está vigente. Escríbenos por WhatsApp y te enviamos una actualizada.",
  planOnExtraAnswer: "Esta cotización se acepta con los datos de tu empresa.",
  alreadyAccepted: "Ya aceptaste esta visita. Si ya no la necesitas, escríbenos por WhatsApp.",
  alreadyRejected: "Nos dijiste que no necesitas esta visita. Si cambiaste de idea, escríbenos por WhatsApp y la agendamos de nuevo.",
  voided: "Esta visita se canceló, así que la cotización ya no aplica.",
  expired: "Ya pasó el plazo para aceptar esta visita. Si todavía la necesitas, escríbenos por WhatsApp y la agendamos de nuevo.",
};

const usd = (amount: string) => ({ amount, currency: "USD" as const });

/** A3 split from the stored values; A4 (Phase 9) from the snapshot's NRC and MRC blocks (a block discount never mixes them). */
function splitOf(q: Pick<QuoteRow, "lines" | "discount" | "total" | "monthlyTotal" | "priceTerms">): QuoteSplit {
  const s = q.priceTerms?.services;
  if (s) return { oneTime: { subtotal: s.nrc.taxable, itbms: s.nrc.itbms, total: s.nrc.total }, monthly: { subtotal: s.mrc.taxable, itbms: s.mrc.itbms, total: s.mrc.total } };
  return quoteSplit({ lines: q.lines as QuoteLine[], discount: q.discount, total: q.total, monthlyTotal: q.monthlyTotal });
}

/** A4: what the public quote page shows of a services proposal — blocks and formulas, never the carrier. */
export function servicesPublicOf(t: PriceTerms | null | undefined) {
  const s = t?.services;
  if (!s) return null;
  return { nrc: s.nrc, mrc: s.mrc, firstPayment: s.firstPayment, contractValue: s.contractValue, termMonths: s.termMonths, usesOwnInternet: s.usesOwnInternet, lines: publicLines(s) };
}

@Injectable()
export class QuotesService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(ENV) private readonly env: VentasEnv,
    @Inject(CatalogRmService) private readonly catalog: CatalogRmService,
    @Inject(PdfService) private readonly pdf: PdfService,
    @Inject(StorageService) private readonly storage: StorageService,
    @Inject(PipelineService) private readonly pipeline: PipelineService,
    @Inject(ContractsService) private readonly contracts: ContractsService,
  ) {}

  /** Resolves catalogue snapshots and prices the request (domain) with its price snapshot (D2). Also used by the ERP preview. */
  async price(body: QuoteRequestBody, now = new Date()): Promise<{ request: QuoteRequest; totals: ReturnType<typeof buildQuote>; terms: PriceTerms }> {
    const req: QuoteRequest = {};
    let extraVisitAddon: AddonSnapshot | undefined;
    if (body.supportPlanCode) {
      const plan = await this.catalog.plan(body.supportPlanCode);
      if (!plan || plan.type !== "soporte") throw new BadRequestException({ message: "validation failed", errors: [{ path: "supportPlanCode", message: "plan de soporte desconocido" }] });
      req.supportPlan = plan;
      req.users = body.users ?? plan.maxUsers;
      req.extraUserAddon = await this.catalog.addon("usuario_adicional");
      extraVisitAddon = await this.catalog.addon("visita_adicional");
    }
    if (body.internetSites && body.internetSites.length > 0) {
      const plans = await this.catalog.plans();
      const internet = plans.find((p) => p.type === "internet");
      if (!internet) throw new BadRequestException({ message: "validation failed", errors: [{ path: "internetSites", message: "no hay plan de internet en el catálogo" }] });
      req.internetPlan = internet;
      req.internetSites = body.internetSites;
      req.comboRule = await this.catalog.comboRule();
    }
    if (body.internetLinks && body.internetLinks.length > 0) {
      // A2: the line's code and name come from catalogo; the price only from sales (the add-on has no list price)
      const linkAddon = await this.catalog.addon(LINK_ADDON_CODE);
      if (!linkAddon) throw new BadRequestException({ message: "validation failed", errors: [{ path: "internetLinks", message: "el catálogo no tiene el enlace de internet (reventa)" }] });
      req.linkAddon = { code: linkAddon.code, name: linkAddon.name };
      req.internetLinks = body.internetLinks;
    }
    if (body.addons && body.addons.length > 0) {
      req.addons = [];
      for (const a of body.addons) {
        if (a.code === LINK_ADDON_CODE) throw new BadRequestException({ message: "validation failed", errors: [{ path: "addons", message: "el enlace de reventa se cotiza por sede (internetLinks)" }] });
        const addon = await this.catalog.addon(a.code);
        if (!addon) throw new BadRequestException({ message: "validation failed", errors: [{ path: "addons", message: `add-on desconocido: ${a.code}` }] });
        req.addons.push({ addon, qty: a.qty });
      }
    }
    if (body.items && body.items.length > 0) {
      // A3: prices typed by sales; with neither support nor Conecta the ITBMS rate comes from the catalogue
      req.items = body.items;
      if (!req.supportPlan && !req.internetPlan) {
        const rate = await this.catalog.itbmsRate();
        if (!rate) throw new BadRequestException({ message: "validation failed", errors: [{ path: "items", message: "el catálogo no tiene la tasa de ITBMS" }] });
        req.itbmsRate = rate;
      }
    }
    if (body.withoutItbms) req.withoutItbms = true;
    if (body.includeInstallation && body.supportPlanCode) req.installationPromo = await this.catalog.installationPromo(now);
    const slaCredit = await this.catalog.slaCreditRule();
    try {
      const totals = buildQuote(req);
      const terms = priceTermsOf(req, { pricedAt: now, extraVisitAddon, slaCredit });
      return { request: req, totals, terms };
    } catch (err) {
      if (err instanceof QuoteError) throw new BadRequestException({ message: "validation failed", errors: [{ path: "request", message: err.message }] });
      throw err;
    }
  }

  async create(leadId: string, body: QuoteRequestBody, actor: AuthUser | undefined) {
    const lead = await this.db.query.leads.findFirst({ where: eq(schema.leads.id, leadId) });
    if (!lead) throw new NotFoundException(`lead ${leadId} not found`);
    const now = new Date();
    const { totals, terms } = await this.price(body, now);
    const validUntil = new Date(now.getTime() + (body.validDays ?? QUOTE_VALID_DAYS) * 86_400_000);
    return this.db.transaction(async (tx) => {
      const id = uuidv7();
      const number = await nextNumber(tx, "COT", now);
      const [row] = await tx
        .insert(schema.quotes)
        .values({
          id,
          leadId,
          number,
          status: "borrador",
          kind: "plan",
          request: body,
          lines: totals.lines,
          subtotal: totals.subtotal,
          discount: totals.discount,
          itbms: totals.itbms,
          total: totals.total,
          monthlyTotal: totals.monthlyTotal,
          promoApplied: totals.promoApplied ?? null,
          priceTerms: terms,
          validUntil,
          token: randomToken(randomBytes(24)),
          createdBy: actor?.sub ?? "system",
          updatedBy: actor?.sub ?? "system",
        })
        .returning();
      await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId, kind: "cotizacion_creada", data: { quoteId: id, number, monthlyTotal: totals.monthlyTotal, by: actor?.sub ?? "system" } });
      return { ...row!, totals };
    });
  }

  get(id: string) {
    return this.db.query.quotes.findFirst({ where: eq(schema.quotes.id, id), with: { lead: true, contract: { columns: { id: true, number: true, status: true } } } });
  }

  list(q: Partial<ListQuotesQuery> = {}) {
    const conds: SQL[] = [];
    if (q.leadId) conds.push(eq(schema.quotes.leadId, q.leadId));
    if (q.kind) conds.push(eq(schema.quotes.kind, q.kind));
    if (q.visitId) conds.push(eq(schema.quotes.visitId, q.visitId));
    return this.db.query.quotes.findMany({
      where: conds.length > 0 ? and(...conds) : undefined,
      orderBy: [desc(schema.quotes.createdAt)],
      limit: q.limit ?? 50,
      with: { lead: { columns: { id: true, contactName: true, company: true, stage: true } } },
    });
  }

  publicLink(id: string, token: string): string {
    return `${this.env.PUBLIC_SITE_URL}/cotizacion/${id}?token=${token}`;
  }

  /**
   * A4 (Phase 9): the quote of a 2027 services proposal (created when the proposal is first sent). Lines carry their
   * NRC/MRC as `recurring`; the money comes from the proposal's snapshot only. `total` = first payment, `monthlyTotal` =
   * the MRC total, `discount` = both block discounts (the split uses the blocks, never this sum).
   */
  async createForServices(tx: VentasTx, p: { leadId: string; priceTerms: PriceTerms; validUntil: Date; serviceProposalId: string; number: string }, actor: AuthUser | undefined, now = new Date()): Promise<QuoteRow> {
    const s = p.priceTerms.services;
    if (!s) throw new BadRequestException({ message: "validation failed", errors: [{ path: "priceTerms", message: "la propuesta no tiene servicios" }] });
    const id = uuidv7();
    const number = await nextNumber(tx, "COT", now);
    const lines: QuoteLine[] = publicLines(s).map((l) => ({ code: l.code, description: l.description, qty: l.qty, unitPrice: l.unitPrice, lineTotal: l.lineTotal, recurring: l.chargeType === "mrc" }));
    const sum = (a: string, b: string) => (Number(a) + Number(b)).toFixed(2);
    const [row] = await tx
      .insert(schema.quotes)
      .values({
        id,
        leadId: p.leadId,
        number,
        status: "borrador",
        kind: "plan",
        request: { serviceProposalId: p.serviceProposalId, serviceProposalNumber: p.number },
        lines,
        subtotal: sum(s.nrc.subtotal, s.mrc.subtotal),
        discount: sum(s.nrc.discount, s.mrc.discount),
        itbms: sum(s.nrc.itbms, s.mrc.itbms),
        total: s.firstPayment,
        monthlyTotal: s.mrc.total,
        promoApplied: null,
        priceTerms: p.priceTerms,
        validUntil: p.validUntil,
        token: randomToken(randomBytes(24)),
        createdBy: actor?.sub ?? "system",
        updatedBy: actor?.sub ?? "system",
      })
      .returning();
    await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: p.leadId, kind: "cotizacion_creada", data: { quoteId: id, number, serviceProposalId: p.serviceProposalId, monthlyTotal: s.mrc.total, by: actor?.sub ?? "system" } });
    return row!;
  }

  // ── sending ────────────────────────────────────────────────────────────────

  private extraOf(q: QuoteRow): ExtraVisitRequest | null {
    return q.kind === "visita_extra" ? (q.request as ExtraVisitRequest) : null;
  }

  private viewOf(q: QuoteRow, lead: LeadRow): QuoteView {
    const x = this.extraOf(q);
    const lines = q.lines as QuoteLine[];
    return {
      number: q.number,
      createdAt: q.createdAt,
      validUntil: q.validUntil,
      company: x ? x.company : lead.company,
      contactName: x ? x.contact.name : lead.contactName,
      phone: x ? (x.contact.phone ?? null) : lead.phone,
      email: x ? (x.contact.email ?? null) : lead.email,
      lines,
      subtotal: q.subtotal,
      discount: q.discount,
      discountPercent: Number(q.discount) > 0 ? (q.priceTerms?.comboPercent ?? "10.00") : "0.00",
      itbms: q.itbms,
      total: q.total,
      monthlyTotal: q.monthlyTotal,
      oneTime: lines.filter((l) => !l.recurring).reduce((a, l) => a + Number(l.lineTotal), 0).toFixed(2),
      split: splitOf(q),
      promoApplied: q.promoApplied,
      kind: q.kind,
      priceTerms: q.priceTerms ?? null,
      extraVisit: x ? { ticketNumber: x.ticketNumber ?? null, scheduledAt: new Date(x.scheduledAt), visitsIncluded: x.visitsIncluded, acceptBy: q.validUntil } : null,
      internetSites: x ? [] : ((q.request as Partial<QuoteRequestBody>).internetSites ?? []),
    };
  }

  private async renderAndStore(q: QuoteRow, lead: LeadRow): Promise<string> {
    const pdf = await this.pdf.fromHtml(quoteHtml(this.viewOf(q, lead)));
    const key = `quotes/${q.id}/${q.number}.pdf`;
    await this.storage.put("contratos", key, pdf, "application/pdf");
    return key;
  }

  /** ERP: renders the PDF, stores it, moves the lead to `cotizado`, emits `ventas.cotizacion.enviada` (notificaciones delivers the link). */
  async send(id: string, actor: AuthUser | undefined) {
    const q = await this.db.query.quotes.findFirst({ where: eq(schema.quotes.id, id), with: { lead: true } });
    if (!q) throw new NotFoundException(`quote ${id} not found`);
    if (q.status === "aceptada" || q.status === "rechazada" || q.status === "anulada") throw new ConflictException(`quote is ${q.status}`);
    const key = await this.renderAndStore(q, q.lead);
    const x = this.extraOf(q);
    return this.db.transaction((tx) => this.sendWithin(tx, q, q.lead, key, actor, x ? { correlationId: x.correlationId } : undefined));
  }

  /** Pablo 17-12: ERP «Modificar» a draft or sent plan quote in place (same number and link; a sent one gets its new PDF). */
  async update(id: string, body: QuoteRequestBody, actor: AuthUser | undefined) {
    const q = await this.db.query.quotes.findFirst({ where: eq(schema.quotes.id, id), with: { lead: true } });
    if (!q) throw new NotFoundException(`quote ${id} not found`);
    if ((q.kind ?? "plan") !== "plan") throw new ConflictException({ message: "Esta cotización no se modifica aquí." });
    if (q.status !== "borrador" && q.status !== "enviada") throw new ConflictException({ message: `La cotización está ${q.status}: ya no se puede modificar.` });
    return this.reprice(q, body, actor?.sub ?? "system", "cotizacion_modificada", body.validDays);
  }

  /** The customer changes quantities on the public page before accepting (users, add-ons, items; 0 removes). */
  async updateQuantities(id: string, token: string, body: PublicQuantitiesBody, now = new Date()) {
    const q = await this.db.query.quotes.findFirst({ where: and(eq(schema.quotes.id, id), eq(schema.quotes.token, token)), with: { lead: true, contract: { columns: { id: true } } } });
    if (!q || q.status === "borrador") throw new NotFoundException("quote not found");
    if ((q.kind ?? "plan") !== "plan" || q.status !== "enviada" || q.contract || q.validUntil < now) throw conflict("Esta cotización ya no se puede cambiar.");
    const req = structuredClone(q.request ?? {}) as QuoteRequestBody;
    if (body.users !== undefined && req.supportPlanCode) req.users = body.users;
    for (const a of body.addons ?? []) {
      const at = (req.addons ?? []).findIndex((x) => x.code === a.code);
      if (at >= 0) req.addons![at]!.qty = a.qty;
    }
    if (req.addons) req.addons = req.addons.filter((a) => a.qty > 0);
    for (const it of body.items ?? []) {
      const line = req.items?.[it.index];
      if (line) line.qty = it.qty;
    }
    if (req.items) req.items = req.items.filter((i) => i.qty > 0);
    const left = (req.addons?.length ?? 0) + (req.items?.length ?? 0) + (req.supportPlanCode ? 1 : 0) + (req.internetSites?.length ?? 0) + (req.internetLinks?.length ?? 0);
    if (left === 0) throw new BadRequestException({ message: "validation failed", errors: [{ path: "items", message: "Deja al menos un producto." }] });
    await this.reprice(q, req, "cliente", "cotizacion_modificada_cliente", undefined, now);
    return this.getPublic(id, token, now);
  }

  /** Re-prices a quote from a new request; a sent one gets its PDF again (the public link always shows the row). */
  private async reprice(q: QuoteRow & { lead: LeadRow }, body: QuoteRequestBody, by: string, eventKind: string, validDays: number | undefined, now = new Date()) {
    const { totals, terms } = await this.price(body, now);
    const row = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(schema.quotes)
        .set({
          request: body,
          lines: totals.lines,
          subtotal: totals.subtotal,
          discount: totals.discount,
          itbms: totals.itbms,
          total: totals.total,
          monthlyTotal: totals.monthlyTotal,
          promoApplied: totals.promoApplied ?? null,
          priceTerms: terms,
          ...(validDays ? { validUntil: new Date(now.getTime() + validDays * 86_400_000) } : {}),
          updatedAt: now,
          updatedBy: by,
        })
        .where(and(eq(schema.quotes.id, q.id), eq(schema.quotes.status, q.status)))
        .returning();
      if (!row) throw new ConflictException({ message: "La cotización cambió mientras tanto; recarga la página." });
      await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: q.leadId, kind: eventKind, data: { quoteId: q.id, number: q.number, monthlyTotal: totals.monthlyTotal, total: totals.total, by } });
      return row;
    });
    if (row.status === "enviada") {
      const key = await this.renderAndStore(row, q.lead);
      await this.db.update(schema.quotes).set({ pdfKey: key }).where(eq(schema.quotes.id, q.id));
    }
    return { ...row, totals };
  }

  /** ERP «Anular»: a draft or sent quote made by mistake is voided (its number stays, its link stops accepting). */
  async voidQuote(id: string, actor: AuthUser | undefined) {
    const q = await this.db.query.quotes.findFirst({ where: eq(schema.quotes.id, id) });
    if (!q) throw new NotFoundException(`quote ${id} not found`);
    if (q.status === "anulada") return q;
    if (q.status !== "borrador" && q.status !== "enviada") throw new ConflictException({ message: `La cotización está ${q.status}: no se puede anular.` });
    const now = new Date();
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(schema.quotes)
        .set({ status: "anulada", voidedAt: now, voidReason: "Anulada en el ERP", updatedAt: now, updatedBy: actor?.sub ?? "system" })
        .where(and(eq(schema.quotes.id, id), eq(schema.quotes.status, q.status)))
        .returning();
      if (!row) throw new ConflictException({ message: "La cotización cambió mientras tanto; recarga la página." });
      await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: q.leadId, kind: "cotizacion_anulada", data: { quoteId: q.id, number: q.number } });
      return row;
    });
  }

  /** The body of `send()` inside a given transaction (the extra-visit consumer runs it in its own). */
  async sendWithin(tx: VentasTx, q: QuoteRow, lead: LeadRow, pdfKey: string, actor: AuthUser | undefined, meta: EventMeta | undefined, opts: SendOptions = {}) {
    const now = new Date();
    const [row] = await tx
      .update(schema.quotes)
      .set({ status: "enviada", pdfKey, sentAt: now, updatedAt: now, updatedBy: actor?.sub ?? (q.kind === "visita_extra" ? "mesa" : "system") })
      .where(eq(schema.quotes.id, q.id))
      .returning();
    await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: q.leadId, kind: "cotizacion_enviada", data: { quoteId: q.id, number: q.number, kind: q.kind } });
    await this.pipeline.moveStage(tx, q.leadId, "cotizado", { quoteId: q.id });
    const x = this.extraOf(q);
    const contact = x
      ? { name: x.contact.name, ...(x.contact.phone ? { phone: x.contact.phone } : {}), ...(x.contact.email ? { email: x.contact.email } : {}) }
      : { name: lead.contactName, ...(lead.phone ? { phone: lead.phone } : {}), ...(lead.email ? { email: lead.email } : {}) };
    const company = x ? x.company : lead.company;
    await this.outbox.enqueue(
      tx,
      CotizacionEnviada,
      {
        quoteId: q.id,
        number: q.number,
        leadId: q.leadId,
        contact,
        ...(company ? { company } : {}),
        lines: (q.lines as QuoteLine[]).map((l) => ({ code: l.code, description: l.description, qty: l.qty, unitPrice: usd(l.unitPrice), lineTotal: usd(l.lineTotal) })),
        subtotal: usd(q.subtotal),
        discount: usd(q.discount),
        itbms: usd(q.itbms),
        total: usd(q.total),
        monthlyTotal: usd(q.monthlyTotal),
        validUntil: q.validUntil.toISOString(),
        pdfKey,
        link: { url: this.publicLink(q.id, q.token) },
        kind: q.kind,
        ...(x ? { extraVisit: this.extraRef(x, q.priceTerms) } : {}),
        ...(opts.services ? { services: opts.services } : {}),
        ...(opts.channels ? { channels: opts.channels } : {}),
        ...(actor?.roles?.includes("admin") ? { approvedBy: actor.name ?? actor.sub } : {}),
      },
      {
        actor: actor ? { kind: "user", id: actor.sub } : { kind: "system" },
        ...(meta ? { correlationId: meta.correlationId, ...(meta.causationId ? { causationId: meta.causationId } : {}) } : {}),
      },
    );
    this.log.info({ quoteId: q.id, number: q.number, kind: q.kind }, "quote sent");
    return row!;
  }

  /** Phase 4 (§17 H9): `unitPrice` is the pre-ITBMS price the customer was offered/accepted (the quote's own snapshot), so billing never re-prices the visit. */
  private extraRef(x: ExtraVisitRequest, terms: QuoteRow["priceTerms"]) {
    const unitPrice = terms?.extraVisitPrice;
    return {
      accountId: x.accountId,
      ticketId: x.ticketId,
      ...(x.ticketNumber ? { ticketNumber: x.ticketNumber } : {}),
      visitId: x.visitId,
      scheduledAt: x.scheduledAt,
      visitsIncluded: x.visitsIncluded,
      ...(unitPrice ? { unitPrice: usd(unitPrice) } : {}),
    };
  }

  // ── extra-visit quotes (A1, D10) ───────────────────────────────────────────

  /** Consumer of `mesa.visita_extra.requerida.v1`: prices the visit from the signed snapshot and sends the quote at once. Idempotent by `visit_id`. */
  async fromExtraVisit(tx: VentasTx, p: EventOf<typeof VisitaExtraRequerida>["payload"], meta: EventMeta, log: Logger = this.log, now = new Date()) {
    const lead = await tx.query.leads.findFirst({ where: eq(schema.leads.accountId, p.accountId), orderBy: [asc(schema.leads.createdAt)] });
    if (!lead) {
      log.warn({ accountId: p.accountId, visitId: p.visitId }, "extra visit of an account without a ventas lead: not quoted");
      return null;
    }
    const existing = await tx.query.quotes.findFirst({ where: eq(schema.quotes.visitId, p.visitId), columns: { id: true } });
    if (existing) return null;
    const contract = await tx.query.contracts.findFirst({ where: and(eq(schema.contracts.leadId, lead.id), eq(schema.contracts.status, "firmado")), orderBy: [desc(schema.contracts.signedAt)] });
    let price = contract?.priceTerms?.extraVisitPrice;
    let priceSource: "contrato" | "catalogo" = "contrato";
    if (!price) {
      const addon = await this.catalog.addon("visita_adicional", tx);
      if (addon?.billing === "unico") {
        price = addon.price;
        priceSource = "catalogo";
      }
    }
    if (!price) {
      log.warn({ accountId: p.accountId, visitId: p.visitId }, "extra visit without a one-time price (no signed snapshot, no unico add-on): not quoted");
      return null;
    }
    const itbmsRate = contract?.priceTerms?.itbmsRate ?? "0.07";
    const draft = (contract?.accountDraft ?? null) as AccountDraft | null;
    const phone = normalizePhone(draft?.whatsapp) ?? lead.phone ?? undefined;
    const email = draft?.billingEmail ?? lead.email ?? undefined;
    const contact = { name: draft?.contacts[0]?.name ?? draft?.legalRepresentative ?? lead.contactName, ...(phone ? { phone } : {}), ...(email ? { email } : {}) };
    const company = draft?.company ?? lead.company ?? null;
    const scheduledAt = new Date(p.scheduledAt);
    const acceptBy = extraVisitAcceptBy(scheduledAt, now, this.env.EXTRA_VISIT_ACCEPT_LEAD_MIN);
    const note = `ticket ${p.ticketNumber ?? "de soporte"}, ${dateWithWeekday(scheduledAt)}`;
    const totals = buildQuote({ addons: [{ addon: { code: "visita_adicional", name: "Visita adicional en sitio", price, billing: "unico" }, qty: 1, note }], itbmsRate });
    const request: ExtraVisitRequest = {
      kind: "visita_extra",
      accountId: p.accountId,
      contractId: p.contractId,
      ticketId: p.ticketId,
      ...(p.ticketNumber ? { ticketNumber: p.ticketNumber } : {}),
      visitId: p.visitId,
      scheduledAt: p.scheduledAt,
      period: p.period,
      visitsUsed: p.visitsUsed,
      visitsIncluded: p.visitsIncluded,
      company,
      contact,
      correlationId: meta.correlationId,
      priceSource,
    };
    const id = uuidv7();
    const number = await nextNumber(tx, "COT", now);
    const [q] = await tx
      .insert(schema.quotes)
      .values({
        id,
        leadId: lead.id,
        number,
        kind: "visita_extra",
        visitId: p.visitId,
        status: "borrador",
        request,
        lines: totals.lines,
        subtotal: totals.subtotal,
        discount: "0.00",
        itbms: totals.itbms,
        total: totals.total,
        monthlyTotal: "0.00",
        promoApplied: null,
        priceTerms: { pricedAt: now.toISOString(), currency: "USD", itbmsRate, extraVisitPrice: price },
        validUntil: acceptBy,
        token: randomToken(randomBytes(24)),
        createdBy: "mesa",
        updatedBy: "mesa",
      })
      .returning();
    await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: lead.id, kind: "cotizacion_creada", data: { quoteId: id, number, kind: "visita_extra", visitId: p.visitId, priceSource } });
    // the PDF is rendered inside the consumer transaction, as createFromQuote does; a Gotenberg outage → redelivery → DLQ (T-5)
    const key = await this.renderAndStore(q!, lead);
    const sent = await this.sendWithin(tx, q!, lead, key, undefined, meta);
    log.info({ quoteId: id, number, visitId: p.visitId, priceSource, acceptBy: acceptBy.toISOString() }, "extra-visit quote sent");
    return sent;
  }

  /** Consumer of `mesa.visita_extra.anulada.v1`: the visit ended without being done → the quote is voided (never billed, P2). */
  async voidExtraVisit(tx: VentasTx, p: EventOf<typeof VisitaExtraAnulada>["payload"], _meta: EventMeta, log: Logger = this.log, now = new Date()) {
    const q = await tx.query.quotes.findFirst({ where: eq(schema.quotes.visitId, p.visitId) });
    if (!q) return null;
    if (q.status === "rechazada" || q.status === "anulada") return q;
    const [row] = await tx.update(schema.quotes).set({ status: "anulada", voidedAt: now, voidReason: p.reason, updatedAt: now, updatedBy: "mesa" }).where(eq(schema.quotes.id, q.id)).returning();
    await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: q.leadId, kind: "visita_extra_anulada", data: { quoteId: q.id, visitId: p.visitId, reason: p.reason } });
    log.info({ quoteId: q.id, visitId: p.visitId, reason: p.reason }, "extra-visit quote voided");
    return row!;
  }

  private async extraForAnswer(id: string, token: string) {
    const q = await this.db.query.quotes.findFirst({ where: and(eq(schema.quotes.id, id), eq(schema.quotes.token, token)) });
    if (!q || q.status === "borrador") throw new NotFoundException("quote not found");
    if (q.kind !== "visita_extra") throw conflict(MSG.planOnExtraAnswer);
    return q;
  }

  /** The customer accepts the extra visit on the public page (no legal data, no contract). */
  async acceptExtraVisit(id: string, token: string, ctx: RequestContext, now = new Date()): Promise<{ status: "aceptada"; alreadyAnswered: boolean }> {
    const q = await this.extraForAnswer(id, token);
    const refuse = (s: QuoteRow["status"]) => {
      if (s === "rechazada") throw conflict(MSG.alreadyRejected);
      if (s === "anulada") throw conflict(MSG.voided);
      throw conflict(MSG.expired);
    };
    if (q.status === "aceptada") return { status: "aceptada", alreadyAnswered: true };
    if (q.status !== "enviada") refuse(q.status);
    if (q.validUntil < now) throw conflict(MSG.expired);
    const x = this.extraOf(q)!;
    const done = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(schema.quotes)
        .set({ status: "aceptada", acceptedAt: now, acceptedFrom: { ip: ctx.ip ?? null, userAgent: ctx.userAgent?.slice(0, 300) ?? null }, updatedAt: now, updatedBy: "web" })
        .where(and(eq(schema.quotes.id, id), eq(schema.quotes.status, "enviada")))
        .returning({ id: schema.quotes.id });
      if (!row) return false;
      await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: q.leadId, kind: "visita_extra_aceptada", data: { quoteId: id, visitId: x.visitId } });
      await this.outbox.enqueue(
        tx,
        CotizacionAceptada,
        { quoteId: id, leadId: q.leadId, acceptedAt: now.toISOString(), kind: "visita_extra", accountId: x.accountId, extraVisit: this.extraRef(x, q.priceTerms), total: usd(q.total) },
        { correlationId: x.correlationId },
      );
      return true;
    });
    if (!done) {
      const again = await this.db.query.quotes.findFirst({ where: eq(schema.quotes.id, id), columns: { status: true } });
      if (again?.status === "aceptada") return { status: "aceptada", alreadyAnswered: true };
      refuse(again?.status ?? "anulada");
    }
    this.log.info({ quoteId: id, visitId: x.visitId }, "extra visit accepted");
    return { status: "aceptada", alreadyAnswered: false };
  }

  /** The customer says the extra visit is not needed (mesa cancels it; nothing is billed). */
  async rejectExtraVisit(id: string, token: string, body: RejectExtraVisitBody, ctx: RequestContext, now = new Date()): Promise<{ status: "rechazada"; alreadyAnswered: boolean }> {
    const q = await this.extraForAnswer(id, token);
    const refuse = (s: QuoteRow["status"]) => {
      if (s === "aceptada") throw conflict(MSG.alreadyAccepted);
      if (s === "anulada") throw conflict(MSG.voided);
      throw conflict(MSG.expired);
    };
    if (q.status === "rechazada") return { status: "rechazada", alreadyAnswered: true };
    if (q.status !== "enviada") refuse(q.status);
    if (q.validUntil < now) throw conflict(MSG.expired);
    const x = this.extraOf(q)!;
    const reason = body.reason;
    const done = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(schema.quotes)
        .set({ status: "rechazada", rejectedAt: now, rejectedFrom: { ip: ctx.ip ?? null, userAgent: ctx.userAgent?.slice(0, 300) ?? null, ...(reason ? { reason } : {}) }, updatedAt: now, updatedBy: "web" })
        .where(and(eq(schema.quotes.id, id), eq(schema.quotes.status, "enviada")))
        .returning({ id: schema.quotes.id });
      if (!row) return false;
      await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: q.leadId, kind: "visita_extra_rechazada", data: { quoteId: id, visitId: x.visitId, ...(reason ? { reason } : {}) } });
      await this.outbox.enqueue(
        tx,
        VisitaExtraRechazada,
        { quoteId: id, number: q.number, accountId: x.accountId, ticketId: x.ticketId, visitId: x.visitId, rejectedAt: now.toISOString(), ...(reason ? { reason } : {}) },
        { correlationId: x.correlationId },
      );
      return true;
    });
    if (!done) {
      const again = await this.db.query.quotes.findFirst({ where: eq(schema.quotes.id, id), columns: { status: true } });
      if (again?.status === "rechazada") return { status: "rechazada", alreadyAnswered: true };
      refuse(again?.status ?? "anulada");
    }
    this.log.info({ quoteId: id, visitId: x.visitId }, "extra visit rejected");
    return { status: "rechazada", alreadyAnswered: false };
  }

  // ── public (token) ─────────────────────────────────────────────────────────

  async getPublic(id: string, token: string, now = new Date()) {
    const q = await this.db.query.quotes.findFirst({
      where: and(eq(schema.quotes.id, id), eq(schema.quotes.token, token)),
      with: { lead: { columns: { contactName: true, company: true } }, contract: { columns: { id: true, token: true, status: true } } },
    });
    if (!q || q.status === "borrador") throw new NotFoundException("quote not found");
    const x = this.extraOf(q);
    const expired = q.status === "enviada" && (q.validUntil < now || (!x && !q.priceTerms));
    const lines = q.lines as QuoteLine[];
    return {
      id: q.id,
      number: q.number,
      kind: q.kind,
      status: expired ? ("vencida" as const) : q.status,
      company: x ? x.company : q.lead.company,
      contactName: x ? x.contact.name : q.lead.contactName,
      lines,
      subtotal: q.subtotal,
      discount: q.discount,
      itbms: q.itbms,
      total: q.total,
      monthlyTotal: q.monthlyTotal,
      // A3: one-time and monthly apart, each with ITBMS (from the stored values: older quotes split too); A4 from its blocks
      split: splitOf(q),
      // A4 (Phase 9): the services blocks and formulas, never the carrier
      services: servicesPublicOf(q.priceTerms),
      itbmsRate: q.priceTerms?.itbmsRate ?? null,
      promoApplied: q.promoApplied,
      validUntil: q.validUntil.toISOString(),
      hasPdf: !!q.pdfKey,
      editable: (q.kind ?? "plan") === "plan" && !expired && q.status === "enviada" && !q.contract ? editableOf(q.request as QuoteRequestBody | null, lines) : null,
      contract: q.contract ? { id: q.contract.id, token: q.contract.token, status: q.contract.status } : null,
      extraVisit: x ? { ticketNumber: x.ticketNumber ?? null, scheduledAt: x.scheduledAt, visitsIncluded: x.visitsIncluded, acceptBy: q.validUntil.toISOString() } : null,
    };
  }

  async publicPdf(id: string, token: string): Promise<{ buffer: Buffer; filename: string }> {
    const q = await this.db.query.quotes.findFirst({ where: and(eq(schema.quotes.id, id), eq(schema.quotes.token, token)), columns: { pdfKey: true, number: true } });
    if (!q?.pdfKey) throw new NotFoundException("quote pdf not found");
    return { buffer: await this.storage.get("contratos", q.pdfKey), filename: `${q.number}.pdf` };
  }

  /**
   * The customer accepted a plan quote on the public page and gave the legal data (brief §1: no human in the loop).
   * The contract is created and sent for signature in the same transaction.
   */
  async accept(id: string, token: string, body: AcceptQuoteBody, ctx: RequestContext) {
    const q = await this.db.query.quotes.findFirst({ where: and(eq(schema.quotes.id, id), eq(schema.quotes.token, token)), with: { lead: true, contract: { columns: { id: true, token: true } } } });
    if (!q || q.status === "borrador") throw new NotFoundException("quote not found");
    if (q.kind === "visita_extra") throw conflict(MSG.extraOnPlanAccept);
    if (q.contract) return { contractId: q.contract.id, contractToken: q.contract.token, alreadyAccepted: true };
    if (!q.priceTerms) throw conflict(MSG.preA1);
    if (q.status !== "enviada") throw new ConflictException(`quote is ${q.status}`);
    if (q.validUntil < new Date()) throw new ConflictException("quote expired");

    const contacts: AccountDraft["contacts"] =
      body.contacts && body.contacts.length > 0
        ? body.contacts.map((c) => ({ name: c.name, ...(c.role ? { role: c.role } : {}), ...(c.phone ? { phone: c.phone } : {}), ...(c.email ? { email: c.email } : {}), portalAccess: c.portalAccess }))
        : [{ name: q.lead.contactName, role: "Contacto principal", ...(q.lead.phone ? { phone: q.lead.phone } : {}), email: body.billingEmail, portalAccess: true }];
    if (body.securityContactEmail) {
      contacts.push({ name: "Contacto de seguridad y datos personales", role: SECURITY_CONTACT_ROLE, email: body.securityContactEmail, portalAccess: false });
    }
    const accountDraft: AccountDraft = {
      company: body.company,
      ruc: normalizeRuc(body.ruc),
      dv: body.dv.trim(),
      legalRepresentative: body.legalRepresentative,
      billingEmail: body.billingEmail,
      whatsapp: body.whatsapp,
      contacts,
      sites: body.sites.map((s) => ({ name: s.name, address: s.address, onsiteCoverage: true })),
    };
    const now = new Date();
    return this.db.transaction(async (tx) => {
      await tx
        .update(schema.quotes)
        .set({ status: "aceptada", acceptedAt: now, acceptedFrom: { ip: ctx.ip ?? null, userAgent: ctx.userAgent?.slice(0, 300) ?? null }, updatedAt: now, updatedBy: "web" })
        .where(eq(schema.quotes.id, id));
      await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: q.leadId, kind: "cotizacion_aceptada", data: { quoteId: id, company: body.company } });
      await this.outbox.enqueue(tx, CotizacionAceptada, { quoteId: id, leadId: q.leadId, acceptedAt: now.toISOString(), kind: "plan" });
      const contract = await this.contracts.createFromQuote(tx, { ...q, lines: q.lines as QuoteLine[] }, accountDraft, now);
      return { contractId: contract.id, contractToken: contract.token, alreadyAccepted: false };
    });
  }
}

/** Pablo 17-12: the quantities the customer may change on the public page (names from the priced lines). */
function editableOf(req: QuoteRequestBody | null, lines: QuoteLine[]) {
  if (!req) return null;
  const nameOf = (code: string) => lines.find((l) => (l as { code?: string }).code === code)?.description ?? code;
  return {
    users: req.supportPlanCode ? (req.users ?? null) : null,
    addons: (req.addons ?? []).map((a) => ({ code: a.code, name: nameOf(a.code), qty: a.qty })),
    items: (req.items ?? []).map((i, index) => ({ index, description: i.description, qty: i.qty })),
  };
}
