import { Inject, Injectable, type OnApplicationBootstrap, type OnModuleDestroy } from "@nestjs/common";
import { DB, ENV, LOGGER, type Logger } from "@vijor/service-kit";
import { and, asc, eq, lte } from "drizzle-orm";

import { eligibility, personKey } from "../domain/eligibility.js";
import { firstName, renderMessage } from "../domain/render.js";
import { exitReason, nextStepAt, pickChannel, stepContent } from "../domain/sequence.js";
import { inWindow, nextSendAt } from "../domain/window.js";
import * as schema from "../infrastructure/db/index.js";

import { CampaignsService, unsubscribeUrl } from "./campaigns.service.js";
import { ContactPointsService } from "./contact-points.service.js";
import { type EnrollmentVars, stepsOf } from "./enrollments.service.js";
import { SendsService } from "./sends.service.js";
import { SettingsService } from "./settings.service.js";
import { type MerDb, type MerEnv, errorText } from "./support.js";

export interface RunResult {
  at: string;
  enrollments: { due: number; sent: number; stopped: Record<string, number>; skipped: Record<string, number> };
  campaigns: { id: string; code: string; sent: number; excluded: number }[];
}

/** At most this many due enrolments per pass (§11). */
export const MAX_ENROLLMENTS_PER_TICK = 100;

type Outcome = { kind: "stopped"; reason: string } | { kind: "sent" } | { kind: "skipped"; reason: string } | { kind: "postponed" } | { kind: "none" };

const bump = (m: Record<string, number>, k: string) => {
  m[k] = (m[k] ?? 0) + 1;
};

/**
 * The marketing sweep (CONTRACT §11, F5, F6): every `MARKETING_SWEEP_MS` (not with ENV_NAME=test) and on
 * `POST /dev/marketing/run {at}`, one pass as of `now`: due enrolments (claimed one at a time `FOR UPDATE SKIP
 * LOCKED`, so two concurrent passes never send twice; sends are also unique by dedupe key), then the campaigns;
 * at most `MARKETING_RATE_PER_TICK` messages asked for per pass across both.
 */
@Injectable()
export class SweepService implements OnApplicationBootstrap, OnModuleDestroy {
  private timer: NodeJS.Timeout | undefined;
  private ticking = false;

  constructor(
    @Inject(DB) private readonly db: MerDb,
    @Inject(ENV) private readonly env: MerEnv,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(ContactPointsService) private readonly cps: ContactPointsService,
    @Inject(SendsService) private readonly sends: SendsService,
    @Inject(CampaignsService) private readonly campaigns: CampaignsService,
    @Inject(SettingsService) private readonly settings: SettingsService,
  ) {}

  onApplicationBootstrap(): void {
    if (this.env.ENV_NAME === "test") return;
    this.timer = setInterval(() => void this.tick(), this.env.MARKETING_SWEEP_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(now = new Date()): Promise<RunResult | null> {
    if (this.ticking) return null;
    this.ticking = true;
    try {
      const res = await this.run(now);
      await this.settings.recordSweep(new Date()).catch(() => undefined);
      return res;
    } catch (err) {
      this.log.error({ err }, "marketing sweep failed");
      return null;
    } finally {
      this.ticking = false;
    }
  }

  /** One pass as of `now` (also `POST /dev/marketing/run {at}`). Optionally restricted to some leads (tests). */
  async run(now: Date, opts: { leadIds?: readonly string[] | undefined } = {}): Promise<RunResult> {
    const out: RunResult = { at: now.toISOString(), enrollments: { due: 0, sent: 0, stopped: {}, skipped: {} }, campaigns: [] };
    const rate = this.env.MARKETING_RATE_PER_TICK;
    const e = schema.enrollments;
    const due = await this.db
      .select({ id: e.id, leadId: e.leadId })
      .from(e)
      .where(and(eq(e.tenantId, this.env.TENANT_ID), eq(e.status, "activa"), lte(e.nextAt, now)))
      .orderBy(asc(e.nextAt))
      .limit(MAX_ENROLLMENTS_PER_TICK);
    const scoped = opts.leadIds ? due.filter((d) => opts.leadIds?.includes(d.leadId)) : due;
    out.enrollments.due = scoped.length;
    for (const d of scoped) {
      if (out.enrollments.sent >= rate) break;
      let o: Outcome;
      try {
        o = await this.processEnrollment(d.id, now);
      } catch (err) {
        this.log.error({ err: errorText(err), enrollmentId: d.id }, "enrolment step failed");
        continue;
      }
      if (o.kind === "sent") out.enrollments.sent += 1;
      else if (o.kind === "stopped") bump(out.enrollments.stopped, o.reason);
      else if (o.kind === "skipped") bump(out.enrollments.skipped, o.reason);
    }
    const budget = Math.max(0, rate - out.enrollments.sent);
    out.campaigns = (await this.campaigns.tick(now, budget)).results;
    return out;
  }

  /** One due enrolment: exit check, send window, channel, eligibility, render, send, advance (F5.3). */
  private async processEnrollment(id: string, now: Date): Promise<Outcome> {
    return this.db.transaction(async (tx): Promise<Outcome> => {
      const e = schema.enrollments;
      const [row] = await tx
        .select()
        .from(e)
        .where(and(eq(e.id, id), eq(e.status, "activa"), lte(e.nextAt, now)))
        .for("update", { skipLocked: true });
      if (!row) return { kind: "none" };
      const [seq] = await tx.select().from(schema.sequences).where(eq(schema.sequences.id, row.sequenceId));
      const [lead] = await tx.select().from(schema.leadRm).where(eq(schema.leadRm.leadId, row.leadId));
      if (!seq) return { kind: "none" };
      const cps = await this.cps.ofLeads(tx, [row.leadId]);
      const wa = cps.find((c) => c.channel === "whatsapp" && c.status !== "baja");
      const em = cps.find((c) => c.channel === "email" && c.status !== "baja");
      const vars = (row.variables ?? {}) as EnrollmentVars;
      const stop = exitReason({
        trigger: seq.trigger,
        stage: lead?.stage ?? "nuevo",
        visitRequested: !!lead?.visitRequestedAt,
        quoteAccepted: vars.quoteAccepted === true,
        replied: cps.some((c) => c.channel === "whatsapp" && !!c.lastInboundAt && c.lastInboundAt.getTime() >= row.enrolledAt.getTime()),
        optedOut: cps.length > 0 && cps.every((c) => c.status === "baja"),
        sequenceActive: seq.active,
        now,
        endsAt: row.endsAt,
        hasAddress: !!(wa ?? em),
      });
      if (stop) {
        await tx.update(e).set({ status: "detenida", stopReason: stop, nextAt: null, updatedAt: new Date() }).where(eq(e.id, row.id));
        return { kind: "stopped", reason: stop };
      }
      if (!inWindow(now)) {
        await tx.update(e).set({ nextAt: nextSendAt(now), updatedAt: new Date() }).where(eq(e.id, row.id));
        return { kind: "postponed" };
      }
      const steps = stepsOf(seq);
      const step = steps[row.currentStep];
      if (!step) {
        await tx.update(e).set({ status: "completada", nextAt: null, updatedAt: new Date() }).where(eq(e.id, row.id));
        return { kind: "none" };
      }

      const pick = pickChannel(step, { phone: wa?.address, email: em?.address }, { templatesRequired: this.env.MARKETING_WA_TEMPLATES_REQUIRED });
      const cp = "channel" in pick ? (pick.channel === "whatsapp" ? wa : em) : (wa ?? em ?? cps[0]);
      let outcome: Outcome = { kind: "none" };
      if (cp) {
        const key = personKey({ channel: cp.channel, address: cp.address, leadId: cp.leadId, accountId: cp.accountId }, () => undefined);
        const base = {
          dedupeKey: `secuencia:${row.id}:${step.ordinal}`,
          kind: "secuencia" as const,
          purpose: "seguimiento" as const,
          enrollmentId: row.id,
          stepOrdinal: step.ordinal,
          contactPointId: cp.id,
          channel: cp.channel,
          personKey: key,
          to: cp.address,
          logicalAt: now,
        };
        let skip: string | undefined = "channel" in pick ? undefined : pick.skip;
        let message: Parameters<SendsService["request"]>[1]["message"];
        if (!skip) {
          const history = await this.sends.history(tx, [key], now);
          const el = eligibility({
            purpose: "seguimiento",
            status: cp.status,
            address: cp.address,
            initiatedByContact: lead?.initiatedByContact === true,
            enabled: this.env.MARKETING_ENABLED,
            history: history.get(key) ?? [],
            now,
            caps: { promo7d: this.env.MARKETING_PROMO_CAP_7D, promo30d: this.env.MARKETING_PROMO_CAP_30D },
          });
          if (!el.ok) skip = el.reason;
        }
        if (!skip) {
          try {
            const content = stepContent(step, cp.channel);
            const unsub = cp.channel === "email" ? unsubscribeUrl(this.env.PORTAL_URL, cp.publicToken) : undefined;
            const r = renderMessage({
              channel: cp.channel,
              purpose: "seguimiento",
              subject: content.subject,
              body: content.body,
              vars: { nombre: firstName(lead?.contactName), empresa: lead?.company ?? undefined, cotizacion: vars.cotizacion, enlace: vars.enlace, vence: vars.vence },
              unsubscribeUrl: unsub,
              siteHosts: this.env.MARKETING_SITE_HOSTS,
            });
            message = {
              ...(r.subject !== undefined ? { subject: r.subject } : {}),
              body: r.body,
              waTemplate: cp.channel === "whatsapp" && step.waTemplateName ? { name: step.waTemplateName, language: step.waTemplateLanguage ?? "es", params: r.params } : undefined,
              unsubscribeUrl: unsub,
              sequenceCode: seq.code,
              leadId: row.leadId,
              accountId: lead?.accountId ?? undefined,
            };
          } catch (err) {
            skip = "error_texto";
            this.log.warn({ enrollmentId: row.id, err: errorText(err) }, "sequence step not rendered");
          }
        }
        const send = await this.sends.request(tx, { ...base, skip, message });
        outcome = send?.status === "solicitado" ? { kind: "sent" } : { kind: "skipped", reason: send?.skipReason ?? skip ?? "duplicado" };
      }

      // Advance (a skipped step advances too, F5.3); the last step completes the enrolment.
      const next = steps[row.currentStep + 1];
      if (next) {
        await tx
          .update(e)
          .set({ currentStep: row.currentStep + 1, nextAt: nextStepAt(row.enrolledAt, steps, next.ordinal), updatedAt: new Date() })
          .where(eq(e.id, row.id));
      } else {
        await tx.update(e).set({ currentStep: row.currentStep + 1, status: "completada", nextAt: null, updatedAt: new Date() }).where(eq(e.id, row.id));
      }
      return outcome;
    });
  }
}
