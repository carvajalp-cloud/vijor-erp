import { Inject, Injectable } from "@nestjs/common";
import { type AuthUser, DB, ENV, LOGGER, type Logger } from "@vijor/service-kit";
import { and, asc, desc, eq, ilike, inArray, isNull, lte, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { type ExclusionReason, type MessageChannel, chooseCampaignChannel, eligibility, personKey } from "../domain/eligibility.js";
import { CAMPAIGN_PLACEHOLDERS, TooLongError, UnknownPlaceholderError, assertPlaceholders, firstName, renderMessage } from "../domain/render.js";
import { type LeadSegmentFacts, type SegmentDef, matchesAccount, matchesLead } from "../domain/segment.js";
import { promiseWordWarnings } from "../domain/texts.js";
import { utmFor } from "../domain/utm.js";
import { inWindow } from "../domain/window.js";
import * as schema from "../infrastructure/db/index.js";

import { type ContactPointRow, ContactPointsService } from "./contact-points.service.js";
import { SendsService } from "./sends.service.js";
import { type MerDb, type MerEnv, type MerTx, NOT_FOUND, errorText, fail, isUniqueViolation } from "./support.js";

export type CampaignRow = typeof schema.campaigns.$inferSelect;
type MessageRow = typeof schema.campaignMessages.$inferSelect;

export const EXCLUSION_KEYS: readonly ExclusionReason[] = ["sin_consentimiento", "baja", "sin_direccion", "limite_frecuencia", "otro_canal", "duplicado"];

/** One contact point of a campaign's audience (preview or snapshot). */
export interface Recipient {
  cp: ContactPointRow;
  channel: MessageChannel;
  personKey: string;
  eligible: boolean;
  exclusion: ExclusionReason | null;
}

const escapeLike = (s: string) => s.replace(/[%_\\]/g, (c) => `\\${c}`);

/** The preferences page of a contact point (D25). */
export function unsubscribeUrl(portalUrl: string, token: string): string {
  return `${portalUrl.replace(/\/+$/, "")}/preferencias/${token}`;
}

/** Every staff text of a campaign checked for promise words (§14), without repeats. */
export function warningsOf(messages: readonly Pick<MessageRow, "subject" | "body">[]): string[] {
  const out = new Set<string>();
  for (const m of messages) for (const w of promiseWordWarnings(`${m.subject ?? ""}\n${m.body}`)) out.add(w);
  return [...out];
}

/**
 * Campaigns (CONTRACT D21, D23, D26, F6): `borrador` → `aprobada` (admin) → `programada` → `enviando` (audience
 * snapshot at the first tick ≥ scheduledAt) → `terminada`; `cancelada` before `terminada`. Promotional: opt-in
 * required, caps per person, one channel per person (`otro_canal`), UTM on own-site links, footer by the domain.
 */
@Injectable()
export class CampaignsService {
  constructor(
    @Inject(DB) private readonly db: MerDb,
    @Inject(ENV) private readonly env: MerEnv,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(ContactPointsService) private readonly cps: ContactPointsService,
    @Inject(SendsService) private readonly sends: SendsService,
  ) {}

  // ── CRUD ────────────────────────────────────────────────────────────────────

  private async load(tx: MerTx | MerDb, id: string, lock = false): Promise<CampaignRow> {
    const q = tx
      .select()
      .from(schema.campaigns)
      .where(and(eq(schema.campaigns.id, id), eq(schema.campaigns.tenantId, this.env.TENANT_ID)));
    const [row] = lock ? await q.for("update") : await q;
    if (!row) throw fail.notFound(NOT_FOUND.campaign);
    return row;
  }

  private async messages(tx: MerTx | MerDb, campaignId: string): Promise<MessageRow[]> {
    return tx.select().from(schema.campaignMessages).where(eq(schema.campaignMessages.campaignId, campaignId)).orderBy(asc(schema.campaignMessages.channel));
  }

  async list() {
    const rows = await this.db.select().from(schema.campaigns).where(eq(schema.campaigns.tenantId, this.env.TENANT_ID)).orderBy(desc(schema.campaigns.createdAt)).limit(200);
    return rows.map((r) => this.view(r));
  }

  async create(x: { code: string; name: string; channels: MessageChannel[]; segment: SegmentDef }, actor: AuthUser | undefined) {
    try {
      const [row] = await this.db
        .insert(schema.campaigns)
        .values({
          id: uuidv7(),
          tenantId: this.env.TENANT_ID,
          code: x.code.toLowerCase(),
          name: x.name,
          status: "borrador",
          channels: [...new Set(x.channels)],
          segment: x.segment,
          createdBy: actor?.sub ?? null,
          updatedBy: actor?.sub ?? null,
        })
        .returning();
      return this.detail((row as CampaignRow).id);
    } catch (err) {
      if (isUniqueViolation(err)) throw fail.conflict("codigo_existe");
      throw err;
    }
  }

  async patch(id: string, x: { name?: string | undefined; channels?: MessageChannel[] | undefined; segment?: SegmentDef | undefined }, actor: AuthUser | undefined) {
    await this.db.transaction(async (tx) => {
      const c = await this.load(tx, id, true);
      if (c.status !== "borrador") throw fail.conflict("campana_no_editable");
      await tx
        .update(schema.campaigns)
        .set({
          ...(x.name !== undefined ? { name: x.name } : {}),
          ...(x.channels !== undefined ? { channels: [...new Set(x.channels)] } : {}),
          ...(x.segment !== undefined ? { segment: x.segment } : {}),
          updatedAt: new Date(),
          updatedBy: actor?.sub ?? null,
        })
        .where(eq(schema.campaigns.id, id));
      if (x.channels !== undefined) {
        const keep = new Set(x.channels);
        const drop = (await this.messages(tx, id)).filter((m) => !keep.has(m.channel)).map((m) => m.id);
        if (drop.length > 0) await tx.delete(schema.campaignMessages).where(inArray(schema.campaignMessages.id, drop));
      }
    });
    return this.detail(id);
  }

  /** `PUT /campaigns/:id/messages/:channel` (§5.2): placeholders {{nombre}}/{{empresa}} only, e-mail needs a subject. */
  async putMessage(
    id: string,
    channel: MessageChannel,
    x: { subject?: string | undefined; body: string; waTemplateName?: string | undefined; waTemplateLanguage?: string | undefined },
    actor: AuthUser | undefined,
  ) {
    const body = x.body.trim();
    const subject = x.subject?.trim();
    if (body.length < 1 || body.length > (channel === "whatsapp" ? 1000 : 8000)) throw fail.badRequest("mensaje_largo");
    if (channel === "email" && !subject) throw fail.badRequest("asunto_requerido");
    try {
      assertPlaceholders(body, CAMPAIGN_PLACEHOLDERS);
      if (subject) assertPlaceholders(subject, CAMPAIGN_PLACEHOLDERS);
    } catch (err) {
      if (err instanceof UnknownPlaceholderError) throw fail.badRequest("marcador_desconocido");
      throw err;
    }
    await this.db.transaction(async (tx) => {
      const c = await this.load(tx, id, true);
      if (c.status !== "borrador") throw fail.conflict("campana_no_editable");
      if (!c.channels.includes(channel)) throw fail.badRequest("canal_no_incluido");
      const values = {
        subject: channel === "email" ? (subject ?? null) : null,
        body,
        waTemplateName: channel === "whatsapp" ? (x.waTemplateName ?? null) : null,
        waTemplateLanguage: channel === "whatsapp" && x.waTemplateName ? (x.waTemplateLanguage ?? "es") : null,
        updatedBy: actor?.sub ?? null,
      };
      await tx
        .insert(schema.campaignMessages)
        .values({ id: uuidv7(), tenantId: this.env.TENANT_ID, campaignId: id, channel, createdBy: actor?.sub ?? null, ...values })
        .onConflictDoUpdate({ target: [schema.campaignMessages.campaignId, schema.campaignMessages.channel], set: { ...values, updatedAt: new Date() } });
    });
    const detail = await this.detail(id);
    return { ...detail, warnings: warningsOf(await this.messages(this.db, id)) };
  }

  /** `POST /campaigns/:id/approve` (admin only, D23): freezes segment and texts; warnings shown again. */
  async approve(id: string, actor: AuthUser | undefined) {
    const warnings = await this.db.transaction(async (tx) => {
      const c = await this.load(tx, id, true);
      if (c.status !== "borrador") throw fail.conflict("campana_no_editable");
      const msgs = await this.messages(tx, id);
      for (const ch of c.channels) if (!msgs.some((m) => m.channel === ch)) throw fail.conflict("sin_mensaje");
      const wa = msgs.find((m) => m.channel === "whatsapp");
      if (this.env.MARKETING_WA_TEMPLATES_REQUIRED && c.channels.includes("whatsapp") && !wa?.waTemplateName) throw fail.conflict("plantilla_requerida");
      await tx
        .update(schema.campaigns)
        .set({ status: "aprobada", approvedBy: actor?.name ?? actor?.sub ?? null, approvedAt: new Date(), updatedAt: new Date(), updatedBy: actor?.sub ?? null })
        .where(eq(schema.campaigns.id, id));
      return warningsOf(msgs);
    });
    return { ...(await this.detail(id)), warnings };
  }

  async schedule(id: string, at: Date, actor: AuthUser | undefined) {
    if (!this.env.MARKETING_ENABLED) throw fail.conflict("mercadeo_desactivado");
    await this.db.transaction(async (tx) => {
      const c = await this.load(tx, id, true);
      if (c.status !== "aprobada" && c.status !== "programada") throw fail.conflict("no_aprobada");
      await tx
        .update(schema.campaigns)
        .set({ status: "programada", scheduledAt: at, updatedAt: new Date(), updatedBy: actor?.sub ?? null })
        .where(eq(schema.campaigns.id, id));
    });
    return this.detail(id);
  }

  /** `POST /campaigns/:id/cancel`: pending recipients get an `omitido campana_cancelada` send; 409 ya_terminada. */
  async cancel(id: string, actor: AuthUser | undefined, now = new Date()) {
    await this.db.transaction(async (tx) => {
      const c = await this.load(tx, id, true);
      if (c.status === "terminada") throw fail.conflict("ya_terminada");
      if (c.status === "cancelada") return;
      await tx
        .update(schema.campaigns)
        .set({ status: "cancelada", finishedAt: now, updatedAt: new Date(), updatedBy: actor?.sub ?? null })
        .where(eq(schema.campaigns.id, id));
      const pending = await tx
        .select({ r: schema.campaignRecipients, address: schema.contactPoints.address })
        .from(schema.campaignRecipients)
        .innerJoin(schema.contactPoints, eq(schema.contactPoints.id, schema.campaignRecipients.contactPointId))
        .where(and(eq(schema.campaignRecipients.campaignId, id), eq(schema.campaignRecipients.eligible, true), isNull(schema.campaignRecipients.sendId)));
      for (const p of pending) {
        const send = await this.sends.request(tx, {
          dedupeKey: `campana:${id}:${p.r.contactPointId}`,
          kind: "campana",
          purpose: "promocional",
          campaignId: id,
          contactPointId: p.r.contactPointId,
          channel: p.r.channel,
          personKey: p.r.personKey,
          to: p.address,
          logicalAt: now,
          skip: "campana_cancelada",
        });
        if (send) await tx.update(schema.campaignRecipients).set({ sendId: send.id, updatedAt: new Date() }).where(eq(schema.campaignRecipients.id, p.r.id));
      }
    });
    return this.detail(id);
  }

  // ── audience ───────────────────────────────────────────────────────────────

  /**
   * F6: the segment over the read models → contact points of the campaign's channels → `eligibility` (promotional,
   * per person) → `chooseCampaignChannel` (one channel per person). `withoutAddress` = matched leads/accounts with no
   * contact point in the campaign's channels (preview count only: they have no row to snapshot).
   */
  async audience(tx: MerTx | MerDb, c: Pick<CampaignRow, "segment" | "channels">, now: Date): Promise<{ rows: Recipient[]; withoutAddress: number }> {
    const segment = c.segment as SegmentDef;
    const channels = c.channels;
    let cps: ContactPointRow[];
    let owners: string[];
    if (segment.kind === "leads") {
      const l = schema.leadRm;
      const conds = [eq(l.tenantId, this.env.TENANT_ID)];
      if (segment.companyPrefix) conds.push(ilike(l.company, `${escapeLike(segment.companyPrefix)}%`));
      const leads = await tx.select().from(l).where(and(...conds));
      owners = leads
        .filter((x) =>
          matchesLead(segment, {
            stage: x.stage,
            need: x.need,
            source: x.source,
            company: x.company,
            createdAt: x.leadCreatedAt,
            firstChannel: x.firstChannel,
            firstCampaign: x.firstCampaign,
            lastCampaign: x.lastCampaign,
          } satisfies LeadSegmentFacts),
        )
        .map((x) => x.leadId);
      cps = await this.cps.ofLeads(tx, owners);
    } else {
      const a = schema.accountRm;
      const conds = [eq(a.tenantId, this.env.TENANT_ID)];
      if (segment.companyPrefix) conds.push(ilike(a.company, `${escapeLike(segment.companyPrefix)}%`));
      const accounts = await tx.select().from(a).where(and(...conds));
      owners = accounts
        .filter((x) => matchesAccount(segment, { status: x.status, company: x.company, contracts: Array.isArray(x.contracts) ? x.contracts : [] }))
        .map((x) => x.accountId);
      cps = await this.cps.ofAccounts(tx, owners);
    }
    cps = cps.filter((cp) => channels.includes(cp.channel));
    const covered = new Set(cps.map((cp) => (segment.kind === "leads" ? cp.leadId : cp.accountId)));
    const withoutAddress = owners.filter((o) => !covered.has(o)).length;

    const accountIds = [...new Set(cps.map((cp) => cp.accountId).filter((x): x is string => !!x))];
    const accLead = new Map<string, string>();
    if (accountIds.length > 0) {
      const accs = await tx.select({ id: schema.accountRm.accountId, leadId: schema.accountRm.leadId }).from(schema.accountRm).where(inArray(schema.accountRm.accountId, accountIds));
      for (const x of accs) if (x.leadId) accLead.set(x.id, x.leadId);
    }
    const keyed = cps.map((cp) => ({ cp, key: personKey({ channel: cp.channel, address: cp.address, leadId: cp.leadId, accountId: cp.accountId }, (id) => accLead.get(id)) }));
    const history = await this.sends.history(tx, keyed.map((k) => k.key), now);
    const evaluated = keyed.map(({ cp, key }) => ({
      cp,
      key,
      result: eligibility({
        purpose: "promocional",
        status: cp.status,
        address: cp.address,
        enabled: true,
        history: history.get(key) ?? [],
        now,
        caps: { promo7d: this.env.MARKETING_PROMO_CAP_7D, promo30d: this.env.MARKETING_PROMO_CAP_30D },
      }),
    }));
    const choice = chooseCampaignChannel(
      evaluated.map((e) => ({ contactPointId: e.cp.id, channel: e.cp.channel, eligible: e.result.ok, personKey: e.key })),
      channels,
    );
    const rows: Recipient[] = evaluated.map((e) => {
      if (!e.result.ok) return { cp: e.cp, channel: e.cp.channel, personKey: e.key, eligible: false, exclusion: e.result.reason === "mercadeo_desactivado" ? "sin_consentimiento" : e.result.reason };
      const pick = choice.get(e.cp.id);
      return pick === "elegido"
        ? { cp: e.cp, channel: e.cp.channel, personKey: e.key, eligible: true, exclusion: null }
        : { cp: e.cp, channel: e.cp.channel, personKey: e.key, eligible: false, exclusion: "otro_canal" };
    });
    return { rows, withoutAddress };
  }

  /** The rendered message of one recipient (footer, UTM, unsubscribe link). */
  render(c: Pick<CampaignRow, "code">, msg: MessageRow, cp: ContactPointRow) {
    const r = renderMessage({
      channel: msg.channel,
      purpose: "promocional",
      subject: msg.subject ?? undefined,
      body: msg.body,
      vars: { nombre: firstName(cp.name), empresa: cp.company ?? undefined },
      unsubscribeUrl: msg.channel === "email" ? unsubscribeUrl(this.env.PORTAL_URL, cp.publicToken) : undefined,
      utm: utmFor(msg.channel, c.code),
      siteHosts: this.env.MARKETING_SITE_HOSTS,
      placeholders: CAMPAIGN_PLACEHOLDERS,
    });
    return {
      ...r,
      unsubscribeUrl: msg.channel === "email" ? unsubscribeUrl(this.env.PORTAL_URL, cp.publicToken) : undefined,
      waTemplate: msg.channel === "whatsapp" && msg.waTemplateName ? { name: msg.waTemplateName, language: msg.waTemplateLanguage ?? "es", params: r.params } : undefined,
    };
  }

  /** `POST /campaigns/:id/preview {at?}` (§5.2). */
  async preview(id: string, now: Date) {
    const c = await this.load(this.db, id);
    const msgs = await this.messages(this.db, id);
    const { rows, withoutAddress } = await this.audience(this.db, c, now);
    const excluded = Object.fromEntries(EXCLUSION_KEYS.map((k) => [k, 0])) as Record<ExclusionReason, number>;
    for (const r of rows) if (r.exclusion) excluded[r.exclusion] += 1;
    excluded.sin_direccion += withoutAddress;
    const sample: { whatsapp?: { body: string }; email?: { subject?: string; body: string } } = {};
    for (const ch of ["whatsapp", "email"] as const) {
      const msg = msgs.find((m) => m.channel === ch);
      const first = rows.find((r) => r.eligible && r.channel === ch);
      if (!msg || !first) continue;
      try {
        const r = this.render(c, msg, first.cp);
        sample[ch] = ch === "email" ? { ...(r.subject !== undefined ? { subject: r.subject } : {}), body: r.body } : { body: r.body };
      } catch (err) {
        if (err instanceof TooLongError) throw fail.badRequest("mensaje_largo");
        throw err;
      }
    }
    return {
      at: now.toISOString(),
      audience: { whatsapp: rows.filter((r) => r.eligible && r.channel === "whatsapp").length, email: rows.filter((r) => r.eligible && r.channel === "email").length },
      excluded,
      sample,
      warnings: warningsOf(msgs),
    };
  }

  // ── sweep (§11, F6) ───────────────────────────────────────────────────────

  /**
   * One pass over the campaigns as of `now`: snapshot `programada` campaigns whose `scheduledAt ≤ now`, then send
   * up to `budget` messages (inside the send window), finishing campaigns with nothing left.
   */
  async tick(now: Date, budget: number): Promise<{ results: { id: string; code: string; sent: number; excluded: number }[]; used: number }> {
    const results: { id: string; code: string; sent: number; excluded: number }[] = [];
    let used = 0;
    const due = await this.db
      .select({ id: schema.campaigns.id })
      .from(schema.campaigns)
      .where(
        and(
          eq(schema.campaigns.tenantId, this.env.TENANT_ID),
          inArray(schema.campaigns.status, ["programada", "enviando"]),
          lte(schema.campaigns.scheduledAt, now),
        ),
      )
      .orderBy(asc(schema.campaigns.scheduledAt));
    for (const { id } of due) {
      try {
        const r = await this.db.transaction(async (tx) => {
          const [c] = await tx.select().from(schema.campaigns).where(eq(schema.campaigns.id, id)).for("update", { skipLocked: true });
          if (!c || (c.status !== "programada" && c.status !== "enviando")) return null;
          let excluded = 0;
          if (c.status === "programada") {
            const { rows } = await this.audience(tx, c, now);
            for (const row of rows) {
              await tx
                .insert(schema.campaignRecipients)
                .values({
                  id: uuidv7(),
                  tenantId: this.env.TENANT_ID,
                  campaignId: c.id,
                  contactPointId: row.cp.id,
                  channel: row.channel,
                  personKey: row.personKey,
                  eligible: row.eligible,
                  exclusion: row.exclusion,
                })
                .onConflictDoNothing();
              if (!row.eligible) excluded += 1;
            }
            await tx.update(schema.campaigns).set({ status: "enviando", startedAt: now, updatedAt: new Date() }).where(eq(schema.campaigns.id, c.id));
          }
          const sent = inWindow(now) ? await this.sendPending(tx, c, now, budget - used) : 0;
          const [left] = await tx
            .select({ n: sql<number>`count(*)::int` })
            .from(schema.campaignRecipients)
            .where(and(eq(schema.campaignRecipients.campaignId, c.id), eq(schema.campaignRecipients.eligible, true), isNull(schema.campaignRecipients.sendId)));
          if ((left?.n ?? 0) === 0) {
            await tx.update(schema.campaigns).set({ status: "terminada", finishedAt: now, updatedAt: new Date() }).where(eq(schema.campaigns.id, c.id));
          }
          return { id: c.id, code: c.code, sent, excluded };
        });
        if (r) {
          results.push(r);
          used += r.sent;
        }
      } catch (err) {
        this.log.error({ err, campaignId: id }, "campaign tick failed");
      }
      if (used >= budget) break;
    }
    return { results, used };
  }

  private async sendPending(tx: MerTx, c: CampaignRow, now: Date, budget: number): Promise<number> {
    if (budget <= 0) return 0;
    const msgs = await this.messages(tx, c.id);
    const pending = await tx
      .select({ r: schema.campaignRecipients, cp: schema.contactPoints })
      .from(schema.campaignRecipients)
      .innerJoin(schema.contactPoints, eq(schema.contactPoints.id, schema.campaignRecipients.contactPointId))
      .where(and(eq(schema.campaignRecipients.campaignId, c.id), eq(schema.campaignRecipients.eligible, true), isNull(schema.campaignRecipients.sendId)))
      .orderBy(asc(schema.campaignRecipients.createdAt))
      .limit(budget);
    let sent = 0;
    for (const { r, cp } of pending) {
      const msg = msgs.find((m) => m.channel === r.channel);
      let skip: string | undefined;
      let message: Parameters<SendsService["request"]>[1]["message"];
      if (!this.env.MARKETING_ENABLED) skip = "mercadeo_desactivado";
      else if (cp.status === "baja") skip = "baja";
      else if (!msg) skip = "sin_mensaje";
      else {
        try {
          const out = this.render(c, msg, cp);
          message = {
            ...(out.subject !== undefined ? { subject: out.subject } : {}),
            body: out.body,
            waTemplate: out.waTemplate,
            unsubscribeUrl: out.unsubscribeUrl,
            leadId: cp.leadId ?? undefined,
            accountId: cp.accountId ?? undefined,
          };
        } catch (err) {
          skip = "error_texto";
          this.log.warn({ campaignId: c.id, err: errorText(err) }, "campaign message not rendered");
        }
      }
      const send = await this.sends.request(tx, {
        dedupeKey: `campana:${c.id}:${cp.id}`,
        kind: "campana",
        purpose: "promocional",
        campaignId: c.id,
        contactPointId: cp.id,
        channel: r.channel,
        personKey: r.personKey,
        to: cp.address,
        logicalAt: now,
        skip,
        message,
      });
      if (send) {
        await tx.update(schema.campaignRecipients).set({ sendId: send.id, updatedAt: new Date() }).where(eq(schema.campaignRecipients.id, r.id));
        if (send.status === "solicitado") sent += 1;
      }
    }
    return sent;
  }

  // ── views ───────────────────────────────────────────────────────────────────

  view(r: CampaignRow) {
    return {
      id: r.id,
      code: r.code,
      name: r.name,
      status: r.status,
      channels: r.channels,
      segment: r.segment as SegmentDef,
      scheduledAt: r.scheduledAt?.toISOString() ?? null,
      approvedBy: r.approvedBy ?? null,
      approvedAt: r.approvedAt?.toISOString() ?? null,
      startedAt: r.startedAt?.toISOString() ?? null,
      finishedAt: r.finishedAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
    };
  }

  async detail(id: string) {
    const c = await this.load(this.db, id);
    const msgs = await this.messages(this.db, id);
    const rec = await this.db
      .select({ eligible: schema.campaignRecipients.eligible, exclusion: schema.campaignRecipients.exclusion, n: sql<number>`count(*)::int` })
      .from(schema.campaignRecipients)
      .where(eq(schema.campaignRecipients.campaignId, id))
      .groupBy(schema.campaignRecipients.eligible, schema.campaignRecipients.exclusion);
    const st = await this.db
      .select({ status: schema.sends.status, skipReason: schema.sends.skipReason, n: sql<number>`count(*)::int` })
      .from(schema.sends)
      .where(eq(schema.sends.campaignId, id))
      .groupBy(schema.sends.status, schema.sends.skipReason);
    const exclusions: Record<string, number> = {};
    let recipients = 0;
    for (const r of rec) {
      recipients += r.n;
      if (!r.eligible && r.exclusion) exclusions[r.exclusion] = (exclusions[r.exclusion] ?? 0) + r.n;
    }
    const sends: Record<string, number> = {};
    const skipped: Record<string, number> = {};
    for (const s of st) {
      sends[s.status] = (sends[s.status] ?? 0) + s.n;
      if (s.status === "omitido" && s.skipReason) skipped[s.skipReason] = (skipped[s.skipReason] ?? 0) + s.n;
    }
    return {
      ...this.view(c),
      messages: msgs.map((m) => ({
        channel: m.channel,
        subject: m.subject ?? undefined,
        body: m.body,
        waTemplateName: m.waTemplateName ?? undefined,
        waTemplateLanguage: m.waTemplateLanguage ?? undefined,
      })),
      counts: { recipients, sends, skipped, exclusions },
    };
  }

  /** `GET /campaigns/:id/sends`: recipients + send status, last 500. */
  async recipients(id: string) {
    await this.load(this.db, id);
    const rows = await this.db
      .select({ r: schema.campaignRecipients, cp: schema.contactPoints, s: schema.sends })
      .from(schema.campaignRecipients)
      .innerJoin(schema.contactPoints, eq(schema.contactPoints.id, schema.campaignRecipients.contactPointId))
      .leftJoin(schema.sends, eq(schema.sends.id, schema.campaignRecipients.sendId))
      .where(eq(schema.campaignRecipients.campaignId, id))
      .orderBy(desc(schema.campaignRecipients.createdAt))
      .limit(500);
    return rows.map(({ r, cp, s }) => ({
      contactPointId: cp.id,
      channel: r.channel,
      address: cp.address,
      name: cp.name ?? undefined,
      company: cp.company ?? undefined,
      eligible: r.eligible,
      exclusion: r.exclusion ?? undefined,
      sendId: r.sendId ?? undefined,
      status: s?.status ?? undefined,
      skipReason: s?.skipReason ?? undefined,
      error: s?.error ?? undefined,
      sentAt: s?.sentAt?.toISOString() ?? undefined,
    }));
  }
}
