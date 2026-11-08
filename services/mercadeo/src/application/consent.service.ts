import { Inject, Injectable } from "@nestjs/common";
import { ConsentimientoCambiado, type PayloadOf, type PreferenciaCambiada, type WhatsappRecibido } from "@vijor/events";
import { type AuthUser, DB, ENV, OutboxWriter } from "@vijor/service-kit";
import { and, eq } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { maskAddress } from "../domain/mask.js";
import * as schema from "../infrastructure/db/index.js";

import { type ContactPointRow, ContactPointsService } from "./contact-points.service.js";
import { EnrollmentsService } from "./enrollments.service.js";
import { type EventMeta, type MerDb, type MerEnv, type MerTx, NOT_FOUND, TOKEN_RE, emailAddress, fail, waAddress } from "./support.js";

type Source = "staff" | "whatsapp_palabra" | "enlace_correo";

/**
 * Consent per address (CONTRACT D17, D18, D24, D25, F7): staff opt-in with evidence, opt-out by staff, the e-mail
 * link (portal → public token endpoints) or the WhatsApp keyword (handled in notificaciones, echoed here). Every
 * staff/link change emits `mercadeo.consentimiento.cambiado`; the keyword does not (notificaciones already suppressed
 * the number). An opt-out stops the person's active enrolments (`baja`).
 */
@Injectable()
export class ConsentService {
  constructor(
    @Inject(DB) private readonly db: MerDb,
    @Inject(ENV) private readonly env: MerEnv,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(ContactPointsService) private readonly cps: ContactPointsService,
    @Inject(EnrollmentsService) private readonly enrollments: EnrollmentsService,
  ) {}

  /** Status change + `consent_events` row (+ event unless the keyword) + stop on opt-out. Idempotent per status. */
  private async change(
    tx: MerTx,
    cp: ContactPointRow,
    x: { status: "aceptado" | "baja"; source: Source; evidence?: string | undefined; actor?: AuthUser | undefined; at: Date; emit: boolean; force?: boolean },
  ): Promise<ContactPointRow> {
    if (cp.status === x.status && !x.force) return cp;
    const [updated] = await tx
      .update(schema.contactPoints)
      .set({ status: x.status, statusChangedAt: x.at, updatedAt: new Date(), ...(x.actor ? { updatedBy: x.actor.sub } : {}) })
      .where(eq(schema.contactPoints.id, cp.id))
      .returning();
    await tx.insert(schema.consentEvents).values({
      id: uuidv7(),
      tenantId: this.env.TENANT_ID,
      contactPointId: cp.id,
      status: x.status,
      source: x.source,
      evidence: x.evidence ?? null,
      actorSub: x.actor?.sub ?? null,
      actorName: x.actor?.name ?? null,
      at: x.at,
    });
    if (x.emit) {
      await this.outbox.enqueue(tx, ConsentimientoCambiado, {
        contactPointId: cp.id,
        channel: cp.channel,
        address: cp.address,
        status: x.status,
        source: x.source,
        at: x.at.toISOString(),
      });
    }
    if (x.status === "baja" && cp.leadId) await this.enrollments.stopForLead(tx, cp.leadId, "baja");
    return updated as ContactPointRow;
  }

  private async load(tx: MerTx, id: string): Promise<ContactPointRow> {
    const [cp] = await tx
      .select()
      .from(schema.contactPoints)
      .where(and(eq(schema.contactPoints.id, id), eq(schema.contactPoints.tenantId, this.env.TENANT_ID)))
      .for("update");
    if (!cp) throw fail.notFound(NOT_FOUND.contactPoint);
    return cp;
  }

  /** `POST /contact-points/:id/opt-in {evidence}`: evidence ≥ 10 characters (400 evidencia_requerida). */
  async optIn(id: string, evidence: string | undefined, actor: AuthUser | undefined) {
    const ev = (evidence ?? "").trim();
    if (ev.length < 10) throw fail.badRequest("evidencia_requerida");
    return this.db.transaction(async (tx) => {
      const cp = await this.load(tx, id);
      const out = await this.change(tx, cp, { status: "aceptado", source: "staff", evidence: ev, actor, at: new Date(), emit: true, force: true });
      return { id: out.id, status: out.status };
    });
  }

  /** `POST /contact-points/:id/opt-out {evidence?}`. */
  async optOut(id: string, evidence: string | undefined, actor: AuthUser | undefined) {
    return this.db.transaction(async (tx) => {
      const cp = await this.load(tx, id);
      const ev = evidence?.trim();
      const out = await this.change(tx, cp, { status: "baja", source: "staff", evidence: ev ? ev : undefined, actor, at: new Date(), emit: true });
      return { id: out.id, status: out.status };
    });
  }

  /** `GET /public/preferences/:token` → `{ channel, masked, status }`; 404 bad/unknown token (unique-index lookup). */
  async publicGet(token: string) {
    if (!TOKEN_RE.test(token)) throw fail.notFound(NOT_FOUND.token);
    const cp = await this.cps.byToken(token);
    if (!cp) throw fail.notFound(NOT_FOUND.token);
    return { channel: cp.channel, masked: maskAddress(cp.channel, cp.address), status: cp.status };
  }

  /** `POST /public/preferences/:token/opt-out` → `{ status: "baja" }`, idempotent (always 200 for a known token). */
  async publicOptOut(token: string): Promise<{ status: "baja" }> {
    if (!TOKEN_RE.test(token)) throw fail.notFound(NOT_FOUND.token);
    const found = await this.cps.byToken(token);
    if (!found) throw fail.notFound(NOT_FOUND.token);
    if (found.status === "baja") return { status: "baja" };
    await this.db.transaction(async (tx) => {
      const cp = await this.load(tx, found.id);
      await this.change(tx, cp, { status: "baja", source: "enlace_correo", at: new Date(), emit: true });
    });
    return { status: "baja" };
  }

  /**
   * `notificaciones.preferencia.cambiada` (D24): the number is `baja` (contact point created when unknown, so the
   * opt-out is remembered), `consent_events` source `whatsapp_palabra`, enrolments stopped. No echo event.
   */
  async onKeywordOptOut(tx: MerTx, p: PayloadOf<typeof PreferenciaCambiada>, _meta: EventMeta): Promise<void> {
    const address = waAddress(p.address);
    if (!address) return;
    const cp = (await this.cps.byAddress(tx, "whatsapp", address)) ?? (await this.cps.upsert(tx, { channel: "whatsapp", address, leadId: p.matchedLeadId, accountId: p.matchedAccountId }));
    const locked = await this.load(tx, cp.id);
    await this.change(tx, locked, { status: "baja", source: "whatsapp_palabra", at: new Date(p.receivedAt), emit: false });
    if (p.matchedLeadId && p.matchedLeadId !== cp.leadId) await this.enrollments.stopForLead(tx, p.matchedLeadId, "baja");
  }

  /**
   * `notificaciones.whatsapp.recibido` (F5.5): `last_inbound_at` on the number's contact point; active enrolments of
   * the lead (the matched lead or the contact point's) enrolled before the message → `detenida respondio`.
   */
  async onWhatsappInbound(tx: MerTx, p: PayloadOf<typeof WhatsappRecibido>, _meta: EventMeta): Promise<void> {
    const address = waAddress(p.from);
    const at = new Date(p.receivedAt);
    const cp = address ? await this.cps.byAddress(tx, "whatsapp", address) : undefined;
    if (cp) {
      await tx.update(schema.contactPoints).set({ lastInboundAt: at, updatedAt: new Date() }).where(eq(schema.contactPoints.id, cp.id));
    }
    const leads = new Set<string>();
    if (p.matchedLeadId) leads.add(p.matchedLeadId);
    if (cp?.leadId) leads.add(cp.leadId);
    for (const leadId of leads) await this.enrollments.stopForLead(tx, leadId, "respondio", { enrolledUpTo: at });
  }

  /** Dev fixture (portal e2e): a contact point without a lead → `{ id, token }`. */
  async fixture(channel: "whatsapp" | "email", address: string) {
    const norm = channel === "email" ? emailAddress(address) : waAddress(address);
    if (!norm) throw fail.badRequest("direccion_invalida");
    const cp = await this.cps.upsert(this.db, { channel, address: norm, name: "TEST Contacto" });
    // A fixture always starts without a decision (e2e reruns reuse the address); dev only, no event.
    if (cp.status !== "sin_respuesta") {
      await this.db.update(schema.contactPoints).set({ status: "sin_respuesta", statusChangedAt: null, updatedAt: new Date() }).where(eq(schema.contactPoints.id, cp.id));
    }
    return { id: cp.id, token: cp.publicToken };
  }
}
