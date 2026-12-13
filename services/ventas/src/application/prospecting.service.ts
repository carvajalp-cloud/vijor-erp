import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { LeadCreado } from "@vijor/events";
import { type AuthUser, DB, type Database, OutboxWriter } from "@vijor/service-kit";
import { and, asc, desc, eq, gte, ilike, inArray, isNotNull, isNull, lt, lte, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import {
  type ActivityKind,
  type ActivityOutcome,
  dedupeKeys,
  DEFAULT_WEEKLY_TARGETS,
  DAY_MS,
  dueInDays,
  FOLLOW_UP_WON_DAYS,
  funnelAfter,
  mapProspectRows,
  panamaDayStart,
  parseCsv,
  pendingBucket,
  progress,
  RETRY_LOST_DAYS,
  weekBounds,
  weeklyScores,
} from "../domain/prospecting.js";
import * as schema from "../infrastructure/db/index.js";

import type { VentasTx } from "./catalog-rm.service.js";
import type { ActivityBody, CompleteActivityBody, ImportLeadsBody, ListLeadsQuery, PendingQuery } from "./inputs.js";

type Db = Database<typeof schema>;
type LeadRow = typeof schema.leads.$inferSelect;
const OPEN_STAGES = ["nuevo", "visita", "cotizado", "contrato"] as const;
const UNASSIGNED = "sin_asignar";

const who = (actor: AuthUser | undefined) => ({ id: actor?.sub ?? "system", name: actor?.name ?? actor?.email ?? null });

/** Phase 8: outbound prospecting — CSV import, activities and next steps, pending lists, the weekly scorecard. */
@Injectable()
export class ProspectingService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
  ) {}

  // ── team ───────────────────────────────────────────────────────────────────

  /** Keeps the person's display name current; the scorecard profile is set by an admin. */
  async touchTeam(tx: VentasTx | Db, actor: AuthUser | undefined): Promise<void> {
    if (!actor?.sub) return;
    const name = actor.name ?? actor.email ?? actor.sub;
    await tx
      .insert(schema.salesTeam)
      .values({ ownerId: actor.sub, name, createdBy: actor.sub, updatedBy: actor.sub })
      .onConflictDoUpdate({ target: schema.salesTeam.ownerId, set: { name, updatedAt: new Date() }, where: sql`${schema.salesTeam.name} is distinct from ${name}` });
  }

  team() {
    return this.db.query.salesTeam.findMany({ orderBy: [asc(schema.salesTeam.name)] });
  }

  async setProfile(ownerId: string, body: { profile: "vendedora" | "supervisora" | "direccion" | null; active?: boolean | undefined; name?: string | undefined }, actor: AuthUser | undefined) {
    const [row] = await this.db
      .insert(schema.salesTeam)
      .values({ ownerId, name: body.name ?? ownerId, profile: body.profile, active: body.active ?? true, createdBy: who(actor).id, updatedBy: who(actor).id })
      .onConflictDoUpdate({
        target: schema.salesTeam.ownerId,
        set: { profile: body.profile, ...(body.active === undefined ? {} : { active: body.active }), ...(body.name ? { name: body.name } : {}), updatedAt: new Date(), updatedBy: who(actor).id },
      })
      .returning();
    return row!;
  }

  // ── list with the Phase-8 filters ────────────────────────────────────────────

  listLeads(q: ListLeadsQuery, actor: AuthUser | undefined) {
    const conds: SQL[] = [];
    // spam is out of every list and count unless explicitly asked for (stage=spam)
    conds.push(q.stage ? eq(schema.leads.stage, q.stage) : ne(schema.leads.stage, "spam"));
    if (q.funnelStep) conds.push(eq(schema.leads.funnelStep, q.funnelStep));
    if (q.priority) conds.push(eq(schema.leads.priority, q.priority));
    if (q.owner === "me") conds.push(eq(schema.leads.ownerId, actor?.sub ?? "-"));
    else if (q.owner === "none") conds.push(isNull(schema.leads.ownerId));
    else if (q.owner) conds.push(eq(schema.leads.ownerId, q.owner));
    if (q.sector) conds.push(ilike(schema.leads.sector, `%${likeSafe(q.sector)}%`));
    if (q.batch) conds.push(eq(schema.leads.importBatchId, q.batch));
    if (q.q) {
      const like = `%${likeSafe(q.q)}%`;
      conds.push(or(ilike(schema.leads.contactName, like), ilike(schema.leads.company, like), ilike(schema.leads.email, like), ilike(schema.leads.phone, like), ilike(schema.leads.ruc, like))!);
    }
    return this.db.query.leads.findMany({
      where: conds.length ? and(...conds) : undefined,
      orderBy: [desc(schema.leads.createdAt)],
      limit: q.limit,
      with: { visitRequests: { columns: { id: true, status: true, wantedAt: true, technicianName: true } } },
    });
  }

  // ── CSV import ──────────────────────────────────────────────────────────────

  async importCsv(body: ImportLeadsBody, actor: AuthUser | undefined) {
    const { rows, issues } = mapProspectRows(parseCsv(body.csv));
    const by = who(actor);
    const ownerId = body.ownerId ?? actor?.sub ?? null;
    const ownerName = body.ownerId ? (body.ownerName ?? null) : by.name;

    // existing leads by phone / e-mail / RUC / company (the base is a few thousand rows at most)
    const existing = await this.db.select({ id: schema.leads.id, phone: schema.leads.phone, email: schema.leads.email, ruc: schema.leads.ruc, company: schema.leads.company, contactName: schema.leads.contactName }).from(schema.leads);
    const known = new Map<string, { id: string; name: string }>();
    for (const l of existing) for (const k of dedupeKeys(l)) known.set(k, { id: l.id, name: l.company ?? l.contactName });

    const duplicates: { line: number; name: string; existingLeadId: string | null; existingName: string }[] = [];
    const accepted: typeof rows = [];
    const inFile = new Map<string, number>();
    for (const r of rows) {
      const keys = dedupeKeys(r);
      const hit = keys.map((k) => known.get(k)).find(Boolean);
      if (hit) {
        duplicates.push({ line: r.line, name: r.company ?? r.contactName, existingLeadId: hit.id, existingName: hit.name });
        continue;
      }
      const sameFile = keys.map((k) => inFile.get(k)).find((v) => v !== undefined);
      if (sameFile !== undefined) {
        duplicates.push({ line: r.line, name: r.company ?? r.contactName, existingLeadId: null, existingName: `fila ${sameFile}` });
        continue;
      }
      for (const k of keys) inFile.set(k, r.line);
      accepted.push(r);
    }
    const summary = { read: rows.length, toCreate: accepted.length, duplicates, issues };
    if (body.dryRun) return { ...summary, batchId: null, created: 0 };

    const batchId = uuidv7();
    await this.db.transaction(async (tx) => {
      await this.touchTeam(tx, actor);
      for (const r of accepted) {
        const id = uuidv7();
        await tx.insert(schema.leads).values({
          id,
          source: "manual",
          channel: "prospeccion",
          company: r.company ?? null,
          contactName: r.contactName,
          phone: r.phone ?? null,
          email: r.email ?? null,
          need: "otros",
          message: r.notes ?? null,
          details: {},
          // cold prospects never gave consent: mercadeo never enrols them (staff-typed + consent false)
          consent: false,
          ownerId,
          ownerName,
          funnelStep: "por_contactar",
          priority: r.priority ?? null,
          prospectSource: r.prospectSource,
          signal: r.signal ?? null,
          sector: r.sector ?? null,
          ruc: r.ruc ?? null,
          employees: r.employees ?? null,
          sites: r.sites ?? null,
          province: r.province ?? null,
          contactRole: r.contactRole ?? null,
          linkedinUrl: r.linkedinUrl ?? null,
          website: r.website ?? null,
          estimatedValue: r.estimatedValue ?? null,
          importBatchId: batchId,
          createdBy: by.id,
          updatedBy: by.id,
        });
        await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: id, kind: "creado", data: { channel: "prospeccion", by: by.id, batchId } });
        await this.outbox.enqueue(
          tx,
          LeadCreado,
          {
            leadId: id,
            source: "manual",
            channel: "prospeccion",
            contact: { name: r.contactName, ...(r.phone ? { phone: r.phone } : {}), ...(r.email ? { email: r.email } : {}) },
            ...(r.company ? { company: r.company } : {}),
            need: "otros",
            consent: false,
          },
          { actor: actor ? { kind: "user", id: actor.sub } : { kind: "system" } },
        );
      }
      await tx.insert(schema.importBatches).values({
        id: batchId,
        filename: body.filename ?? null,
        created: accepted.length,
        duplicates: duplicates.length,
        rejected: issues.filter((i) => /no hay cómo|Sin nombre|Falta|vacío/.test(i.message)).length,
        issues: [...issues, ...duplicates.map((d) => ({ line: d.line, message: `Duplicado de ${d.existingName}` }))],
        createdBy: by.id,
        updatedBy: by.id,
      });
    });
    return { ...summary, batchId, created: accepted.length };
  }

  batches() {
    return this.db.query.importBatches.findMany({ orderBy: [desc(schema.importBatches.createdAt)], limit: 20 });
  }

  // ── activities and next steps ────────────────────────────────────────────────

  activitiesOf(leadId: string) {
    return this.db.query.leadActivities.findMany({ where: eq(schema.leadActivities.leadId, leadId), orderBy: [desc(sql`coalesce(${schema.leadActivities.doneAt}, ${schema.leadActivities.dueAt}, ${schema.leadActivities.createdAt})`)] });
  }

  addActivity(leadId: string, body: ActivityBody, actor: AuthUser | undefined, now = new Date()) {
    return this.db.transaction((tx) => this.addActivityInTx(tx, leadId, body, actor, now));
  }

  /** Also used by proposals (sending one is a touch) inside their transaction. */
  async addActivityInTx(tx: VentasTx, leadId: string, body: ActivityBody, actor: AuthUser | undefined, now = new Date()) {
    if (body.kind === "tarea" && !body.dueAt) throw validation("dueAt", "una tarea necesita fecha");
    if (body.next && body.dueAt && !body.doneAt) throw validation("next", "indica la próxima tarea en «dueAt» o en «next», no en ambos");
    const by = who(actor);
    {
      const lead = await tx.query.leads.findFirst({ where: eq(schema.leads.id, leadId) });
      if (!lead) throw new NotFoundException(`lead ${leadId} not found`);
      await this.touchTeam(tx, actor);
      // a task (pending) unless it says it happened; a touch without dates happened now
      const pendingOnly = !!body.dueAt && !body.doneAt;
      const doneAt = pendingOnly ? null : (body.doneAt ?? now);
      if (doneAt && doneAt.getTime() > now.getTime() + 5 * 60_000) throw validation("doneAt", "una actividad hecha no puede tener fecha futura");
      const [row] = await tx
        .insert(schema.leadActivities)
        .values({
          id: uuidv7(),
          leadId,
          kind: body.kind,
          outcome: body.outcome ?? null,
          subject: body.subject ?? null,
          notes: body.notes ?? null,
          dueAt: pendingOnly ? body.dueAt! : null,
          doneAt,
          ownerId: by.id,
          ownerName: by.name,
          createdBy: by.id,
          updatedBy: by.id,
        })
        .returning();
      // a touch logged with `dueAt` too: the date is the next step of the same kind
      const next = body.next ?? (body.dueAt && body.doneAt ? { kind: body.kind, dueAt: body.dueAt, subject: undefined } : undefined);
      if (next) await this.insertTask(tx, leadId, next.kind, next.dueAt, next.subject ?? null, by);
      if (doneAt) await this.afterTouch(tx, lead, body.kind, body.outcome ?? null, doneAt, by);
      await this.refreshNext(tx, leadId);
      return row!;
    }
  }

  async completeActivity(activityId: string, body: CompleteActivityBody, actor: AuthUser | undefined, now = new Date()) {
    const by = who(actor);
    return this.db.transaction(async (tx) => {
      const act = await tx.query.leadActivities.findFirst({ where: eq(schema.leadActivities.id, activityId) });
      if (!act) throw new NotFoundException(`activity ${activityId} not found`);
      if (act.doneAt) throw new BadRequestException({ message: "already done", errors: [{ path: "id", code: "already_done", message: "Esta tarea ya estaba hecha." }] });
      const lead = await tx.query.leads.findFirst({ where: eq(schema.leads.id, act.leadId) });
      await this.touchTeam(tx, actor);
      const [row] = await tx
        .update(schema.leadActivities)
        .set({
          doneAt: now,
          outcome: body.outcome ?? act.outcome,
          notes: body.notes ? (act.notes ? `${act.notes}\n${body.notes}` : body.notes) : act.notes,
          // whoever does it gets the credit in the scorecard
          ownerId: by.id,
          ownerName: by.name,
          updatedAt: now,
          updatedBy: by.id,
        })
        .where(eq(schema.leadActivities.id, activityId))
        .returning();
      if (body.next) await this.insertTask(tx, act.leadId, body.next.kind, body.next.dueAt, body.next.subject ?? null, by);
      if (lead && act.kind !== "tarea") await this.afterTouch(tx, lead, act.kind, body.outcome ?? act.outcome, now, by);
      else if (lead && body.outcome) await this.afterTouch(tx, lead, "tarea", body.outcome, now, by);
      await this.refreshNext(tx, act.leadId);
      return row!;
    });
  }

  async reschedule(activityId: string, dueAt: Date, actor: AuthUser | undefined) {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(schema.leadActivities)
        .set({ dueAt, updatedAt: new Date(), updatedBy: who(actor).id })
        .where(and(eq(schema.leadActivities.id, activityId), isNull(schema.leadActivities.doneAt)))
        .returning();
      if (!row) throw new NotFoundException(`pending activity ${activityId} not found`);
      await this.refreshNext(tx, row.leadId);
      return row;
    });
  }

  async deleteTask(activityId: string) {
    return this.db.transaction(async (tx) => {
      const [row] = await tx.delete(schema.leadActivities).where(and(eq(schema.leadActivities.id, activityId), isNull(schema.leadActivities.doneAt))).returning();
      if (!row) throw new NotFoundException(`pending activity ${activityId} not found`);
      await this.refreshNext(tx, row.leadId);
      return { ok: true };
    });
  }

  private async insertTask(tx: VentasTx, leadId: string, kind: ActivityKind, dueAt: Date, subject: string | null, by: { id: string; name: string | null }, autoKey?: string) {
    await tx
      .insert(schema.leadActivities)
      .values({ id: uuidv7(), leadId, kind, subject, dueAt, ownerId: by.id, ownerName: by.name, autoKey: autoKey ?? null, createdBy: by.id, updatedBy: by.id })
      .onConflictDoNothing();
  }

  /** A touch moves the funnel forward (open leads only), stamps the last touch and, if nobody owns the lead, assigns it. */
  private async afterTouch(tx: VentasTx, lead: LeadRow, kind: ActivityKind, outcome: ActivityOutcome | null, at: Date, by: { id: string; name: string | null }) {
    const open = (OPEN_STAGES as readonly string[]).includes(lead.stage);
    const step = open ? funnelAfter(lead.funnelStep, kind, outcome) : lead.funnelStep;
    const patch: Partial<typeof schema.leads.$inferInsert> = { updatedAt: new Date(), updatedBy: by.id };
    if (step !== lead.funnelStep) patch.funnelStep = step;
    if (kind !== "tarea" && (!lead.lastTouchAt || lead.lastTouchAt < at)) patch.lastTouchAt = at;
    if (!lead.ownerId && by.id !== "system") {
      patch.ownerId = by.id;
      patch.ownerName = by.name;
    }
    await tx.update(schema.leads).set(patch).where(eq(schema.leads.id, lead.id));
    if (step !== lead.funnelStep) await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: lead.id, kind: "embudo", data: { from: lead.funnelStep, to: step, by: by.id } });
  }

  /** `leads.next_action_at` = the earliest pending task (the "próximo paso" of the manual). */
  async refreshNext(tx: VentasTx, leadId: string) {
    await tx
      .update(schema.leads)
      .set({ nextActionAt: sql`(select min(${schema.leadActivities.dueAt}) from ${schema.leadActivities} where ${schema.leadActivities.leadId} = ${leadId} and ${schema.leadActivities.doneAt} is null)` })
      .where(eq(schema.leads.id, leadId));
  }

  // ── automatic tasks (called from the pipeline, in its transaction) ───────────

  /** Manual G9: 30 days after a win, call for satisfaction and a referral. Once per lead. */
  async scheduleWonFollowUp(tx: VentasTx, leadId: string, at: Date) {
    const lead = await tx.query.leads.findFirst({ where: eq(schema.leads.id, leadId), columns: { ownerId: true, ownerName: true, wonAt: true } });
    if (!lead) return;
    if (!lead.wonAt) await tx.update(schema.leads).set({ wonAt: at }).where(eq(schema.leads.id, leadId));
    await this.insertTask(
      tx,
      leadId,
      "llamada",
      dueInDays(at, FOLLOW_UP_WON_DAYS),
      "Seguimiento a 30 días: ¿cómo va el servicio? Pedir un referido (guion G9)",
      { id: lead.ownerId ?? UNASSIGNED, name: lead.ownerName ?? (lead.ownerId ? null : "Sin asignar") },
      `seguimiento_30d:${leadId}`,
    );
    await this.refreshNext(tx, leadId);
  }

  /** Manual: "perdido – no responde" gets a task to call again in 90 days. */
  async scheduleLostRetry(tx: VentasTx, leadId: string, at: Date) {
    const lead = await tx.query.leads.findFirst({ where: eq(schema.leads.id, leadId), columns: { ownerId: true, ownerName: true } });
    if (!lead) return;
    const due = dueInDays(at, RETRY_LOST_DAYS);
    await this.insertTask(
      tx,
      leadId,
      "llamada",
      due,
      "Volver a llamar: hace 90 días no respondió",
      { id: lead.ownerId ?? UNASSIGNED, name: lead.ownerName ?? (lead.ownerId ? null : "Sin asignar") },
      `reintento_90d:${leadId}:${due.toISOString().slice(0, 10)}`,
    );
    await this.refreshNext(tx, leadId);
  }

  /**
   * Phase O3: a finished self-diagnosis is logged as done (funnel → diagnostico_hecho); an unfinished one becomes a
   * WhatsApp task due now for the owner (or «Sin asignar»). Keyed `diagnostico:<id>`: a replay never doubles it.
   */
  async recordDiagnostic(tx: VentasTx, leadId: string, diagnosticId: string, outcome: "completo" | "fallido", summary: string, at: Date) {
    const lead = await tx.query.leads.findFirst({ where: eq(schema.leads.id, leadId) });
    if (!lead) return;
    const autoKey = `diagnostico:${diagnosticId}`;
    if (outcome === "completo") {
      const by = { id: "system", name: "Autodiagnóstico" };
      await tx
        .insert(schema.leadActivities)
        .values({ id: uuidv7(), leadId, kind: "tarea", outcome: "diagnostico_hecho", subject: summary, doneAt: at, ownerId: by.id, ownerName: by.name, autoKey, createdBy: by.id, updatedBy: by.id })
        .onConflictDoNothing();
      await this.afterTouch(tx, lead, "tarea", "diagnostico_hecho", at, by);
    } else {
      const owner = { id: lead.ownerId ?? UNASSIGNED, name: lead.ownerName ?? (lead.ownerId ? null : "Sin asignar") };
      await this.insertTask(tx, leadId, "whatsapp", at, `${summary}. Escribirle por WhatsApp y ayudarle a terminar`, owner, autoKey);
    }
    await this.refreshNext(tx, leadId);
  }

  // ── "Mis pendientes" ────────────────────────────────────────────────────────

  async pending(q: PendingQuery, actor: AuthUser | undefined, now = new Date()) {
    const until = new Date(panamaDayStart(now).getTime() + (q.days + 1) * DAY_MS);
    const owner = q.scope === "me" ? (actor?.sub ?? "-") : q.owner;
    const conds: SQL[] = [isNull(schema.leadActivities.doneAt), isNotNull(schema.leadActivities.dueAt), lt(schema.leadActivities.dueAt, until)];
    if (owner) conds.push(eq(schema.leadActivities.ownerId, owner));
    const rows = await this.db
      .select({
        id: schema.leadActivities.id,
        kind: schema.leadActivities.kind,
        subject: schema.leadActivities.subject,
        notes: schema.leadActivities.notes,
        dueAt: schema.leadActivities.dueAt,
        ownerId: schema.leadActivities.ownerId,
        ownerName: schema.leadActivities.ownerName,
        auto: isNotNull(schema.leadActivities.autoKey),
        lead: { id: schema.leads.id, contactName: schema.leads.contactName, company: schema.leads.company, phone: schema.leads.phone, email: schema.leads.email, stage: schema.leads.stage, funnelStep: schema.leads.funnelStep, priority: schema.leads.priority, linkedinUrl: schema.leads.linkedinUrl },
      })
      .from(schema.leadActivities)
      .innerJoin(schema.leads, eq(schema.leads.id, schema.leadActivities.leadId))
      .where(and(...conds))
      .orderBy(asc(schema.leadActivities.dueAt), asc(schema.leads.priority))
      .limit(500);
    const tasks = rows.map((r) => ({ ...r, bucket: pendingBucket(r.dueAt!, now) }));

    // manual rule 2: an open opportunity without a next step is dead — list them so someone decides
    const orphanConds: SQL[] = [inArray(schema.leads.stage, [...OPEN_STAGES]), isNull(schema.leads.nextActionAt), isNotNull(schema.leads.funnelStep), ne(schema.leads.funnelStep, "por_contactar")];
    if (owner) orphanConds.push(eq(schema.leads.ownerId, owner));
    const withoutNextStep = await this.db
      .select({ id: schema.leads.id, contactName: schema.leads.contactName, company: schema.leads.company, funnelStep: schema.leads.funnelStep, lastTouchAt: schema.leads.lastTouchAt, ownerName: schema.leads.ownerName })
      .from(schema.leads)
      .where(and(...orphanConds))
      .orderBy(asc(schema.leads.lastTouchAt))
      .limit(100);

    // the day's call list: priority prospects not yet touched
    const fresh: SQL[] = [eq(schema.leads.stage, "nuevo"), eq(schema.leads.funnelStep, "por_contactar"), isNull(schema.leads.nextActionAt)];
    if (owner) fresh.push(eq(schema.leads.ownerId, owner));
    const toContact = await this.db
      .select({ id: schema.leads.id, contactName: schema.leads.contactName, company: schema.leads.company, phone: schema.leads.phone, priority: schema.leads.priority, sector: schema.leads.sector, signal: schema.leads.signal })
      .from(schema.leads)
      .where(and(...fresh))
      .orderBy(sql`${schema.leads.priority} asc nulls last`, asc(schema.leads.createdAt))
      .limit(30);

    const counts = { vencida: 0, hoy: 0, manana: 0, proxima: 0 };
    for (const t of tasks) counts[t.bucket]++;
    return { now, counts, tasks, withoutNextStep, toContact };
  }

  // ── weekly scorecard ─────────────────────────────────────────────────────────

  async weekly(week: string | undefined, now = new Date()) {
    // "2026-11-30" is a Panamá calendar day: noon Panamá falls safely in it
    const anchor = week ? new Date(`${week}T17:00:00Z`) : now;
    const { from, to } = weekBounds(anchor);
    const inWeek = (col: Parameters<typeof gte>[0]) => and(gte(col, from), lt(col, to));
    const activities = await this.db
      .select({ ownerId: schema.leadActivities.ownerId, ownerName: schema.leadActivities.ownerName, kind: schema.leadActivities.kind, outcome: schema.leadActivities.outcome, doneAt: schema.leadActivities.doneAt })
      .from(schema.leadActivities)
      .where(inWeek(schema.leadActivities.doneAt));
    // prospects created by people (imports and the "Nuevo lead" form), not by the site or WhatsApp
    const created = await this.db
      .select({ createdBy: schema.leads.createdBy })
      .from(schema.leads)
      .where(and(inWeek(schema.leads.createdAt), eq(schema.leads.source, "manual"), notInArray(schema.leads.createdBy, ["system", "notificaciones"])));
    const won = await this.db.select({ ownerId: schema.leads.ownerId }).from(schema.leads).where(inWeek(schema.leads.wonAt));
    const team = await this.team();
    const names = Object.fromEntries(team.map((t) => [t.ownerId, t.name]));
    const profiles = Object.fromEntries(team.map((t) => [t.ownerId, t.profile]));
    const rows = weeklyScores(activities, created, won, names).map((r) => {
      const profile = profiles[r.ownerId] ?? null;
      const targets = profile ? DEFAULT_WEEKLY_TARGETS[profile] : undefined;
      return { ...r, profile, targets: targets ?? null, progress: progress(r.scores, targets) };
    });
    // the pipeline as it stands (not only this week): count and estimated value per funnel step
    const funnel = await this.db
      .select({ step: schema.leads.funnelStep, count: sql<number>`count(*)::int`, value: sql<string>`coalesce(sum(${schema.leads.estimatedValue}), 0)::text` })
      .from(schema.leads)
      .where(and(inArray(schema.leads.stage, [...OPEN_STAGES]), isNotNull(schema.leads.funnelStep)))
      .groupBy(schema.leads.funnelStep);
    const overdue = await this.db
      .select({ ownerId: schema.leadActivities.ownerId, count: sql<number>`count(*)::int` })
      .from(schema.leadActivities)
      .where(and(isNull(schema.leadActivities.doneAt), lte(schema.leadActivities.dueAt, panamaDayStart(now))))
      .groupBy(schema.leadActivities.ownerId);
    return { from, to, rows, funnel, overdue, targets: DEFAULT_WEEKLY_TARGETS };
  }
}

function likeSafe(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

function validation(path: string, message: string) {
  return new BadRequestException({ message: "validation failed", errors: [{ path, message }] });
}
