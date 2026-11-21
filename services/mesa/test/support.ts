import "reflect-metadata";

import type { INestApplication } from "@nestjs/common";
import type { PayloadOf, WhatsappRecibido } from "@vijor/events";
import { DB, type Database, bootstrapService, loadEnv, outbox } from "@vijor/service-kit";
import { and, desc, eq, gte, inArray, isNull, like, or } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { ReadModelService } from "../src/application/read-model.service.js";
import type { EventMeta } from "../src/application/support.js";
import * as schema from "../src/infrastructure/db/index.js";

/**
 * Shared by the mesa integration files (§12.3): dev stack, `listen: false`, `ENV_NAME=test`,
 * `AUTH_DISABLED=true`, no Redis; data prefixed `TEST `; outbox asserted by subject + payload;
 * the running mesa is stopped while they run (N31) and their outbox rows are marked published.
 */
export type MesaTestDb = Database<typeof schema>;

/**
 * Company prefix of the accounts these suites seed: the C10 `TEST ` prefix, kept apart from the
 * `TEST Empresa …` fixtures that the clientes stream replays into the read model.
 */
export const TEST_COMPANY = "TEST Mesa";

export function setTestEnv(): void {
  process.env["SERVICE_NAME"] ??= "mesa";
  process.env["ENV_NAME"] = "test";
  process.env["AUTH_DISABLED"] = "true";
  delete process.env["REDIS_URL"]; // jobs disabled in tests: the methods are called directly
  process.env["DATABASE_URL"] ??= "postgresql://mesa:mesa_dev_password@localhost:5432/vijor_mesa";
  process.env["NATS_URL"] ??= "nats://localhost:4222";
  process.env["MESA_DEFAULT_TECHNICIAN_EMAIL"] ??= "tecnico@vijor.test";
}

export async function bootMesa(): Promise<{ app: INestApplication; db: MesaTestDb }> {
  setTestEnv();
  const env = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  const app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false });
  return { app, db: app.get<MesaTestDb>(DB) };
}

/** Envelope facts of a synthetic event (C3). */
export function meta(occurredAt = new Date()): EventMeta {
  return { correlationId: uuidv7(), causationId: uuidv7(), occurredAt: occurredAt.toISOString() };
}

/** Payloads of `subject` written since `since` that match, newest first (C10: never "the last row"). */
export async function outboxPayloads(
  db: MesaTestDb,
  subject: string,
  since: Date,
  match: (p: Record<string, unknown>) => boolean = () => true,
): Promise<Record<string, unknown>[]> {
  const rows = await db
    .select()
    .from(outbox)
    .where(and(eq(outbox.subject, subject), gte(outbox.occurredAt, since)))
    .orderBy(desc(outbox.occurredAt))
    .limit(200);
  return rows.map((r) => (r.envelope as { payload: Record<string, unknown> }).payload).filter(match);
}

/** Envelopes (correlation included) of `subject` since `since` matching the payload. */
export async function outboxEnvelopes(
  db: MesaTestDb,
  subject: string,
  since: Date,
  match: (p: Record<string, unknown>) => boolean,
): Promise<{ correlationId: string; causationId?: string; payload: Record<string, unknown> }[]> {
  const rows = await db
    .select()
    .from(outbox)
    .where(and(eq(outbox.subject, subject), gte(outbox.occurredAt, since)))
    .orderBy(desc(outbox.occurredAt))
    .limit(200);
  return rows
    .map((r) => r.envelope as { correlationId: string; causationId?: string; payload: Record<string, unknown> })
    .filter((e) => match(e.payload));
}

const stamp = () => `${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;

/** A Panamá mobile unique per call (digits, as `whatsapp.recibido.from` carries them). */
export function testPhone(): string {
  return `5076${String(Date.now()).slice(-6)}${Math.floor(Math.random() * 10)}`;
}

export interface TestAccount {
  accountId: string;
  siteId: string;
  contractId: string | null;
  whatsapp: string;
  contactName: string;
  company: string;
}

/** A TEST account in the read model through the real clientes handlers (soporte contract unless `withContract: false`). */
export async function seedAccount(
  app: INestApplication,
  db: MesaTestDb,
  opts: { visitsIncluded?: number; contractStart?: Date; onsiteCoverage?: boolean; withContract?: boolean; responseMin?: number } = {},
): Promise<TestAccount> {
  const rm = app.get(ReadModelService);
  const accountId = uuidv7();
  const siteId = uuidv7();
  const contractId = opts.withContract === false ? null : uuidv7();
  const whatsapp = testPhone();
  const company = `${TEST_COMPANY} ${stamp()}, S.A.`;
  const contactName = "TEST Ana Pérez";
  const start = opts.contractStart ?? new Date(Date.now() - 2 * 86_400_000);
  await db.transaction(async (tx) => {
    if (contractId) {
      await rm.applyContractActivated(
        tx,
        {
          accountId,
          contractId,
          salesContractId: uuidv7(),
          kind: "soporte",
          planCode: "negocio",
          users: 15,
          visitsIncluded: opts.visitsIncluded ?? 2,
          slaPolicy: { responseMin: opts.responseMin ?? 120, onsiteNextBusinessDay: true },
          startAt: start.toISOString(),
          endAt: new Date(start.getTime() + 2 * 365 * 86_400_000).toISOString(),
          autoRenew: true,
        },
        meta(),
      );
    }
    await rm.applyAccountCreated(
      tx,
      {
        accountId,
        company,
        ruc: "TEST-155",
        dv: "00",
        billingEmail: "test@vijor.test",
        whatsapp,
        contacts: [{ contactId: uuidv7(), name: contactName, phone: whatsapp, email: "ana@vijor.test", portalAccess: false }],
        sites: [{ siteId, name: "TEST Sede principal", address: "TEST Calle 50, San Francisco", onsiteCoverage: opts.onsiteCoverage ?? true }],
        keycloakUserIds: [],
      },
      meta(),
    );
  });
  return { accountId, siteId, contractId, whatsapp, contactName, company };
}

/** A `notificaciones.whatsapp.recibido` payload from a matched TEST account. */
export function waMessage(
  account: TestAccount,
  text: string | undefined,
  extra: Partial<PayloadOf<typeof WhatsappRecibido>> = {},
): PayloadOf<typeof WhatsappRecibido> {
  return {
    messageId: `wamid.TEST.${stamp()}`,
    conversationId: uuidv7(),
    from: account.whatsapp,
    profileName: "TEST Ana",
    ...(text !== undefined ? { text } : {}),
    receivedAt: new Date().toISOString(),
    matchedAccountId: account.accountId,
    ...extra,
  };
}

/**
 * Deletes the rows of the given accounts and every `TEST `-prefixed ticket (subject), visit
 * (address) and slot (note). Visits go before tickets: `visits.ticket_id` has no cascade;
 * `ticket_events` and `visit_photos` cascade.
 */
export async function removeTestData(db: MesaTestDb, accountIds: readonly string[]): Promise<void> {
  const accounts = [...accountIds];
  const ticketRows = await db
    .select({ id: schema.tickets.id })
    .from(schema.tickets)
    .where(or(like(schema.tickets.subject, "TEST %"), accounts.length > 0 ? inArray(schema.tickets.accountId, accounts) : undefined));
  const ticketIds = ticketRows.map((t) => t.id);
  const visitRows = await db
    .select({ id: schema.visits.id, slotId: schema.visits.slotId })
    .from(schema.visits)
    .where(
      or(
        like(schema.visits.address, "TEST %"),
        ticketIds.length > 0 ? inArray(schema.visits.ticketId, ticketIds) : undefined,
        accounts.length > 0 ? inArray(schema.visits.accountId, accounts) : undefined,
      ),
    );
  const visitIds = visitRows.map((v) => v.id);
  const slotIds = visitRows.map((v) => v.slotId).filter((id): id is string => id !== null);
  const targets = [...ticketIds, ...visitIds, ...accounts];
  if (targets.length > 0) await db.delete(schema.clientCommands).where(inArray(schema.clientCommands.targetId, targets));
  if (visitIds.length > 0) await db.delete(schema.visits).where(inArray(schema.visits.id, visitIds));
  if (slotIds.length > 0) await db.delete(schema.techSlots).where(inArray(schema.techSlots.id, slotIds));
  await db.delete(schema.techSlots).where(like(schema.techSlots.note, "TEST %"));
  // A1: the security record references its ticket (no cascade: it is the register).
  if (ticketIds.length > 0) await db.delete(schema.securityIncidents).where(inArray(schema.securityIncidents.ticketId, ticketIds));
  if (accounts.length > 0) await db.delete(schema.securityIncidents).where(inArray(schema.securityIncidents.accountId, accounts));
  // A2: customer claims reference their ticket too
  if (ticketIds.length > 0) await db.delete(schema.customerClaims).where(inArray(schema.customerClaims.ticketId, ticketIds));
  if (ticketIds.length > 0) await db.delete(schema.tickets).where(inArray(schema.tickets.id, ticketIds));
  if (accounts.length > 0) {
    const equipment = await db.select({ id: schema.equipment.id }).from(schema.equipment).where(inArray(schema.equipment.accountId, accounts));
    if (equipment.length > 0) {
      await db.delete(schema.clientCommands).where(
        inArray(
          schema.clientCommands.targetId,
          equipment.map((e) => e.id),
        ),
      );
    }
    await db.delete(schema.equipment).where(inArray(schema.equipment.accountId, accounts));
    await db.delete(schema.visitQuotas).where(inArray(schema.visitQuotas.accountId, accounts));
    await db.delete(schema.contractRm).where(inArray(schema.contractRm.accountId, accounts));
    await db.delete(schema.accountRm).where(inArray(schema.accountRm.accountId, accounts));
  }
}

/** C10 `beforeAll`: what an interrupted earlier run left behind, found by prefix (accounts named `TEST Mesa …`). */
export async function cleanupLeftovers(db: MesaTestDb): Promise<void> {
  const rows = await db
    .select({ accountId: schema.accountRm.accountId })
    .from(schema.accountRm)
    .where(like(schema.accountRm.company, `${TEST_COMPANY} %`));
  await removeTestData(
    db,
    rows.map((r) => r.accountId),
  );
}

/**
 * C10 `afterAll`: deletes what the run created and marks its outbox rows published (N31: the
 * service is stopped while the suites run, so every unpublished row since `since` is theirs).
 */
export async function cleanup(db: MesaTestDb, accountIds: readonly string[], since: Date): Promise<void> {
  await removeTestData(db, accountIds);
  await db
    .update(outbox)
    .set({ publishedAt: new Date() })
    .where(and(isNull(outbox.publishedAt), gte(outbox.occurredAt, since)));
}
