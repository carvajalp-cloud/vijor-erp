import { BadRequestException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { DB, type Database, ENV, LOGGER, type Logger, StorageService } from "@vijor/service-kit";
import { and, desc, eq } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { type SiteDiagnosticEnvelope, decodeBill, diagnosticOutcome, diagnosticSummary, signDiagnosticLink, verifyDiagnosticLink } from "../domain/diagnostic.js";
import { isValidEmail, normalizePhone } from "../domain/lead.js";
import * as schema from "../infrastructure/db/index.js";

import type { CreateLeadBody } from "./inputs.js";
import { LeadsService } from "./leads.service.js";
import { ProspectingService } from "./prospecting.service.js";

type Db = Database<typeof schema>;

export interface DiagnosticsEnv {
  DIAG_LINK_SECRET?: string | undefined;
  DIAGNOSTIC_URL: string;
}

const fail = (path: string, message: string) => new BadRequestException({ message: "validation failed", errors: [{ path, message }] });

/** Phase O3: self-diagnoses received from the Worker, the signed links the vendedora sends, and the ERP's view. */
@Injectable()
export class DiagnosticsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(LeadsService) private readonly leads: LeadsService,
    @Inject(ProspectingService) private readonly prospecting: ProspectingService,
    @Inject(StorageService) private readonly storage: StorageService,
    @Inject(ENV) private readonly env: DiagnosticsEnv,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  /**
   * Stores one diagnosis, idempotent by the Worker's delivery id (`webhook_inbox`, source `diagnosticos`). With a link
   * it joins that lead; without one it creates a lead (channel `autodiagnostico`). A diagnosis that did not finish
   * becomes a WhatsApp task for the lead's owner (or «Sin asignar»): the vendedora picks it up (spec §2).
   */
  async receive(
    e: SiteDiagnosticEnvelope,
    contact: CreateLeadBody | undefined,
    deliveryId: string,
    now = new Date(),
  ): Promise<{ id: string; leadId: string; outcome: "completo" | "fallido"; duplicate: false } | { duplicate: true }> {
    let linkedLead: string | undefined;
    if (e.link) {
      const secret = this.env.DIAG_LINK_SECRET;
      if (!secret) throw new ServiceUnavailableException({ message: "diagnostic_links_disabled" });
      const check = verifyDiagnosticLink(secret, e.link, Math.floor(now.getTime() / 1000));
      if (!check.ok) throw new BadRequestException({ message: "enlace_invalido", reason: check.reason });
      linkedLead = check.leadId;
    } else if (!contact) {
      throw fail("contact", "indica tu nombre y un teléfono");
    }
    const phone = contact ? normalizePhone(contact.phone) : undefined;
    const email = contact && isValidEmail(contact.email) ? contact.email : undefined;
    if (!linkedLead && !phone && !email) throw fail("phone", "indica un teléfono o un correo válido");

    const bill = e.bill ? decodeBill(e.bill) : undefined;
    if (bill && !bill.ok) throw fail("bill", bill.message);
    // keyed by the delivery: a retry overwrites the same object instead of leaving an orphan
    const billKey = bill?.ok ? `diagnosticos/${deliveryId}/factura.${bill.ext}` : null;
    if (bill?.ok && billKey && e.bill) await this.storage.put("fotos", billKey, bill.bytes, e.bill.contentType);

    const outcome = diagnosticOutcome(e.step, e.answers, e.connection);
    const summary = diagnosticSummary(outcome, e.step, e.answers);
    return this.db.transaction(async (tx) => {
      const claimed = await tx
        .insert(schema.webhookInbox)
        .values({ source: "diagnosticos", externalId: deliveryId, payload: { step: e.step } })
        .onConflictDoNothing()
        .returning({ id: schema.webhookInbox.externalId });
      if (claimed.length === 0) return { duplicate: true as const };

      let leadId = linkedLead;
      if (leadId) {
        const lead = await tx.query.leads.findFirst({ where: eq(schema.leads.id, leadId), columns: { id: true } });
        if (!lead) throw new NotFoundException({ message: "lead not found" });
      } else {
        const ctx = { ip: e.client.ip, userAgent: e.client.userAgent };
        leadId = (await this.leads.insertLeadTx(tx, "contacto", contact as CreateLeadBody, { phone, email }, ctx, "autodiagnostico")).id;
      }

      const id = uuidv7();
      await tx.insert(schema.diagnostics).values({
        id,
        leadId,
        outcome,
        step: e.step,
        answers: e.answers ?? null,
        connection: e.connection ?? null,
        billKey,
        billType: billKey && e.bill ? e.bill.contentType : null,
        client: { ip: e.client.ip ?? null, userAgent: e.client.userAgent?.slice(0, 300) ?? null },
        createdBy: "autodiagnostico",
        updatedBy: "autodiagnostico",
      });
      await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId, kind: "diagnostico", data: { diagnosticId: id, outcome } });
      await this.prospecting.recordDiagnostic(tx, leadId, id, outcome, summary, now);
      await tx
        .update(schema.webhookInbox)
        .set({ processedAt: new Date() })
        .where(and(eq(schema.webhookInbox.source, "diagnosticos"), eq(schema.webhookInbox.externalId, deliveryId)));
      this.log.info({ diagnosticId: id, leadId, outcome }, "diagnostic stored");
      return { id, leadId, outcome, duplicate: false as const };
    });
  }

  /** The lead's diagnoses, newest first; the bill photo as a 10-minute link. */
  async list(leadId: string) {
    const rows = await this.db.select().from(schema.diagnostics).where(eq(schema.diagnostics.leadId, leadId)).orderBy(desc(schema.diagnostics.createdAt)).limit(20);
    return Promise.all(
      rows.map(async (r) => ({
        id: r.id,
        outcome: r.outcome,
        step: r.step,
        answers: r.answers,
        connection: r.connection,
        createdAt: r.createdAt,
        billUrl: r.billKey ? await this.storage.presignGet("fotos", r.billKey, 600) : null,
        billType: r.billType,
      })),
    );
  }

  /** A signed link for the vendedora or the agent to send (valid 14 days). */
  async link(leadId: string, now = new Date()): Promise<{ url: string; expiresAt: string }> {
    const secret = this.env.DIAG_LINK_SECRET;
    if (!secret) throw new ServiceUnavailableException({ message: "diagnostic_links_disabled" });
    const lead = await this.db.query.leads.findFirst({ where: eq(schema.leads.id, leadId), columns: { id: true } });
    if (!lead) throw new NotFoundException({ message: "lead not found" });
    const { token, exp } = signDiagnosticLink(secret, leadId, Math.floor(now.getTime() / 1000));
    return { url: `${this.env.DIAGNOSTIC_URL}?e=${encodeURIComponent(token)}`, expiresAt: new Date(exp * 1000).toISOString() };
  }
}
