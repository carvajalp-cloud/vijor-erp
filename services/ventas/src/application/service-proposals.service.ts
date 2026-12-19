import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { type AuthUser, type BaseEnv, DB, type Database, ENV, PdfService, StorageService } from "@vijor/service-kit";
import { and, desc, eq, type SQL } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { commissionAction, CommissionError } from "../domain/commission.js";
import { nextStatus, type ProposalAction, ProposalError, type ProposalStatus, validUntil } from "../domain/proposal.js";
import { SERVER_PLAN_CODES } from "../domain/servers.js";
import {
  PICKABLE_SERVICES,
  computeServiceProposal,
  SERVICE_PRESETS,
  type ServiceCatalogue,
  type ServiceProposalInput,
  ServiceProposalError,
  type ServiceProposalResult,
  servicePriceTerms,
  submittedStatus,
} from "../domain/serviceProposal.js";
import * as schema from "../infrastructure/db/index.js";
import { type ServiceProposalView, serviceProposalHtml } from "../infrastructure/pdf/service-proposal.html.js";

import type { VentasTx } from "./catalog-rm.service.js";
import type {
  CommissionActionBody,
  ListCommissionsQuery,
  ListServiceProposalsQuery,
  SellerProfileBody,
  ServiceProposalActionBody,
  ServiceProposalBody,
  ServiceProposalSendBody,
} from "./inputs.js";
import { nextNumber } from "./numbering.js";
import { QuotesService } from "./quotes.service.js";
import { ServiceCatalogRmService } from "./service-catalog-rm.service.js";

type Db = Database<typeof schema>;
type Row = typeof schema.serviceProposals.$inferSelect;
type Env = BaseEnv & { FEATURE_ASISTENTE_WHATSAPP_24_7?: string | undefined; FEATURE_REPORTE_MENSUAL_AUTOMATICO?: string | undefined; FEATURE_SERVIDORES_TIEMPOS?: string | undefined };

/** A4: a service proposal is valid 15 days (owner's brief). */
export const SERVICE_PROPOSAL_VALID_DAYS = 15;

const isAdmin = (u: AuthUser | undefined) => !!u?.roles.includes("admin");
const bad = (e: unknown): never => {
  if (e instanceof ServiceProposalError) throw new BadRequestException({ message: e.message, errors: [{ path: "proposal", code: e.code, message: e.message }] });
  throw e;
};
const conflict = (message: string, code = "invalid_transition") => new ConflictException({ message, errors: [{ path: "status", code, message }] });

/** What a salesperson sees of a priced proposal: never the internal cost, the margin or the carrier. */
export function sellerResult(r: ServiceProposalResult) {
  const { margin: _m, ...rest } = r;
  return { ...rest, lines: r.lines.map(({ lineCost: _c, carrierCode: _k, link: _l, ...l }) => l) };
}

/**
 * A4 (Phase 9, ADR-0018): the 3-step services proposal. Prices come from the catalogue read model; ventas computes and
 * the UI only shows. Without a discount, equipment or a lowered installation it is approved by itself; otherwise it
 * waits for the owner (admin). Sending creates the quote (public link, acceptance, contract, OTP: the A1 flow) and
 * emits `ventas.cotizacion.enviada` with the two totals and the chosen channel.
 */
@Injectable()
export class ServiceProposalsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
    @Inject(PdfService) private readonly pdf: PdfService,
    @Inject(StorageService) private readonly storage: StorageService,
    @Inject(ServiceCatalogRmService) private readonly catalog: ServiceCatalogRmService,
    @Inject(QuotesService) private readonly quotes: QuotesService,
  ) {}

  private inputOf(body: ServiceProposalBody, actor: AuthUser | undefined): ServiceProposalInput {
    return { ...body, isAdmin: isAdmin(actor), serverTimes: this.env.FEATURE_SERVIDORES_TIEMPOS === "true" };
  }

  private price(input: ServiceProposalInput, cat: ServiceCatalogue): ServiceProposalResult {
    try {
      return computeServiceProposal(input, cat);
    } catch (e) {
      return bad(e);
    }
  }

  /** Step 3 of the wizard before saving: the totals, the formulas and whether the owner must approve. */
  async preview(body: ServiceProposalBody, actor: AuthUser | undefined, now = new Date()) {
    const r = this.price(this.inputOf(body, actor), await this.catalog.catalogue(now));
    return isAdmin(actor) ? r : sellerResult(r);
  }

  /** Step 1: the three packages with their price for one site (and one user), straight from the catalogue. */
  async presets(now = new Date()) {
    const cat = await this.catalog.catalogue(now);
    return {
      services: cat.services.filter((s) => s.active && s.pricing === "lista" && PICKABLE_SERVICES.includes(s.code)).map((s) => ({ code: s.code, name: s.name, summary: s.summary, unit: s.unit, price: s.price })),
      // Phase 14: the server plans (per server) and their installation, priced apart in the wizard
      servers: cat.services
        .filter((s) => s.active && (SERVER_PLAN_CODES as readonly string[]).includes(s.code))
        .map((s) => ({ code: s.code, name: s.name, summary: s.summary, price: s.price, volumeMinQty: Number(s.params["VOLUME_MIN_QTY"] ?? 0) || null, volumeDiscount: s.params["VOLUME_DISCOUNT"] ?? null })),
      carriers: cat.carriers.filter((c) => c.active).map((c) => ({ code: c.code, name: c.name, inForce: c.resaleAgreementInForce })),
      presets: SERVICE_PRESETS.map((preset) => {
        try {
          const r = computeServiceProposal({ preset, sites: 1, users: 1, usesOwnInternet: true, isAdmin: false, ...(preset === "siempre_abierto" ? { ownSecondLink: { description: "Segundo enlace del cliente" } } : {}) }, cat);
          return { preset, services: r.services, mrcPerSite: r.mrc.total, nrcPerSite: r.nrc.total };
        } catch {
          return { preset, services: [], mrcPerSite: null, nrcPerSite: null };
        }
      }),
    };
  }

  list(q: ListServiceProposalsQuery, actor: AuthUser | undefined) {
    const conds: SQL[] = [];
    if (q.status) conds.push(eq(schema.serviceProposals.status, q.status));
    if (q.leadId) conds.push(eq(schema.serviceProposals.leadId, q.leadId));
    return this.db.query.serviceProposals
      .findMany({
        where: conds.length ? and(...conds) : undefined,
        orderBy: [desc(schema.serviceProposals.createdAt)],
        limit: q.limit,
        columns: { input: false, priceTerms: false },
        with: { lead: { columns: { id: true, contactName: true, company: true, ownerName: true } } },
      })
      .then((rows) => rows.map((r) => this.forViewer(r, actor)));
  }

  async get(id: string, actor?: AuthUser) {
    const p = await this.load(id);
    return this.forViewer(p, actor);
  }

  private async load(id: string) {
    const p = await this.db.query.serviceProposals.findFirst({ where: eq(schema.serviceProposals.id, id), with: { lead: true } });
    if (!p) throw new NotFoundException(`service proposal ${id} not found`);
    return p;
  }

  /** A salesperson never gets the internal cost, the margin or the carrier: the priced result is trimmed and the contract snapshot (which names the carrier) is left out. */
  private forViewer<T extends Partial<Row>>(p: T, actor: AuthUser | undefined): T {
    if (isAdmin(actor)) return p;
    const { priceTerms: _pt, ...rest } = p;
    return (p.result ? { ...rest, result: sellerResult(p.result) as unknown as ServiceProposalResult } : rest) as T;
  }

  /** Save: borrador → aprobada (nothing special) or por_aprobar (discount, equipment, lowered installation). */
  async create(leadId: string, body: ServiceProposalBody, actor: AuthUser | undefined, now = new Date()) {
    const input = this.inputOf(body, actor);
    const cat = await this.catalog.catalogue(now);
    const r = this.price(input, cat);
    const by = actor?.sub ?? "system";
    const row = await this.db.transaction(async (tx) => {
      const lead = await tx.query.leads.findFirst({ where: eq(schema.leads.id, leadId), columns: { id: true } });
      if (!lead) throw new NotFoundException(`lead ${leadId} not found`);
      const number = await nextNumber(tx, "PS", now);
      const status = submittedStatus(r.needsApproval);
      const [row] = await tx
        .insert(schema.serviceProposals)
        .values({
          id: uuidv7(),
          number,
          leadId,
          status,
          input,
          result: r,
          priceTerms: servicePriceTerms(input, r, now, cat.itbmsRate),
          needsApproval: r.needsApproval,
          mrcTotal: r.mrc.total,
          nrcTotal: r.nrc.total,
          ownerId: by,
          ownerName: actor?.name ?? null,
          ownerEmail: actor?.email ?? null,
          submittedAt: now,
          ...(status === "aprobada" ? { approvedAt: now, approvedBy: "auto", approvedByName: null } : {}),
          createdBy: by,
          updatedBy: by,
        })
        .returning();
      await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId, kind: "propuesta_servicios_creada", data: { serviceProposalId: row!.id, number, status, mrcTotal: r.mrc.total, nrcTotal: r.nrc.total, by } });
      return row!;
    });
    return this.forViewer(row, actor);
  }

  /** Edit a proposal not yet sent: re-priced, and back to approval if it needs it. */
  async update(id: string, body: ServiceProposalBody, actor: AuthUser | undefined, now = new Date()) {
    const input = this.inputOf(body, actor);
    const cat = await this.catalog.catalogue(now);
    const r = this.price(input, cat);
    const row = await this.db.transaction(async (tx) => {
      const p = await this.lock(tx, id);
      if (p.status !== "borrador" && p.status !== "por_aprobar" && p.status !== "aprobada") throw conflict(`La propuesta está ${p.status}: ya no se puede cambiar.`);
      const status = submittedStatus(r.needsApproval);
      const [row] = await tx
        .update(schema.serviceProposals)
        .set({
          status,
          input,
          result: r,
          priceTerms: servicePriceTerms(input, r, now, cat.itbmsRate),
          needsApproval: r.needsApproval,
          mrcTotal: r.mrc.total,
          nrcTotal: r.nrc.total,
          submittedAt: now,
          approvedAt: status === "aprobada" ? now : null,
          approvedBy: status === "aprobada" ? "auto" : null,
          approvedByName: null,
          reviewNote: null,
          updatedAt: now,
          updatedBy: actor?.sub ?? "system",
        })
        .where(eq(schema.serviceProposals.id, id))
        .returning();
      return row!;
    });
    return this.forViewer(row, actor);
  }

  /** aprobar (admin only), devolver (with a reason), anular. */
  async act(id: string, body: ServiceProposalActionBody, actor: AuthUser | undefined, now = new Date()) {
    if (body.action === "aprobar" && !isAdmin(actor)) {
      throw new ForbiddenException({ message: "solo_admin", errors: [{ path: "action", code: "solo_admin", message: "Solo un administrador puede aprobar una propuesta." }] });
    }
    if (body.action === "devolver" && !body.note) {
      throw new BadRequestException({ message: "validation failed", errors: [{ path: "note", code: "motivo_requerido", message: "Escribe el motivo." }] });
    }
    const by = actor?.sub ?? "system";
    const row = await this.db.transaction(async (tx) => {
      const p = await this.lock(tx, id);
      const to = this.move(p.status, body.action);
      const patch: Partial<typeof schema.serviceProposals.$inferInsert> = { status: to, updatedAt: now, updatedBy: by };
      if (body.action === "aprobar") Object.assign(patch, { approvedAt: now, approvedBy: by, approvedByName: actor?.name ?? actor?.email ?? null, reviewNote: body.note ?? null });
      if (body.action === "devolver") Object.assign(patch, { approvedAt: null, approvedBy: null, approvedByName: null, reviewNote: body.note ?? null });
      if (body.action === "anular") patch.reviewNote = body.note ?? p.reviewNote;
      const [row] = await tx.update(schema.serviceProposals).set(patch).where(eq(schema.serviceProposals.id, id)).returning();
      await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: p.leadId, kind: `propuesta_servicios_${to}`, data: { serviceProposalId: id, number: p.number, note: body.note ?? null, by } });
      return row!;
    });
    return this.forViewer(row, actor);
  }

  /**
   * WhatsApp or Correo: only an approved proposal. Renders and stores the PDF, creates the quote (the customer's link),
   * sends it (`ventas.cotizacion.enviada` with services + channel) and marks the proposal `enviada`. Idempotent per
   * proposal: a second send re-sends the same quote by the other channel.
   */
  async send(id: string, body: ServiceProposalSendBody, actor: AuthUser | undefined, now = new Date()) {
    const p = await this.load(id);
    if (p.status !== "aprobada" && p.status !== "enviada") throw conflict(p.status === "por_aprobar" ? "La propuesta espera la aprobación de Pablo." : `La propuesta está ${p.status}: no se puede enviar.`);
    const sellerRow = await this.db.query.salesTeam.findFirst({ where: eq(schema.salesTeam.ownerId, p.ownerId) });
    const until = p.validUntil ?? validUntil(now, SERVICE_PROPOSAL_VALID_DAYS);
    const key = p.pdfKey ?? (await this.render(p, now, until, false, sellerRow));
    const row = await this.db.transaction(async (tx) => {
      const locked = await this.lock(tx, id);
      if (locked.status !== "aprobada" && locked.status !== "enviada") throw conflict(`La propuesta está ${locked.status}: no se puede enviar.`);
      const quote = locked.quoteId
        ? await tx.query.quotes.findFirst({ where: eq(schema.quotes.id, locked.quoteId) })
        : await this.quotes.createForServices(tx, { leadId: p.leadId, priceTerms: locked.priceTerms, validUntil: until, serviceProposalId: id, number: locked.number }, actor, now);
      if (!quote) throw new NotFoundException(`quote ${locked.quoteId} not found`);
      if (quote.status === "aceptada" || quote.status === "rechazada" || quote.status === "anulada") throw conflict(`La cotización está ${quote.status}.`);
      const lead = await tx.query.leads.findFirst({ where: eq(schema.leads.id, p.leadId) });
      await this.quotes.sendWithin(tx, quote, lead!, key, actor, undefined, {
        services: {
          proposalNumber: locked.number,
          mrcTotal: { amount: locked.mrcTotal, currency: "USD" },
          nrcTotal: { amount: locked.nrcTotal, currency: "USD" },
          ...(sellerRow?.name ?? locked.ownerName ? { sellerName: (sellerRow?.name ?? locked.ownerName)! } : {}),
        },
        channels: [body.channel],
      });
      const [row] = await tx
        .update(schema.serviceProposals)
        .set({ status: "enviada", quoteId: quote.id, pdfKey: key, validUntil: until, sentAt: locked.sentAt ?? now, sentChannel: body.channel, updatedAt: now, updatedBy: actor?.sub ?? "system" })
        .where(eq(schema.serviceProposals.id, id))
        .returning();
      await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: p.leadId, kind: "propuesta_servicios_enviada", data: { serviceProposalId: id, number: locked.number, quoteId: quote.id, channel: body.channel } });
      return row!;
    });
    return this.forViewer(row, actor);
  }

  /** «Descargar PDF»: the stored PDF once sent; before that a fresh render ("BORRADOR" until approved), never stored. */
  async pdfOf(id: string, now = new Date()): Promise<{ buffer: Buffer; filename: string }> {
    const p = await this.load(id);
    if (p.pdfKey) return { buffer: await this.storage.get("contratos", p.pdfKey), filename: `${p.number}.pdf` };
    const draft = p.status !== "aprobada";
    const seller = await this.db.query.salesTeam.findFirst({ where: eq(schema.salesTeam.ownerId, p.ownerId) });
    const html = serviceProposalHtml(await this.viewOf(p, now, p.validUntil ?? validUntil(now, SERVICE_PROPOSAL_VALID_DAYS), draft, seller));
    return { buffer: await this.pdf.fromHtml(html), filename: `${p.number}${draft ? "-borrador" : ""}.pdf` };
  }

  private async render(p: Awaited<ReturnType<ServiceProposalsService["load"]>>, now: Date, until: Date, draft: boolean, seller: typeof schema.salesTeam.$inferSelect | undefined): Promise<string> {
    const buffer = await this.pdf.fromHtml(serviceProposalHtml(await this.viewOf(p, now, until, draft, seller)));
    const key = `service-proposals/${p.id}/${p.number}.pdf`;
    await this.storage.put("contratos", key, buffer, "application/pdf");
    return key;
  }

  private async viewOf(p: Awaited<ReturnType<ServiceProposalsService["load"]>>, now: Date, until: Date, draft: boolean, seller: typeof schema.salesTeam.$inferSelect | undefined): Promise<ServiceProposalView> {
    const cat = await this.catalog.catalogue(now);
    const summaries = Object.fromEntries(cat.services.map((s) => [s.code, { name: s.name, summary: s.summary }]));
    return {
      number: p.number,
      issuedAt: p.sentAt ?? now,
      validUntil: until,
      company: p.lead.company,
      contactName: p.lead.contactName,
      services: p.priceTerms.services!,
      summaries,
      seller: { name: seller?.name ?? p.ownerName, email: seller?.email ?? p.ownerEmail, phone: seller?.phone ?? null },
      flags: { asistente_whatsapp_24_7: this.env.FEATURE_ASISTENTE_WHATSAPP_24_7 === "true", reporte_mensual_automatico: this.env.FEATURE_REPORTE_MENSUAL_AUTOMATICO === "true" },
      draft,
    };
  }

  // ── commissions and sellers (admin) ────────────────────────────────────────

  listCommissions(q: ListCommissionsQuery) {
    const conds: SQL[] = [];
    if (q.status) conds.push(eq(schema.commissions.status, q.status));
    if (q.ownerId) conds.push(eq(schema.commissions.ownerId, q.ownerId));
    return this.db.query.commissions.findMany({ where: conds.length ? and(...conds) : undefined, orderBy: [desc(schema.commissions.signedAt)], limit: 500 });
  }

  async actOnCommission(id: string, body: CommissionActionBody, actor: AuthUser | undefined, now = new Date()) {
    return this.db.transaction(async (tx) => {
      const [c] = await tx.select().from(schema.commissions).where(eq(schema.commissions.id, id)).for("update");
      if (!c) throw new NotFoundException(`commission ${id} not found`);
      let to;
      try {
        to = commissionAction(c.status, body.action);
      } catch (e) {
        if (e instanceof CommissionError) throw conflict(e.message);
        throw e;
      }
      const patch: Partial<typeof schema.commissions.$inferInsert> = { status: to, note: body.note ?? c.note, updatedAt: now, updatedBy: actor?.sub ?? "system" };
      if (to === "pagada") Object.assign(patch, { paidAt: now, paidBy: actor?.sub ?? "system" });
      const [row] = await tx.update(schema.commissions).set(patch).where(eq(schema.commissions.id, id)).returning();
      return row!;
    });
  }

  async setSellerProfile(ownerId: string, body: SellerProfileBody, actor: AuthUser | undefined) {
    const [row] = await this.db
      .update(schema.salesTeam)
      .set({ ...body, updatedAt: new Date(), updatedBy: actor?.sub ?? "system" })
      .where(eq(schema.salesTeam.ownerId, ownerId))
      .returning();
    if (!row) throw new NotFoundException(`seller ${ownerId} not found`);
    return row;
  }

  private async lock(tx: VentasTx, id: string): Promise<Row> {
    const [p] = await tx.select().from(schema.serviceProposals).where(eq(schema.serviceProposals.id, id)).for("update");
    if (!p) throw new NotFoundException(`service proposal ${id} not found`);
    return p;
  }

  private move(status: ProposalStatus, action: ProposalAction): ProposalStatus {
    try {
      return nextStatus(status, action);
    } catch (e) {
      if (e instanceof ProposalError) throw conflict(e.message);
      throw e;
    }
  }
}
