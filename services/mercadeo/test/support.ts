import "reflect-metadata";

import type { INestApplication } from "@nestjs/common";
import type { LeadCreado, PayloadOf } from "@vijor/events";
import { DB, type Database, ENV, bootstrapService, encodeDevUser, loadEnv, outbox } from "@vijor/service-kit";
import { and, desc, eq, gte, inArray, isNull, like, or } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { CampaignsService } from "../src/application/campaigns.service.js";
import { ConsentService } from "../src/application/consent.service.js";
import { ReadModelsService } from "../src/application/read-models.service.js";
import { SendsService } from "../src/application/sends.service.js";
import type { EventMeta, MerEnv } from "../src/application/support.js";
import { SweepService } from "../src/application/sweep.service.js";
import { HOUR_MS } from "../src/domain/time.js";
import { nextSendAt } from "../src/domain/window.js";
import * as schema from "../src/infrastructure/db/index.js";

/**
 * Shared by the mercadeo integration files (CONTRACT §17.2): dev stack, `listen: false`, `ENV_NAME=test`,
 * `AUTH_DISABLED=true`; data prefixed `TEST `; outbox asserted by subject + payload; the running mercadeo is stopped
 * while they run; the run's `mercadeo.*` outbox rows are marked published in `afterAll`. Tests that activate the
 * seeded sequences restore them in `finally`.
 */
export type MerTestDb = Database<typeof schema>;

export function setTestEnv(): void {
  process.env["SERVICE_NAME"] ??= "mercadeo";
  process.env["ENV_NAME"] = "test";
  process.env["AUTH_DISABLED"] = "true";
  process.env["DATABASE_URL"] ??= "postgresql://mercadeo:mercadeo_dev_password@localhost:5432/vijor_mercadeo";
  process.env["NATS_URL"] ??= "nats://localhost:4222";
  process.env["MARKETING_ENABLED"] = "true";
  process.env["MARKETING_WA_TEMPLATES_REQUIRED"] = "false";
  process.env["MARKETING_RATE_PER_TICK"] = "30";
  process.env["PORTAL_URL"] = "http://localhost:3102";
}

export interface Booted {
  app: INestApplication;
  db: MerTestDb;
  env: MerEnv;
  rm: ReadModelsService;
  sweep: SweepService;
  sends: SendsService;
  consent: ConsentService;
  campaigns: CampaignsService;
  since: Date;
}

export async function boot(): Promise<Booted> {
  setTestEnv();
  const env = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  const app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false });
  return {
    app,
    db: app.get<MerTestDb>(DB),
    env: app.get<MerEnv>(ENV),
    rm: app.get(ReadModelsService),
    sweep: app.get(SweepService),
    sends: app.get(SendsService),
    consent: app.get(ConsentService),
    campaigns: app.get(CampaignsService),
    since: new Date(Date.now() - 1000),
  };
}

export function meta(occurredAt = new Date(), actorKind?: EventMeta["actorKind"]): EventMeta {
  return { correlationId: uuidv7(), causationId: uuidv7(), occurredAt: occurredAt.toISOString(), actorKind };
}

export const stamp = () => `${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;

/** A random Panamá mobile (5076 + 7 digits). */
export const mobile = () => `5076${String(Math.floor(Math.random() * 10_000_000)).padStart(7, "0")}`;
/** A random Panamá landline (5072 + 7 digits). */
export const landline = () => `5072${String(Math.floor(Math.random() * 10_000_000)).padStart(7, "0")}`;
export const mail = (tag: string) => `test-wp6-${tag}-${stamp()}@vijor.test`;

/** The first send-window instant at least `hours` after `from` (the demo's `windowAt`). */
export const windowAt = (from: Date, hours = 0) => nextSendAt(new Date(from.getTime() + hours * HOUR_MS));

/** Dev identity header of a staff user. */
export function as(role: "ventas" | "admin" | "contador") {
  return { "x-vijor-dev-user": encodeDevUser({ sub: `test-${role}`, name: `TEST ${role}`, roles: [role] }) };
}

export interface LeadOpts {
  source?: "web" | "whatsapp" | "email" | "manual";
  actorKind?: EventMeta["actorKind"];
  phone?: string | undefined;
  email?: string | undefined;
  company?: string | undefined;
  name?: string | undefined;
  attribution?: PayloadOf<typeof LeadCreado>["attribution"];
  at?: Date;
}

/** A TEST lead through the real read-model handler (`ventas.lead.creado`). */
export async function createLead(b: Pick<Booted, "db" | "rm">, o: LeadOpts = {}): Promise<{ leadId: string; company: string; at: Date }> {
  const leadId = uuidv7();
  const company = o.company ?? `TEST WP6 Merc ${stamp()}`;
  const at = o.at ?? new Date();
  const source = o.source ?? "web";
  await b.db.transaction((tx) =>
    b.rm.onLeadCreated(
      tx,
      {
        leadId,
        source,
        channel: source === "web" ? "formulario" : source,
        contact: { name: o.name ?? "TEST Ana Pérez", ...(o.phone ? { phone: `+${o.phone}` } : {}), ...(o.email ? { email: o.email } : {}) },
        company,
        need: "soporte",
        consent: true,
        ...(o.attribution ? { attribution: o.attribution } : {}),
      },
      meta(at, o.actorKind ?? (source === "web" ? "user" : "system")),
    ),
  );
  return { leadId, company, at };
}

export async function enrollmentsOf(db: MerTestDb, leadId: string) {
  return db.select().from(schema.enrollments).where(eq(schema.enrollments.leadId, leadId));
}

export async function sendsOfLead(db: MerTestDb, leadId: string) {
  const cps = await db.select({ id: schema.contactPoints.id }).from(schema.contactPoints).where(eq(schema.contactPoints.leadId, leadId));
  if (cps.length === 0) return [];
  return db
    .select()
    .from(schema.sends)
    .where(inArray(schema.sends.contactPointId, cps.map((c) => c.id)));
}

export async function contactPointsOf(db: MerTestDb, leadId: string) {
  return db.select().from(schema.contactPoints).where(eq(schema.contactPoints.leadId, leadId));
}

/** Payloads of `subject` written since `since` that match (never "the last row"). */
export async function outboxPayloads(db: MerTestDb, subject: string, since: Date, match: (p: Record<string, unknown>) => boolean = () => true): Promise<Record<string, unknown>[]> {
  const rows = await db
    .select()
    .from(outbox)
    .where(and(eq(outbox.subject, subject), gte(outbox.occurredAt, since)))
    .orderBy(desc(outbox.occurredAt))
    .limit(1000);
  return rows.map((r) => (r.envelope as { payload: Record<string, unknown> }).payload).filter(match);
}

/** Activates the two seeded sequences; returns a restore function for `finally` (previous `active` values). */
export async function activateSeeded(db: MerTestDb): Promise<() => Promise<void>> {
  const rows = await db.select({ id: schema.sequences.id, active: schema.sequences.active }).from(schema.sequences);
  await db.update(schema.sequences).set({ active: true }).where(inArray(schema.sequences.id, rows.map((r) => r.id)));
  return async () => {
    for (const r of rows) await db.update(schema.sequences).set({ active: r.active }).where(eq(schema.sequences.id, r.id));
  };
}

export async function sequenceByCode(db: MerTestDb, code: string) {
  const [row] = await db.select().from(schema.sequences).where(eq(schema.sequences.code, code));
  if (!row) throw new Error(`sequence ${code} not seeded`);
  return row;
}

/**
 * Deletes every row of the given leads, accounts, campaigns and contact points, and marks the run's `mercadeo.*`
 * outbox rows published.
 */
export async function cleanup(
  db: MerTestDb,
  x: { leadIds?: readonly string[]; accountIds?: readonly string[]; campaignIds?: readonly string[]; contactPointIds?: readonly string[] },
  since: Date,
): Promise<void> {
  const s = schema;
  const leadIds = [...(x.leadIds ?? [])];
  const accountIds = [...(x.accountIds ?? [])];
  const campaignIds = [...(x.campaignIds ?? [])];
  const cpRows =
    leadIds.length + accountIds.length > 0
      ? await db
          .select({ id: s.contactPoints.id })
          .from(s.contactPoints)
          .where(
            or(
              leadIds.length > 0 ? inArray(s.contactPoints.leadId, leadIds) : undefined,
              accountIds.length > 0 ? inArray(s.contactPoints.accountId, accountIds) : undefined,
            ),
          )
      : [];
  const cpIds = [...new Set([...cpRows.map((r) => r.id), ...(x.contactPointIds ?? [])])];
  if (campaignIds.length > 0) {
    await db.delete(s.campaignRecipients).where(inArray(s.campaignRecipients.campaignId, campaignIds));
    await db.delete(s.sends).where(inArray(s.sends.campaignId, campaignIds));
    await db.delete(s.campaignMessages).where(inArray(s.campaignMessages.campaignId, campaignIds));
    await db.delete(s.campaigns).where(inArray(s.campaigns.id, campaignIds));
  }
  if (cpIds.length > 0) {
    await db.delete(s.campaignRecipients).where(inArray(s.campaignRecipients.contactPointId, cpIds));
    await db.delete(s.sends).where(inArray(s.sends.contactPointId, cpIds));
    await db.delete(s.consentEvents).where(inArray(s.consentEvents.contactPointId, cpIds));
    await db.delete(s.contactPoints).where(inArray(s.contactPoints.id, cpIds));
  }
  if (leadIds.length > 0) {
    await db.delete(s.enrollments).where(inArray(s.enrollments.leadId, leadIds));
    await db.delete(s.contractRm).where(inArray(s.contractRm.leadId, leadIds));
    await db.delete(s.leadRm).where(inArray(s.leadRm.leadId, leadIds));
  }
  if (accountIds.length > 0) {
    await db.delete(s.revenueRm).where(inArray(s.revenueRm.accountId, accountIds));
    await db.delete(s.accountRm).where(inArray(s.accountRm.accountId, accountIds));
  }
  await db
    .update(outbox)
    .set({ publishedAt: new Date() })
    .where(and(like(outbox.subject, "mercadeo.%"), gte(outbox.occurredAt, since), isNull(outbox.publishedAt)));
}
