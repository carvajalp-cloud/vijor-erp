import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { type AuthUser, DB, type Database, PdfService, StorageService } from "@vijor/service-kit";
import { and, desc, eq, type SQL } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { computeProposal, DEFAULT_TAX_RATE, DEFAULT_VALID_DAYS, nextStatus, type ProposalAction, ProposalError, type ProposalStatus, validUntil } from "../domain/proposal.js";
import * as schema from "../infrastructure/db/index.js";
import { type ProposalView, proposalHtml } from "../infrastructure/pdf/proposal.html.js";

import type { ListProposalsQuery, ProposalActionBody, ProposalBody } from "./inputs.js";
import { nextNumber } from "./numbering.js";
import { ProspectingService } from "./prospecting.service.js";

type Db = Database<typeof schema>;
type Row = typeof schema.projectProposals.$inferSelect;

const domainError = (e: unknown): never => {
  if (e instanceof ProposalError) throw new BadRequestException({ message: e.message, errors: [{ path: "proposal", code: e.code, message: e.message }] });
  throw e;
};

/**
 * Phase 8: project proposals. Draft → por_aprobar → aprobada (admin only) → enviada (the PDF is stored and the
 * seller sends it) → aceptada | rechazada. No events: they are internal to ventas and never billed by facturacion.
 */
@Injectable()
export class ProposalsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(PdfService) private readonly pdf: PdfService,
    @Inject(StorageService) private readonly storage: StorageService,
    @Inject(ProspectingService) private readonly prospecting: ProspectingService,
  ) {}

  preview(lines: ProposalBody["lines"], taxRate?: string) {
    try {
      return computeProposal(lines, taxRate ?? DEFAULT_TAX_RATE);
    } catch (e) {
      return domainError(e);
    }
  }

  list(q: ListProposalsQuery) {
    const conds: SQL[] = [];
    if (q.status) conds.push(eq(schema.projectProposals.status, q.status));
    if (q.leadId) conds.push(eq(schema.projectProposals.leadId, q.leadId));
    return this.db.query.projectProposals.findMany({
      where: conds.length ? and(...conds) : undefined,
      orderBy: [desc(schema.projectProposals.createdAt)],
      limit: q.limit,
      columns: { lines: false },
      with: { lead: { columns: { id: true, contactName: true, company: true, ownerName: true } } },
    });
  }

  async get(id: string) {
    const p = await this.db.query.projectProposals.findFirst({ where: eq(schema.projectProposals.id, id), with: { lead: { columns: { id: true, contactName: true, company: true, contactRole: true, ownerName: true, stage: true } } } });
    if (!p) throw new NotFoundException(`proposal ${id} not found`);
    return p;
  }

  async create(leadId: string, body: ProposalBody, actor: AuthUser | undefined, now = new Date()) {
    const totals = this.preview(body.lines, body.taxRate);
    const by = actor?.sub ?? "system";
    return this.db.transaction(async (tx) => {
      const lead = await tx.query.leads.findFirst({ where: eq(schema.leads.id, leadId), columns: { id: true } });
      if (!lead) throw new NotFoundException(`lead ${leadId} not found`);
      const number = await nextNumber(tx, "PRO", now);
      const [row] = await tx
        .insert(schema.projectProposals)
        .values({
          id: uuidv7(),
          number,
          leadId,
          title: body.title,
          lines: totals.lines,
          taxRate: body.taxRate ?? DEFAULT_TAX_RATE,
          subtotal: totals.subtotal,
          tax: totals.tax,
          total: totals.total,
          costTotal: totals.costTotal,
          marginPercent: totals.marginPercent,
          validDays: body.validDays ?? DEFAULT_VALID_DAYS,
          paymentTerms: body.paymentTerms ?? null,
          deliveryTerms: body.deliveryTerms ?? null,
          notes: body.notes ?? null,
          createdBy: by,
          updatedBy: by,
        })
        .returning();
      await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId, kind: "propuesta_creada", data: { proposalId: row!.id, number, total: totals.total, by } });
      return row!;
    });
  }

  async update(id: string, body: ProposalBody, actor: AuthUser | undefined) {
    const totals = this.preview(body.lines, body.taxRate);
    return this.db.transaction(async (tx) => {
      const p = await this.lock(tx, id);
      this.move(p.status, "editar");
      const [row] = await tx
        .update(schema.projectProposals)
        .set({
          title: body.title,
          lines: totals.lines,
          taxRate: body.taxRate ?? DEFAULT_TAX_RATE,
          subtotal: totals.subtotal,
          tax: totals.tax,
          total: totals.total,
          costTotal: totals.costTotal,
          marginPercent: totals.marginPercent,
          validDays: body.validDays ?? DEFAULT_VALID_DAYS,
          paymentTerms: body.paymentTerms ?? null,
          deliveryTerms: body.deliveryTerms ?? null,
          notes: body.notes ?? null,
          updatedAt: new Date(),
          updatedBy: actor?.sub ?? "system",
        })
        .where(eq(schema.projectProposals.id, id))
        .returning();
      return row!;
    });
  }

  async act(id: string, body: ProposalActionBody, actor: AuthUser | undefined, now = new Date()) {
    if (body.action === "aprobar" && !actor?.roles.includes("admin")) {
      throw new ForbiddenException({ message: "solo_admin", errors: [{ path: "action", code: "solo_admin", message: "Solo un administrador puede aprobar una propuesta." }] });
    }
    if ((body.action === "devolver" || body.action === "rechazar") && !body.note) {
      throw new BadRequestException({ message: "validation failed", errors: [{ path: "note", code: "motivo_requerido", message: "Escribe el motivo." }] });
    }
    // rendering happens before the transaction (Gotenberg can take a few seconds); the status is re-checked under lock
    let pdfKey: string | undefined;
    if (body.action === "marcar_enviada") {
      const current = await this.get(id);
      this.move(current.status, "marcar_enviada");
      pdfKey = await this.render(current, now, false);
    }
    const by = actor?.sub ?? "system";
    const name = actor?.name ?? actor?.email ?? null;
    return this.db.transaction(async (tx) => {
      const p = await this.lock(tx, id);
      const to = this.move(p.status, body.action);
      const patch: Partial<typeof schema.projectProposals.$inferInsert> = { status: to, updatedAt: now, updatedBy: by };
      switch (body.action) {
        case "enviar_a_aprobacion":
          patch.submittedAt = now;
          patch.reviewNote = null;
          break;
        case "aprobar":
          patch.approvedAt = now;
          patch.approvedBy = by;
          patch.approvedByName = name;
          patch.reviewNote = body.note ?? null;
          break;
        case "devolver":
          patch.approvedAt = null;
          patch.approvedBy = null;
          patch.approvedByName = null;
          patch.reviewNote = body.note ?? null;
          break;
        case "marcar_enviada":
          patch.sentAt = now;
          patch.validUntil = validUntil(now, p.validDays);
          patch.pdfKey = pdfKey!;
          break;
        default:
          patch.decidedAt = now;
          patch.decisionNote = body.note ?? null;
      }
      const [row] = await tx.update(schema.projectProposals).set(patch).where(eq(schema.projectProposals.id, id)).returning();
      await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: p.leadId, kind: `propuesta_${to}`, data: { proposalId: id, number: p.number, note: body.note ?? null, by } });
      // sending and the customer's answer are touches of the funnel (manual stages 6 and 7)
      if (body.action === "marcar_enviada") await this.prospecting.addActivityInTx(tx, p.leadId, { kind: "correo", outcome: "propuesta_enviada", subject: `Propuesta ${p.number} enviada` }, actor, now);
      return row!;
    });
  }

  /** The stored PDF once sent; before that a fresh "BORRADOR" render for review (never stored). */
  async pdfOf(id: string): Promise<{ buffer: Buffer; filename: string }> {
    const p = await this.get(id);
    if (p.pdfKey) return { buffer: await this.storage.get("contratos", p.pdfKey), filename: `${p.number}.pdf` };
    const draft = p.status !== "aprobada";
    const html = proposalHtml(this.viewOf(p, new Date(), draft));
    return { buffer: await this.pdf.fromHtml(html), filename: `${p.number}${draft ? "-borrador" : ""}.pdf` };
  }

  private async render(p: Awaited<ReturnType<ProposalsService["get"]>>, now: Date, draft: boolean): Promise<string> {
    const buffer = await this.pdf.fromHtml(proposalHtml(this.viewOf(p, now, draft)));
    const key = `proposals/${p.id}/${p.number}.pdf`;
    await this.storage.put("contratos", key, buffer, "application/pdf");
    return key;
  }

  private viewOf(p: Awaited<ReturnType<ProposalsService["get"]>>, now: Date, draft: boolean): ProposalView {
    return {
      number: p.number,
      title: p.title,
      issuedAt: p.sentAt ?? now,
      validUntil: p.validUntil ?? validUntil(now, p.validDays),
      company: p.lead.company,
      contactName: p.lead.contactName,
      contactRole: p.lead.contactRole,
      lines: p.lines,
      taxRate: p.taxRate,
      subtotal: p.subtotal,
      tax: p.tax,
      total: p.total,
      paymentTerms: p.paymentTerms,
      deliveryTerms: p.deliveryTerms,
      notes: p.notes,
      approvedByName: p.approvedByName,
      draft,
    };
  }

  private async lock(tx: Parameters<Parameters<Db["transaction"]>[0]>[0], id: string): Promise<Row> {
    const [p] = await tx.select().from(schema.projectProposals).where(eq(schema.projectProposals.id, id)).for("update");
    if (!p) throw new NotFoundException(`proposal ${id} not found`);
    return p;
  }

  private move(status: ProposalStatus, action: ProposalAction): ProposalStatus {
    try {
      return nextStatus(status, action);
    } catch (e) {
      if (e instanceof ProposalError) throw new ConflictException({ message: e.message, errors: [{ path: "status", code: "invalid_transition", message: e.message }] });
      throw e;
    }
  }
}
