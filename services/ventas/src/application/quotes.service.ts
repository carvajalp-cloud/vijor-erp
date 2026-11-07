import { randomBytes } from "node:crypto";

import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { CotizacionAceptada, CotizacionEnviada } from "@vijor/events";
import { type AuthUser, type BaseEnv, DB, type Database, ENV, LOGGER, type Logger, OutboxWriter, PdfService, StorageService } from "@vijor/service-kit";
import { and, desc, eq } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { normalizeRuc } from "../domain/contract.js";
import { randomToken } from "../domain/lead.js";
import { QUOTE_VALID_DAYS, QuoteError, type QuoteLine, type QuoteRequest, buildQuote } from "../domain/quote.js";
import * as schema from "../infrastructure/db/index.js";
import { quoteHtml } from "../infrastructure/pdf/quote.html.js";

import { CatalogRmService } from "./catalog-rm.service.js";
import { ContractsService } from "./contracts.service.js";
import type { AcceptQuoteBody, QuoteRequestBody } from "./inputs.js";
import { nextNumber } from "./numbering.js";
import { PipelineService } from "./pipeline.service.js";

type Db = Database<typeof schema>;
export type VentasEnv = BaseEnv & { PUBLIC_SITE_URL: string };

export interface RequestContext {
  ip?: string | undefined;
  userAgent?: string | undefined;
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

  /** Resolves catalogue snapshots and prices the request (domain). Also used by the ERP preview. */
  async price(body: QuoteRequestBody, now = new Date()) {
    const req: QuoteRequest = {};
    if (body.supportPlanCode) {
      const plan = await this.catalog.plan(body.supportPlanCode);
      if (!plan || plan.type !== "soporte") throw new BadRequestException({ message: "validation failed", errors: [{ path: "supportPlanCode", message: "plan de soporte desconocido" }] });
      req.supportPlan = plan;
      req.users = body.users ?? plan.maxUsers;
      req.extraUserAddon = await this.catalog.addon("usuario_adicional");
    }
    if (body.internetSites && body.internetSites.length > 0) {
      const plans = await this.catalog.plans();
      const internet = plans.find((p) => p.type === "internet");
      if (!internet) throw new BadRequestException({ message: "validation failed", errors: [{ path: "internetSites", message: "no hay plan de internet en el catálogo" }] });
      req.internetPlan = internet;
      req.internetSites = body.internetSites;
      req.comboRule = await this.catalog.comboRule();
    }
    if (body.addons && body.addons.length > 0) {
      req.addons = [];
      for (const a of body.addons) {
        const addon = await this.catalog.addon(a.code);
        if (!addon) throw new BadRequestException({ message: "validation failed", errors: [{ path: "addons", message: `add-on desconocido: ${a.code}` }] });
        req.addons.push({ addon, qty: a.qty });
      }
    }
    if (body.includeInstallation && body.supportPlanCode) req.installationPromo = await this.catalog.installationPromo(now);
    try {
      return { request: req, totals: buildQuote(req) };
    } catch (err) {
      if (err instanceof QuoteError) throw new BadRequestException({ message: "validation failed", errors: [{ path: "request", message: err.message }] });
      throw err;
    }
  }

  async create(leadId: string, body: QuoteRequestBody, actor: AuthUser | undefined) {
    const lead = await this.db.query.leads.findFirst({ where: eq(schema.leads.id, leadId) });
    if (!lead) throw new NotFoundException(`lead ${leadId} not found`);
    const now = new Date();
    const { totals } = await this.price(body, now);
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
          request: body,
          lines: totals.lines,
          subtotal: totals.subtotal,
          discount: totals.discount,
          itbms: totals.itbms,
          total: totals.total,
          monthlyTotal: totals.monthlyTotal,
          promoApplied: totals.promoApplied ?? null,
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

  list(leadId?: string, limit = 50) {
    return this.db.query.quotes.findMany({
      where: leadId ? eq(schema.quotes.leadId, leadId) : undefined,
      orderBy: [desc(schema.quotes.createdAt)],
      limit,
      with: { lead: { columns: { id: true, contactName: true, company: true, stage: true } } },
    });
  }

  publicLink(id: string, token: string): string {
    return `${this.env.PUBLIC_SITE_URL}/cotizacion/${id}?token=${token}`;
  }

  /** Renders the PDF, stores it, moves the lead to `cotizado`, emits `ventas.cotizacion.enviada` (notificaciones delivers the link). */
  async send(id: string, actor: AuthUser | undefined) {
    const q = await this.db.query.quotes.findFirst({ where: eq(schema.quotes.id, id), with: { lead: true } });
    if (!q) throw new NotFoundException(`quote ${id} not found`);
    if (q.status === "aceptada") throw new ConflictException("quote already accepted");
    const html = quoteHtml({
      number: q.number,
      createdAt: q.createdAt,
      validUntil: q.validUntil,
      company: q.lead.company,
      contactName: q.lead.contactName,
      phone: q.lead.phone,
      email: q.lead.email,
      lines: q.lines as QuoteLine[],
      subtotal: q.subtotal,
      discount: q.discount,
      discountPercent: Number(q.discount) > 0 ? "10.00" : "0.00",
      itbms: q.itbms,
      total: q.total,
      monthlyTotal: q.monthlyTotal,
      oneTime: (q.lines as QuoteLine[]).filter((l) => !l.recurring).reduce((a, l) => a + Number(l.lineTotal), 0).toFixed(2),
      promoApplied: q.promoApplied,
    });
    const pdf = await this.pdf.fromHtml(html);
    const key = `quotes/${q.id}/${q.number}.pdf`;
    await this.storage.put("contratos", key, pdf, "application/pdf");
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(schema.quotes)
        .set({ status: "enviada", pdfKey: key, sentAt: new Date(), updatedAt: new Date(), updatedBy: actor?.sub ?? "system" })
        .where(eq(schema.quotes.id, id))
        .returning();
      await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: q.leadId, kind: "cotizacion_enviada", data: { quoteId: id, number: q.number } });
      await this.pipeline.moveStage(tx, q.leadId, "cotizado", { quoteId: id });
      await this.outbox.enqueue(
        tx,
        CotizacionEnviada,
        {
          quoteId: id,
          number: q.number,
          leadId: q.leadId,
          contact: { name: q.lead.contactName, ...(q.lead.phone ? { phone: q.lead.phone } : {}), ...(q.lead.email ? { email: q.lead.email } : {}) },
          ...(q.lead.company ? { company: q.lead.company } : {}),
          lines: (q.lines as QuoteLine[]).map((l) => ({ code: l.code, description: l.description, qty: l.qty, unitPrice: { amount: l.unitPrice, currency: "USD" as const }, lineTotal: { amount: l.lineTotal, currency: "USD" as const } })),
          subtotal: { amount: q.subtotal, currency: "USD" },
          discount: { amount: q.discount, currency: "USD" },
          itbms: { amount: q.itbms, currency: "USD" },
          total: { amount: q.total, currency: "USD" },
          monthlyTotal: { amount: q.monthlyTotal, currency: "USD" },
          validUntil: q.validUntil.toISOString(),
          pdfKey: key,
          link: { url: this.publicLink(id, q.token) },
        },
        { actor: actor ? { kind: "user", id: actor.sub } : { kind: "system" } },
      );
      this.log.info({ quoteId: id, number: q.number }, "quote sent");
      return row!;
    });
  }

  // ── public (token) ─────────────────────────────────────────────────────────

  async getPublic(id: string, token: string) {
    const q = await this.db.query.quotes.findFirst({ where: and(eq(schema.quotes.id, id), eq(schema.quotes.token, token)), with: { lead: { columns: { contactName: true, company: true } }, contract: { columns: { id: true, token: true, status: true } } } });
    if (!q || q.status === "borrador") throw new NotFoundException("quote not found");
    const expired = q.status === "enviada" && q.validUntil < new Date();
    return {
      id: q.id,
      number: q.number,
      status: expired ? ("vencida" as const) : q.status,
      company: q.lead.company,
      contactName: q.lead.contactName,
      lines: q.lines as QuoteLine[],
      subtotal: q.subtotal,
      discount: q.discount,
      itbms: q.itbms,
      total: q.total,
      monthlyTotal: q.monthlyTotal,
      promoApplied: q.promoApplied,
      validUntil: q.validUntil.toISOString(),
      hasPdf: !!q.pdfKey,
      contract: q.contract ? { id: q.contract.id, token: q.contract.token, status: q.contract.status } : null,
    };
  }

  async publicPdf(id: string, token: string): Promise<{ buffer: Buffer; filename: string }> {
    const q = await this.db.query.quotes.findFirst({ where: and(eq(schema.quotes.id, id), eq(schema.quotes.token, token)), columns: { pdfKey: true, number: true } });
    if (!q?.pdfKey) throw new NotFoundException("quote pdf not found");
    return { buffer: await this.storage.get("contratos", q.pdfKey), filename: `${q.number}.pdf` };
  }

  /**
   * The customer accepted on the public page and gave the legal data (brief §1: no human in the loop).
   * The contract is created and sent for signature in the same transaction.
   */
  async accept(id: string, token: string, body: AcceptQuoteBody, ctx: RequestContext) {
    const q = await this.db.query.quotes.findFirst({ where: and(eq(schema.quotes.id, id), eq(schema.quotes.token, token)), with: { lead: true, contract: { columns: { id: true, token: true } } } });
    if (!q || q.status === "borrador") throw new NotFoundException("quote not found");
    if (q.contract) return { contractId: q.contract.id, contractToken: q.contract.token, alreadyAccepted: true };
    if (q.status !== "enviada") throw new ConflictException(`quote is ${q.status}`);
    if (q.validUntil < new Date()) throw new ConflictException("quote expired");

    const accountDraft = {
      company: body.company,
      ruc: normalizeRuc(body.ruc),
      dv: body.dv.trim(),
      legalRepresentative: body.legalRepresentative,
      billingEmail: body.billingEmail,
      whatsapp: body.whatsapp,
      contacts:
        body.contacts && body.contacts.length > 0
          ? body.contacts.map((c) => ({ name: c.name, ...(c.role ? { role: c.role } : {}), ...(c.phone ? { phone: c.phone } : {}), ...(c.email ? { email: c.email } : {}), portalAccess: c.portalAccess }))
          : [{ name: q.lead.contactName, role: "Contacto principal", ...(q.lead.phone ? { phone: q.lead.phone } : {}), email: body.billingEmail, portalAccess: true }],
      sites: body.sites.map((s) => ({ name: s.name, address: s.address, onsiteCoverage: true })),
    };
    const now = new Date();
    return this.db.transaction(async (tx) => {
      await tx.update(schema.quotes).set({ status: "aceptada", acceptedAt: now, acceptedFrom: { ip: ctx.ip ?? null, userAgent: ctx.userAgent ?? null }, updatedAt: now, updatedBy: "web" }).where(eq(schema.quotes.id, id));
      await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: q.leadId, kind: "cotizacion_aceptada", data: { quoteId: id, company: body.company } });
      await this.outbox.enqueue(tx, CotizacionAceptada, { quoteId: id, leadId: q.leadId, acceptedAt: now.toISOString() });
      const contract = await this.contracts.createFromQuote(tx, { ...q, lines: q.lines as QuoteLine[] }, accountDraft, now);
      return { contractId: contract.id, contractToken: contract.token, alreadyAccepted: false };
    });
  }
}
