import { Inject, Injectable } from "@nestjs/common";
import { InstalacionAceptada, VisitaFormularioListo } from "@vijor/events";
import { DB, LOGGER, type Logger, OutboxWriter, PdfService, StorageService } from "@vijor/service-kit";
import { and, asc, eq, gt, gte, isNull, lt, lte } from "drizzle-orm";

import { INSTALL_CHECKS } from "../domain/visit.js";
import * as schema from "../infrastructure/db/index.js";
import { visitFormHtml } from "../infrastructure/visit-form.html.js";

import type { MesaDb } from "./support.js";

export const VISIT_KIND_LABEL: Record<string, string> = {
  instalacion: "Instalación nueva",
  soporte: "Soporte en sitio",
  preventiva: "Mantenimiento preventivo",
  preventa: "Visita técnica sin costo",
};

/** Graph takes attachments below 3 MB; the photos past this size stay in the ERP. */
export const FORM_MAX_BYTES = 2_800_000;
const MAX_PHOTOS = 8;
const MAX_ATTEMPTS = 5;
const LOOKBACK_MS = 7 * 24 * 3600 * 1000;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function emailOf(...values: (string | null | undefined)[]): string | undefined {
  for (const v of values) if (v && EMAIL.test(v.trim())) return v.trim().toLowerCase();
  return undefined;
}

/**
 * O4: the "Formulario de atención" of every finished visit (any kind). The sweep renders it once the visit is `hecha`
 * (retries up to 5 times), stores it in bucket `reportes` and publishes `mesa.visita.formulario` for notificaciones.
 */
@Injectable()
export class VisitFormService {
  constructor(
    @Inject(DB) private readonly db: MesaDb,
    @Inject(StorageService) private readonly storage: StorageService,
    @Inject(PdfService) private readonly pdf: PdfService,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  async sweep(now = new Date()): Promise<number> {
    const due = await this.db
      .select({ id: schema.visits.id })
      .from(schema.visits)
      .where(
        and(
          eq(schema.visits.status, "hecha"),
          isNull(schema.visits.reportKey),
          lt(schema.visits.reportAttempts, MAX_ATTEMPTS),
          gt(schema.visits.checkoutAt, new Date(now.getTime() - LOOKBACK_MS)),
        ),
      )
      .orderBy(asc(schema.visits.checkoutAt))
      .limit(3);
    let done = 0;
    for (const { id } of due) {
      try {
        if (await this.build(id)) done++;
      } catch (err) {
        this.log.error({ err, visitId: id }, "service form failed; retried by the next sweep");
        const [v] = await this.db.select({ n: schema.visits.reportAttempts }).from(schema.visits).where(eq(schema.visits.id, id));
        await this.db.update(schema.visits).set({ reportAttempts: (v?.n ?? 0) + 1 }).where(eq(schema.visits.id, id));
      }
    }
    return done;
  }

  async build(visitId: string): Promise<boolean> {
    const [v] = await this.db.select().from(schema.visits).where(eq(schema.visits.id, visitId));
    if (!v || v.status !== "hecha" || v.reportKey || !v.checkoutAt) return false;
    const [tech] = v.technicianId ? await this.db.select().from(schema.technicians).where(eq(schema.technicians.id, v.technicianId)) : [];
    const [ticket] = v.ticketId ? await this.db.select().from(schema.tickets).where(eq(schema.tickets.id, v.ticketId)) : [];
    const [account] = v.accountId ? await this.db.select().from(schema.accountRm).where(eq(schema.accountRm.accountId, v.accountId)) : [];
    const site = account?.sites.find((s) => s.siteId === v.siteId);
    const photoRows = await this.db.select().from(schema.visitPhotos).where(eq(schema.visitPhotos.visitId, v.id)).orderBy(asc(schema.visitPhotos.createdAt));
    const photos: string[] = [];
    for (const p of photoRows.slice(0, MAX_PHOTOS)) {
      try {
        photos.push(`data:${p.contentType};base64,${(await this.storage.get("fotos", p.key)).toString("base64")}`);
      } catch (err) {
        this.log.warn({ err, visitId, photoId: p.id }, "photo missing from the service form");
      }
    }
    const signature = v.signatureKey && v.signerName
      ? { name: v.signerName, idNumber: v.signerIdNumber, image: `data:image/png;base64,${(await this.storage.get("firmas", v.signatureKey)).toString("base64")}` }
      : null;
    const isInstall = v.kind === "instalacion";
    const number = `${isInstall ? "AI" : "FA"}-${v.checkoutAt.toISOString().slice(0, 10).replaceAll("-", "")}-${v.id.slice(0, 6).toUpperCase()}`;
    // Plan B: the equipment registered during the visit (an hour of margin each side) goes into the acta
    const from = new Date((v.checkinAt ?? v.scheduledAt).getTime() - 3600_000);
    const until = new Date(v.checkoutAt.getTime() + 3600_000);
    const equipment = isInstall && v.accountId
      ? await this.db.select().from(schema.equipment).where(and(eq(schema.equipment.accountId, v.accountId), gte(schema.equipment.createdAt, from), lte(schema.equipment.createdAt, until)))
      : [];
    const done = new Set(v.checklist ?? []);
    const install = isInstall
      ? { checks: INSTALL_CHECKS.map((c) => ({ label: c.label, ok: done.has(c.code) })), equipment: equipment.map((e) => ({ type: e.type, name: e.hostname, serial: e.serial })) }
      : undefined;
    const company = account?.company ?? "Cliente";
    const kindLabel = VISIT_KIND_LABEL[v.kind] ?? v.kind;
    const render = (shown: string[]) =>
      this.pdf.fromHtml(
        visitFormHtml({
          number,
          kindLabel,
          company,
          siteName: site?.name ?? null,
          address: v.address,
          ticketNumber: ticket?.number ?? null,
          technician: tech?.name ?? "Técnico de Vijor Networks",
          scheduledAt: v.scheduledAt,
          checkinAt: v.checkinAt,
          checkoutAt: v.checkoutAt!,
          summary: v.summary,
          photos: shown,
          omittedPhotos: photoRows.length - shown.length,
          signature,
          customerAbsent: v.customerAbsent,
          install,
        }),
      );
    let shown = photos;
    let pdf = await render(shown);
    while (pdf.length > FORM_MAX_BYTES && shown.length > 0) {
      shown = shown.slice(0, Math.floor(shown.length / 2));
      pdf = await render(shown);
    }
    const filename = `${isInstall ? "acta-instalacion" : "formulario-atencion"}-${number}.pdf`;
    const key = `visitas/${v.id}/${filename}`;
    await this.storage.put("reportes", key, pdf, "application/pdf");
    const customerEmail = emailOf(ticket?.requesterEmail, ...(account?.contacts ?? []).map((c) => (c as { email?: string | null }).email), account?.billingEmail);
    await this.db.transaction(async (tx) => {
      const [locked] = await tx.select({ reportKey: schema.visits.reportKey }).from(schema.visits).where(eq(schema.visits.id, v.id)).for("update");
      if (locked?.reportKey) return;
      await tx.update(schema.visits).set({ reportKey: key, updatedAt: new Date() }).where(eq(schema.visits.id, v.id));
      await this.outbox.enqueue(
        tx,
        VisitaFormularioListo,
        {
          visitId: v.id,
          ...(v.ticketId ? { ticketId: v.ticketId } : {}),
          ...(ticket?.number ? { ticketNumber: ticket.number } : {}),
          ...(v.accountId ? { accountId: v.accountId } : {}),
          ...(v.leadId ? { leadId: v.leadId } : {}),
          kind: v.kind,
          at: v.checkoutAt!.toISOString(),
          technicianName: tech?.name ?? "Técnico de Vijor Networks",
          ...(v.signerName ? { signerName: v.signerName } : {}),
          customerName: company.slice(0, 200),
          ...(customerEmail ? { customerEmail } : {}),
          pdfKey: key,
          filename,
        },
        ticket?.correlationId ? { correlationId: ticket.correlationId } : {},
      );
      // Plan B (Pablo 16-12): a signed installation acta starts the service and its billing
      if (isInstall && v.accountId && v.signerName && !v.customerAbsent) {
        await this.outbox.enqueue(
          tx,
          InstalacionAceptada,
          { accountId: v.accountId, visitId: v.id, actaNumber: number, signerName: v.signerName, at: v.checkoutAt!.toISOString() },
          ticket?.correlationId ? { correlationId: ticket.correlationId } : {},
        );
      }
    });
    this.log.info({ visitId, bytes: pdf.length, photos: shown.length }, "service form stored");
    return true;
  }

  async file(visitId: string): Promise<{ body: Buffer; filename: string } | null> {
    const [v] = await this.db.select({ key: schema.visits.reportKey }).from(schema.visits).where(eq(schema.visits.id, visitId));
    if (!v?.key) return null;
    return { body: await this.storage.get("reportes", v.key), filename: v.key.split("/").pop()! };
  }
}
