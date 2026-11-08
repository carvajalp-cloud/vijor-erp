import { Inject, Injectable } from "@nestjs/common";
import { type MensajeEnviado, type MensajeFallido, MensajeSolicitado, type PayloadOf } from "@vijor/events";
import { ENV, OutboxWriter } from "@vijor/service-kit";
import { and, eq, gt, inArray, ne } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import type { MarketingPurpose } from "../domain/eligibility.js";
import * as schema from "../infrastructure/db/index.js";

import { DAY, type EventMeta, type MerDb, type MerEnv, type MerTx } from "./support.js";

export type SendRow = typeof schema.sends.$inferSelect;

export interface SendRequest {
  dedupeKey: string;
  kind: "campana" | "secuencia";
  purpose: MarketingPurpose;
  campaignId?: string | undefined;
  enrollmentId?: string | undefined;
  stepOrdinal?: number | undefined;
  contactPointId: string;
  channel: "whatsapp" | "email";
  personKey: string;
  to: string;
  /** the sweep's "now" */
  logicalAt: Date;
  /** omitted send (nothing leaves): the reason */
  skip?: string | undefined;
  message?:
    | {
        subject?: string | undefined;
        body: string;
        waTemplate?: { name: string; language: string; params: string[] } | undefined;
        unsubscribeUrl?: string | undefined;
        sequenceCode?: string | undefined;
        leadId?: string | undefined;
        accountId?: string | undefined;
      }
    | undefined;
}

/**
 * Sends (CONTRACT §7.2, F5, F6): one row per message mercadeo asked notificaciones to send (or decided not to send,
 * `omitido`), unique by dedupe key; `solicitado` rows emit `mercadeo.mensaje.solicitado` in the same transaction.
 * Outcomes arrive as `mensaje.enviado|fallido` with `correlation.sendId`; a failure is recorded and never retried.
 */
@Injectable()
export class SendsService {
  constructor(
    @Inject(ENV) private readonly env: MerEnv,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
  ) {}

  /** Inserts the send (no-op when the dedupe key exists) and, unless omitted, the outbox event. Returns the row or null. */
  async request(tx: MerTx, r: SendRequest): Promise<SendRow | null> {
    const id = uuidv7();
    const status = r.skip !== undefined || !r.message ? "omitido" : "solicitado";
    const [row] = await tx
      .insert(schema.sends)
      .values({
        id,
        tenantId: this.env.TENANT_ID,
        dedupeKey: r.dedupeKey,
        kind: r.kind,
        purpose: r.purpose,
        campaignId: r.campaignId ?? null,
        enrollmentId: r.enrollmentId ?? null,
        stepOrdinal: r.stepOrdinal ?? null,
        contactPointId: r.contactPointId,
        channel: r.channel,
        personKey: r.personKey,
        toAddr: r.to,
        status,
        skipReason: status === "omitido" ? (r.skip ?? "sin_mensaje") : null,
        logicalAt: r.logicalAt,
      })
      .onConflictDoNothing()
      .returning();
    if (!row) return null;
    if (status === "solicitado" && r.message) {
      const m = r.message;
      await this.outbox.enqueue(tx, MensajeSolicitado, {
        sendId: id,
        purpose: r.purpose,
        channel: r.channel,
        to: r.to,
        ...(m.subject !== undefined && r.channel === "email" ? { subject: m.subject } : {}),
        body: m.body,
        ...(m.waTemplate && r.channel === "whatsapp" ? { waTemplate: m.waTemplate } : {}),
        ...(m.unsubscribeUrl && r.channel === "email" ? { unsubscribeUrl: m.unsubscribeUrl } : {}),
        ...(r.campaignId ? { campaignId: r.campaignId } : {}),
        ...(m.sequenceCode ? { sequenceCode: m.sequenceCode } : {}),
        correlation: { ...(m.leadId ? { leadId: m.leadId } : {}), ...(m.accountId ? { accountId: m.accountId } : {}) },
      });
    }
    return row;
  }

  /**
   * Per-person history for the caps (§8.2.5): `logical_at` and purpose of the person's sends that were asked for
   * (not `omitido`) in the last 30 days around `now` (the domain ignores entries after `now`).
   */
  async history(tx: MerTx | MerDb, personKeys: readonly string[], now: Date): Promise<Map<string, { at: Date; purpose: MarketingPurpose }[]>> {
    const out = new Map<string, { at: Date; purpose: MarketingPurpose }[]>();
    if (personKeys.length === 0) return out;
    const s = schema.sends;
    const rows = await tx
      .select({ personKey: s.personKey, at: s.logicalAt, purpose: s.purpose })
      .from(s)
      .where(and(eq(s.tenantId, this.env.TENANT_ID), inArray(s.personKey, [...new Set(personKeys)]), ne(s.status, "omitido"), gt(s.logicalAt, new Date(now.getTime() - 31 * DAY))));
    for (const r of rows) out.set(r.personKey, [...(out.get(r.personKey) ?? []), { at: r.at, purpose: r.purpose }]);
    return out;
  }

  async onSent(tx: MerTx, p: PayloadOf<typeof MensajeEnviado>, meta: EventMeta): Promise<void> {
    const sendId = p.correlation.sendId;
    if (!sendId) return;
    await tx
      .update(schema.sends)
      .set({ status: "enviado", sentAt: new Date(meta.occurredAt), updatedAt: new Date() })
      .where(and(eq(schema.sends.id, sendId), eq(schema.sends.status, "solicitado")));
  }

  /** D19 (M3): recorded on the send, never retried; the enrolment is not moved back. */
  async onFailed(tx: MerTx, p: PayloadOf<typeof MensajeFallido>, _meta: EventMeta): Promise<void> {
    const sendId = p.correlation.sendId;
    if (!sendId) return;
    await tx
      .update(schema.sends)
      .set({ status: "fallido", error: p.error.slice(0, 300), updatedAt: new Date() })
      .where(and(eq(schema.sends.id, sendId), inArray(schema.sends.status, ["solicitado", "enviado"])));
  }
}
