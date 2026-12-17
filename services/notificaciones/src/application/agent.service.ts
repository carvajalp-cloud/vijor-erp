import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { WhatsappRecibido } from "@vijor/events";
import { OutboxWriter, DB, type Database, ENV, LOGGER, type Logger } from "@vijor/service-kit";
import { and, asc, count, desc, eq, gte, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { AGENT_LIMITS, type AgentContext, type AgentAction, FIXED, SYSTEM_PROMPT, blockedTerms, contextLine, costMicros, diagnosticLink, safeReply, turnGate } from "../domain/agent.js";
import type { NotificacionesEnv } from "../infrastructure/adapters.js";
import { AgentModel } from "../infrastructure/agent-model.js";
import * as schema from "../infrastructure/db/index.js";

type Job = typeof schema.agentJobs.$inferSelect;

/**
 * Phase O3.5: the WhatsApp AI agent. Inbound texts are queued (`enqueue`, inside the webhook transaction) and answered
 * here one by one, outside any transaction: Pablo's limits, the monthly cap, the topic and the output filter decide;
 * replies go out through the normal message queue (inside the 24-hour window, so the first-contact rule lets them go).
 */
@Injectable()
export class AgentService implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(
    @Inject(DB) private readonly db: Database<typeof schema>,
    @Inject(ENV) private readonly env: NotificacionesEnv,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(AgentModel) private readonly model: AgentModel,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
  ) {}

  onModuleInit() {
    if (this.env.ENV_NAME === "test") return;
    this.timer = setInterval(() => void this.tick(), 2000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  get enabled(): boolean {
    return this.env.AGENT_MODE === "on" && this.model.configured;
  }

  /** One pass over pending jobs, oldest first. Public for tests. */
  async tick(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let done = 0;
    try {
      const jobs = await this.db.select().from(schema.agentJobs).where(eq(schema.agentJobs.status, "pending")).orderBy(asc(schema.agentJobs.createdAt)).limit(10);
      for (const job of jobs) {
        try {
          const outcome = await this.handle(job);
          await this.db.update(schema.agentJobs).set({ status: outcome === "apagado" ? "skipped" : "done", outcome, attempts: job.attempts + 1 }).where(eq(schema.agentJobs.id, job.id));
          done++;
        } catch (err) {
          const attempts = job.attempts + 1;
          this.log.warn({ id: job.id, attempts, err: err instanceof Error ? err.message : String(err) }, "agent turn failed");
          if (attempts >= 2) {
            await this.handoff(job, "error_ia", FIXED.persona);
            await this.db.update(schema.agentJobs).set({ status: "failed", outcome: "error_ia", attempts }).where(eq(schema.agentJobs.id, job.id));
          } else {
            await this.db.update(schema.agentJobs).set({ attempts }).where(eq(schema.agentJobs.id, job.id));
          }
        }
      }
    } finally {
      this.running = false;
    }
    return done;
  }

  private async handle(job: Job): Promise<string> {
    if (!this.enabled) return "apagado";
    const now = new Date();
    const gate = turnGate({
      handedOffUntil: await this.handedOffUntil(job.waId),
      turnsDay: await this.turnsSince(job.waId, new Date(now.getTime() - 86_400_000)),
      turns10m: await this.turnsSince(job.waId, new Date(now.getTime() - 600_000)),
      monthCostUsd: await this.monthCostUsd(now),
      capUsd: this.env.AGENT_MONTHLY_CAP_USD,
      now,
    });
    if (gate === "humano") return "humano";
    if (gate === "tope") {
      await this.handoff(job, "tope_mensual", FIXED.persona);
      return "tope";
    }
    if (gate === "limite") {
      await this.handoff(job, "limite_por_numero", FIXED.limite);
      return "limite";
    }
    if (!job.text?.trim()) {
      await this.reply(job, FIXED.soloTexto);
      await this.record(job, "solo_texto", { input_tokens: 0, output_tokens: 0 });
      return "solo_texto";
    }

    const conv = await this.db.query.conversations.findFirst({ where: eq(schema.conversations.id, job.conversationId) });
    const ctx = await this.context(conv);
    const history = await this.history(job.conversationId, job.messageId);
    const out = await this.model.turn({
      system: SYSTEM_PROMPT,
      messages: [...history, { role: "user", content: `[${contextLine(ctx)}]\n\n${job.text}` }],
    });
    await this.record(job, out.accion, out.usage);
    return this.act(job, out.accion, out.texto, conv?.leadId ?? undefined);
  }

  private async act(job: Job, action: AgentAction, texto: string, leadId: string | undefined): Promise<string> {
    if (action === "fuera_de_tema") {
      await this.reply(job, FIXED.fueraDeTema);
      return action;
    }
    const safe = safeReply(texto, blockedTerms(this.env.AGENT_BLOCKED_TERMS));
    if (!safe.ok) {
      this.log.info({ id: job.id, reason: safe.reason }, "agent reply refused by the filter");
      await this.handoff(job, `filtro_${safe.reason}`, FIXED.persona);
      return "filtro";
    }
    if (action === "pasar_a_persona") {
      await this.handoff(job, "pedido_por_ia", safe.text);
      return action;
    }
    const link = action === "enlace_autodiagnostico" ? `\n\n${diagnosticLink(this.env.DIAGNOSTIC_URL, this.env.DIAG_LINK_SECRET, leadId, Math.floor(Date.now() / 1000))}` : "";
    await this.reply(job, `${safe.text}${link}`);
    return action;
  }

  /** Who writes: customer (account_rm), prospect (lead_rm) or unknown. Only what the agent may say. */
  private async context(conv: typeof schema.conversations.$inferSelect | undefined): Promise<AgentContext> {
    if (conv?.accountId) {
      const [a] = await this.db.select().from(schema.accountRm).where(eq(schema.accountRm.accountId, conv.accountId));
      if (a) return { kind: "cliente", company: a.company, detail: a.status === "activo" ? undefined : `cuenta ${a.status}` };
    }
    if (conv?.leadId) {
      const [l] = await this.db.select().from(schema.leadRm).where(eq(schema.leadRm.leadId, conv.leadId));
      if (l) return { kind: "prospecto", name: l.name, company: l.company ?? undefined, detail: l.stage };
    }
    return { kind: "desconocido", name: conv?.profileName ?? undefined };
  }

  /** The last messages of the conversation before this one, oldest first, as alternating turns. */
  private async history(conversationId: string, currentMessageId: string): Promise<{ role: "user" | "assistant"; content: string }[]> {
    const rows = await this.db
      .select({ direction: schema.messages.direction, body: schema.messages.body, providerId: schema.messages.providerId, status: schema.messages.status })
      .from(schema.messages)
      .where(eq(schema.messages.conversationId, conversationId))
      .orderBy(desc(schema.messages.at))
      .limit(AGENT_LIMITS.historyMessages + 1);
    const turns: { role: "user" | "assistant"; content: string }[] = [];
    for (const r of rows.reverse()) {
      if (r.direction === "in" && r.providerId === currentMessageId) continue;
      if (r.direction === "out" && (r.status === "held" || r.status === "failed")) continue;
      const role = r.direction === "in" ? "user" : "assistant";
      const last = turns[turns.length - 1];
      if (last && last.role === role) last.content += `\n${r.body}`;
      else turns.push({ role, content: r.body.slice(0, 1500) });
    }
    while (turns[0]?.role === "assistant") turns.shift();
    while (turns[turns.length - 1]?.role === "user") turns.pop();
    return turns;
  }

  private async reply(job: Job, body: string): Promise<void> {
    await this.db.insert(schema.messages).values({ id: uuidv7(), direction: "out", channel: "whatsapp", toAddr: job.waId, conversationId: job.conversationId, body, status: "queued", correlation: {} });
  }

  /** Tell the customer (once), stay quiet for a day, and leave the conversation to the team (ERP → Mensajes). */
  private async handoff(job: Job, reason: string, text: string): Promise<void> {
    const until = new Date(Date.now() + AGENT_LIMITS.handoffHours * 3_600_000);
    await this.db.insert(schema.agentHandoffs).values({ waId: job.waId, until, reason }).onConflictDoUpdate({ target: schema.agentHandoffs.waId, set: { until, reason, at: new Date() } });
    await this.reply(job, text);
    await this.ticketForCustomer(job);
    this.log.info({ waId: job.waId, reason }, "agent handed the conversation to a person");
  }

  /** Plan C: an authorized customer's message skipped mesa; handing it to a person opens the ticket as usual. */
  private async ticketForCustomer(job: Job): Promise<void> {
    const conv = await this.db.query.conversations.findFirst({ where: eq(schema.conversations.id, job.conversationId) });
    if (!conv?.accountId) return;
    const accountId = conv.accountId;
    await this.db.transaction(async (tx) => {
      await this.outbox.enqueue(tx, WhatsappRecibido, {
        messageId: job.messageId,
        conversationId: job.conversationId,
        from: job.waId,
        ...(conv.profileName ? { profileName: conv.profileName } : {}),
        ...(job.text ? { text: job.text } : {}),
        receivedAt: new Date().toISOString(),
        matchedAccountId: accountId,
      });
    });
  }

  private async record(job: Job, action: string, usage: Parameters<typeof costMicros>[0]): Promise<void> {
    await this.db.insert(schema.agentTurns).values({ id: uuidv7(), waId: job.waId, messageId: job.messageId, action, inputTokens: usage.input_tokens, outputTokens: usage.output_tokens, costMicros: costMicros(usage) });
  }

  private async handedOffUntil(waId: string): Promise<Date | undefined> {
    const [h] = await this.db.select({ until: schema.agentHandoffs.until }).from(schema.agentHandoffs).where(eq(schema.agentHandoffs.waId, waId));
    return h?.until;
  }

  private async turnsSince(waId: string, since: Date): Promise<number> {
    const [r] = await this.db.select({ n: count() }).from(schema.agentTurns).where(and(eq(schema.agentTurns.waId, waId), gte(schema.agentTurns.at, since)));
    return r?.n ?? 0;
  }

  private async monthCostUsd(now: Date): Promise<number> {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const [r] = await this.db.select({ micros: sql<string>`coalesce(sum(${schema.agentTurns.costMicros}), 0)` }).from(schema.agentTurns).where(gte(schema.agentTurns.at, start));
    return Number(r?.micros ?? 0) / 1_000_000;
  }

  /** For the ERP: mode and this month's spend. */
  async summary(now = new Date()) {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const [r] = await this.db.select({ turns: count(), micros: sql<string>`coalesce(sum(${schema.agentTurns.costMicros}), 0)` }).from(schema.agentTurns).where(gte(schema.agentTurns.at, start));
    return { mode: this.enabled ? "on" : "off", capUsd: this.env.AGENT_MONTHLY_CAP_USD, monthTurns: r?.turns ?? 0, monthCostUsd: Number(r?.micros ?? 0) / 1_000_000 };
  }
}
