import { asc, inArray } from "drizzle-orm";

import { EQUIPMENT_TYPE_LABEL, TICKET_STATUS_LABEL, customerTimeline } from "../domain/portal.js";
import { SECURITY_STAGES, securityDisplay } from "../domain/security.js";
import type {
  EquipmentView,
  PhotoView,
  PortalEquipmentItem,
  PortalMessageView,
  PortalTicketDetail,
  PortalTicketItem,
  SecurityIncidentView,
  TicketEventView,
  VisitView,
} from "../http/views.js";
import * as schema from "../infrastructure/db/index.js";

import type { MesaTx, VisitRow } from "./agenda.service.js";
import { iso } from "./support.js";
import type { TicketEventRow } from "./ticket-events.js";

/** Row → response mapping of CONTRACT §4.1 (the visit loader batches its lookups). */

export type EquipmentRow = typeof schema.equipment.$inferSelect;
export type PhotoRow = typeof schema.visitPhotos.$inferSelect;

/** Duration shown for a visit whose slot row is gone (cancelled or freed early). */
const DEFAULT_DURATION_MIN = 120;

export function ticketEventView(e: TicketEventRow): TicketEventView {
  return {
    id: e.id,
    kind: e.kind,
    direction: e.direction,
    body: e.body,
    data: e.data,
    authorKind: e.authorKind,
    authorName: e.authorName,
    at: e.at.toISOString(),
  };
}

export function equipmentView(e: EquipmentRow): EquipmentView {
  return {
    id: e.id,
    accountId: e.accountId,
    siteId: e.siteId,
    assetId: e.assetId,
    type: e.type,
    hostname: e.hostname,
    serial: e.serial,
    os: e.os,
    status: e.status,
    source: e.source,
    note: e.note,
    lastSeenAt: iso(e.lastSeenAt),
    updatedAt: e.updatedAt.toISOString(),
  };
}

export function photoView(p: PhotoRow): PhotoView {
  return { id: p.id, contentType: p.contentType, bytes: p.bytes, takenAt: iso(p.takenAt) };
}

const unique = (values: readonly (string | null)[]): string[] => [...new Set(values.filter((v): v is string => v !== null))];

/** Visit rows → views with their slot, ticket number, company, technician and photos (one query per kind of lookup). */
export async function loadVisitViews(tx: MesaTx, rows: readonly VisitRow[]): Promise<VisitView[]> {
  if (rows.length === 0) return [];
  const slotIds = unique(rows.map((r) => r.slotId));
  const ticketIds = unique(rows.map((r) => r.ticketId));
  const accountIds = unique(rows.map((r) => r.accountId));
  const technicianIds = unique(rows.map((r) => r.technicianId));
  const slots =
    slotIds.length > 0
      ? await tx
          .select({ id: schema.techSlots.id, startAt: schema.techSlots.startAt, durationMin: schema.techSlots.durationMin })
          .from(schema.techSlots)
          .where(inArray(schema.techSlots.id, slotIds))
      : [];
  const tickets =
    ticketIds.length > 0
      ? await tx.select({ id: schema.tickets.id, number: schema.tickets.number }).from(schema.tickets).where(inArray(schema.tickets.id, ticketIds))
      : [];
  const accounts =
    accountIds.length > 0
      ? await tx
          .select({ accountId: schema.accountRm.accountId, company: schema.accountRm.company })
          .from(schema.accountRm)
          .where(inArray(schema.accountRm.accountId, accountIds))
      : [];
  const technicians =
    technicianIds.length > 0
      ? await tx
          .select({ id: schema.technicians.id, name: schema.technicians.name })
          .from(schema.technicians)
          .where(inArray(schema.technicians.id, technicianIds))
      : [];
  const photos = await tx
    .select()
    .from(schema.visitPhotos)
    .where(
      inArray(
        schema.visitPhotos.visitId,
        rows.map((r) => r.id),
      ),
    )
    .orderBy(asc(schema.visitPhotos.createdAt));
  const slotById = new Map(slots.map((s) => [s.id, s]));
  const numberById = new Map(tickets.map((t) => [t.id, t.number]));
  const companyById = new Map(accounts.map((a) => [a.accountId, a.company]));
  const techById = new Map(technicians.map((t) => [t.id, t]));
  return rows.map((v) => {
    const slot = v.slotId ? slotById.get(v.slotId) : undefined;
    const tech = v.technicianId ? techById.get(v.technicianId) : undefined;
    return {
      id: v.id,
      ticketId: v.ticketId,
      ticketNumber: v.ticketId ? (numberById.get(v.ticketId) ?? null) : null,
      accountId: v.accountId,
      company: v.accountId ? (companyById.get(v.accountId) ?? null) : null,
      leadId: v.leadId,
      kind: v.kind,
      status: v.status,
      scheduledAt: v.scheduledAt.toISOString(),
      durationMin: slot?.durationMin ?? DEFAULT_DURATION_MIN,
      address: v.address,
      siteId: v.siteId,
      technician: tech ? { id: tech.id, name: tech.name } : null,
      checkinAt: iso(v.checkinAt),
      checkinGeo: v.checkinGeo
        ? { lat: v.checkinGeo.lat, lng: v.checkinGeo.lng, ...(v.checkinGeo.accuracyM !== undefined ? { accuracyM: v.checkinGeo.accuracyM } : {}) }
        : null,
      checkoutAt: iso(v.checkoutAt),
      summary: v.summary,
      notes: v.notes,
      billableExtra: v.billableExtra,
      period: v.period,
      sinCheckinAlertedAt: iso(v.sinCheckinAlertedAt),
      photos: photos.filter((p) => p.visitId === v.id).map(photoView),
      slot: slot ? { startAt: slot.startAt.toISOString(), durationMin: slot.durationMin } : null,
      ...(v.billableExtra ? { extraQuote: extraQuoteView(v) } : {}),
    };
  });
}

/** A1 (§5.4): the quote tracking of a billable extra visit (null status → "pendiente"). */
export function extraQuoteView(v: VisitRow): NonNullable<VisitView["extraQuote"]> {
  return { status: v.extraQuoteStatus ?? "pendiente", number: v.extraQuoteNumber, validUntil: iso(v.extraQuoteValidUntil) };
}

// ── Phase 5: portal mappers (§5.2) ──────────────────────────────────────────

type TicketRowLite = typeof schema.tickets.$inferSelect;

/** `GET /portal/tickets` row: no SLA, assignee, classification or internal fields. */
export function portalTicketItem(t: TicketRowLite): PortalTicketItem {
  return {
    id: t.id,
    number: t.number,
    subject: t.subject,
    status: t.status,
    statusLabel: TICKET_STATUS_LABEL[t.status],
    channel: t.channel,
    openedAt: t.openedAt.toISOString(),
    resolvedAt: iso(t.resolvedAt),
    lastActivityAt: t.updatedAt.toISOString(),
  };
}

/** `GET /portal/tickets/:id`: the customer timeline (domain `customerTimeline`) and the ticket's visits. */
export function portalTicketDetail(
  t: TicketRowLite,
  events: readonly TicketEventRow[],
  visits: readonly VisitRow[],
  siteName: string | null,
): PortalTicketDetail {
  return {
    id: t.id,
    number: t.number,
    subject: t.subject,
    description: t.description,
    status: t.status,
    statusLabel: TICKET_STATUS_LABEL[t.status],
    openedAt: t.openedAt.toISOString(),
    resolvedAt: iso(t.resolvedAt),
    closedAt: iso(t.closedAt),
    customerSummary: t.customerSummary,
    site: siteName ? { name: siteName } : null,
    events: customerTimeline(events),
    visits: visits.map((v) => ({
      id: v.id,
      kind: v.kind,
      status: v.status,
      scheduledAt: v.scheduledAt.toISOString(),
      checkinAt: iso(v.checkinAt),
      checkoutAt: iso(v.checkoutAt),
    })),
  };
}

/** A customer reply as the portal shows it. */
export function portalMessageView(e: TicketEventRow): PortalMessageView {
  return { id: e.id, kind: "mensaje", direction: "in", authorName: e.authorName, body: e.body ?? "", at: e.at.toISOString() };
}

/** `GET /portal/equipment` row (retired items never reach this mapper). */
export function portalEquipmentItem(e: EquipmentRow, siteName: string | null): PortalEquipmentItem {
  return {
    id: e.id,
    type: e.type,
    typeLabel: EQUIPMENT_TYPE_LABEL[e.type],
    hostname: e.hostname,
    os: e.os,
    serial: e.serial,
    siteName,
    source: e.source,
    status: e.status === "retirado" ? "desconocido" : e.status,
    lastSeenAt: iso(e.lastSeenAt),
    assetId: e.assetId,
  };
}

export type SecurityIncidentRow = typeof schema.securityIncidents.$inferSelect;

/** A1 (§5.2.6): the record as the ERP reads it, with the clock display as of `now`. */
export function securityIncidentView(r: SecurityIncidentRow, now: Date): SecurityIncidentView {
  const display = securityDisplay({ knownAt: r.knownAt, status: r.status }, now);
  return {
    knownAt: r.knownAt.toISOString(),
    deadlineAt: r.deadlineAt.toISOString(),
    status: r.status,
    display: display.state,
    hoursLeft: display.hoursLeft,
    detectedBy: r.detectedBy,
    personalData: r.personalData,
    summary: r.summary,
    measures: r.measures,
    dataCategories: r.dataCategories,
    affectedEstimate: r.affectedEstimate,
    confirmedBy: r.confirmedBy,
    confirmedAt: r.confirmedAt.toISOString(),
    customerReportedAt: iso(r.customerReportedAt),
    closedReason: r.closedReason,
    closeNote: r.closeNote,
    closedAt: iso(r.closedAt),
    notices: SECURITY_STAGES.map((stage) => ({ stage, at: r.state.sent[stage] ?? null, skipped: r.state.skipped.includes(stage) })),
    simulated: r.state.simulated === true,
  };
}
