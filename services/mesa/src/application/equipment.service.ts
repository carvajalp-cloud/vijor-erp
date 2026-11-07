import { Inject, Injectable } from "@nestjs/common";
import { EquipoInventariado, type InventarioActualizado, type PayloadOf } from "@vijor/events";
import { type AuthUser, LOGGER, type Logger, OutboxWriter } from "@vijor/service-kit";
import { type SQL, and, asc, eq, ilike, or, sql } from "drizzle-orm";

import { matchRmmItem, normalizeHostname, normalizeSerial, typeFromMonitoring } from "../domain/equipment.js";
import type { AccountEquipmentQuery, EquipmentBody, EquipmentPatchBody, EquipmentQuery } from "../http/dto.js";
import type { EquipmentView } from "../http/views.js";
import * as schema from "../infrastructure/db/index.js";

import type { MesaTx } from "./agenda.service.js";
import { type CommandOutcome, ClientCommandsService } from "./client-commands.service.js";
import { ReadModelService } from "./read-model.service.js";
import { SettingsService } from "./settings.service.js";
import { type EventMeta, LOCK_EQUIPMENT, actorOf, fail, staffName, xactLock } from "./support.js";
import { insertTicketEvent } from "./ticket-events.js";
import { type EquipmentRow, equipmentView } from "./views.js";

type EquipmentItem = PayloadOf<typeof EquipoInventariado>["equipment"][number];

const escapeLike = (s: string): string => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** One item of `mesa.equipo.inventariado` (optional fields by spread, C2). */
function itemOf(e: EquipmentRow): EquipmentItem {
  return {
    equipmentId: e.id,
    ...(e.assetId ? { assetId: e.assetId } : {}),
    type: e.type,
    hostname: e.hostname,
    ...(e.serial ? { serial: e.serial } : {}),
    ...(e.os ? { os: e.os } : {}),
    status: e.status,
    source: e.source,
    ...(e.siteId ? { siteId: e.siteId } : {}),
    ...(e.lastSeenAt ? { lastSeenAt: e.lastSeenAt.toISOString() } : {}),
  };
}

/**
 * Customer equipment (F8, decision 33): the manual register of the ERP and the PWA (ledger
 * `equipment_create` / `equipment_update`) and the RMM sync from `monitoreo.inventario.actualizado`
 * (asset id → serial → hostname). Per-account work runs under lock 7302 (C13) so the partial
 * unique indexes on asset id and serial never race.
 */
@Injectable()
export class EquipmentService {
  constructor(
    @Inject(ReadModelService) private readonly readModel: ReadModelService,
    @Inject(ClientCommandsService) private readonly commands: ClientCommandsService,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  /** F8.1: `POST /accounts/:id/equipment` (replay → the stored 201 body). */
  create(tx: MesaTx, accountId: string, body: EquipmentBody, user: AuthUser | undefined, now = new Date()): Promise<CommandOutcome<EquipmentView>> {
    const claim = body.clientEventId
      ? { clientEventId: body.clientEventId, op: "equipment_create" as const, targetId: accountId, actorSub: user?.sub, receivedAt: now }
      : null;
    return this.commands.run(tx, claim, 201, async () => {
      const account = await this.readModel.account(tx, accountId);
      if (!account) throw fail.conflict("account_not_synced");
      if (body.siteId && !account.sites.some((s) => s.siteId === body.siteId)) throw fail.badRequest("site_not_in_account");
      await xactLock(tx, LOCK_EQUIPMENT, accountId);
      const serialNorm = normalizeSerial(body.serial);
      if (serialNorm && (await this.bySerial(tx, accountId, serialNorm))) throw fail.conflict("duplicate_serial");
      const [row] = await tx
        .insert(schema.equipment)
        .values({
          accountId,
          siteId: body.siteId ?? null,
          type: body.type,
          hostname: body.hostname,
          hostnameNorm: normalizeHostname(body.hostname),
          serial: body.serial ?? null,
          serialNorm,
          os: body.os ?? null,
          status: "activo",
          source: "manual",
          note: body.note ?? null,
          createdBy: user?.sub ?? "system",
          updatedBy: user?.sub ?? "system",
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      const e = row!;
      if (body.visitId) {
        const [visit] = await tx.select({ ticketId: schema.visits.ticketId }).from(schema.visits).where(eq(schema.visits.id, body.visitId));
        if (visit?.ticketId) {
          await insertTicketEvent(
            tx,
            visit.ticketId,
            {
              kind: "sistema",
              authorKind: "staff",
              authorId: user?.sub ?? null,
              authorName: staffName(user),
              body: `Equipo registrado: ${e.hostname}`,
              data: { equipmentId: e.id, visitId: body.visitId },
            },
            now,
          );
        }
      }
      await this.outbox.enqueue(
        tx,
        EquipoInventariado,
        { accountId, syncedAt: now.toISOString(), source: "manual", equipment: [itemOf(e)] },
        { actor: actorOf(user) },
      );
      return { body: equipmentView(e) };
    });
  }

  /** F8.2: `PATCH /equipment/:id` (edit or retire). */
  update(tx: MesaTx, id: string, body: EquipmentPatchBody, user: AuthUser | undefined, now = new Date()): Promise<CommandOutcome<EquipmentView>> {
    const claim = body.clientEventId
      ? { clientEventId: body.clientEventId, op: "equipment_update" as const, targetId: id, actorSub: user?.sub, receivedAt: now }
      : null;
    return this.commands.run(tx, claim, 200, async () => {
      // Lock 7302 of the account before the row, as syncFromRmm takes them (C13): the opposite order deadlocks a
      // PATCH with an inventory snapshot of the same account. `account_id` of a row never changes.
      const [found] = await tx.select({ accountId: schema.equipment.accountId }).from(schema.equipment).where(eq(schema.equipment.id, id));
      if (!found) throw fail.notFound("not_found", "No encontramos ese equipo");
      await xactLock(tx, LOCK_EQUIPMENT, found.accountId);
      const [current] = await tx.select().from(schema.equipment).where(eq(schema.equipment.id, id)).for("update");
      if (!current) throw fail.notFound("not_found", "No encontramos ese equipo");
      if (body.siteId) {
        const account = await this.readModel.account(tx, current.accountId);
        if (!account?.sites.some((s) => s.siteId === body.siteId)) throw fail.badRequest("site_not_in_account");
      }
      const serialNorm = body.serial !== undefined ? normalizeSerial(body.serial) : current.serialNorm;
      if (body.serial !== undefined && serialNorm !== null && serialNorm !== current.serialNorm) {
        const holder = await this.bySerial(tx, current.accountId, serialNorm);
        if (holder && holder.id !== id) throw fail.conflict("duplicate_serial");
      }
      const [row] = await tx
        .update(schema.equipment)
        .set({
          ...(body.type !== undefined ? { type: body.type } : {}),
          ...(body.hostname !== undefined ? { hostname: body.hostname, hostnameNorm: normalizeHostname(body.hostname) } : {}),
          ...(body.serial !== undefined ? { serial: body.serial, serialNorm } : {}),
          ...(body.os !== undefined ? { os: body.os } : {}),
          ...(body.siteId !== undefined ? { siteId: body.siteId } : {}),
          ...(body.note !== undefined ? { note: body.note } : {}),
          ...(body.status !== undefined ? { status: body.status } : {}),
          updatedAt: now,
          updatedBy: user?.sub ?? "system",
        })
        .where(eq(schema.equipment.id, id))
        .returning();
      const e = row!;
      await this.outbox.enqueue(
        tx,
        EquipoInventariado,
        { accountId: e.accountId, syncedAt: now.toISOString(), source: "manual", equipment: [itemOf(e)] },
        { actor: actorOf(user) },
      );
      return { body: equipmentView(e) };
    });
  }

  /** `GET /accounts/:id/equipment`: non-retired first, hostname asc. */
  async listForAccount(tx: MesaTx, accountId: string, q: AccountEquipmentQuery): Promise<EquipmentView[]> {
    const rows = await tx
      .select()
      .from(schema.equipment)
      .where(and(eq(schema.equipment.accountId, accountId), q.status ? eq(schema.equipment.status, q.status) : undefined))
      .orderBy(sql`case when ${schema.equipment.status} = 'retirado' then 1 else 0 end`, asc(schema.equipment.hostnameNorm));
    return rows.map(equipmentView);
  }

  /** `GET /equipment` (ERP `/inventario`). */
  async list(tx: MesaTx, q: EquipmentQuery): Promise<(EquipmentView & { company: string })[]> {
    const conds: SQL[] = [];
    if (q.accountId) conds.push(eq(schema.equipment.accountId, q.accountId));
    if (q.source) conds.push(eq(schema.equipment.source, q.source));
    if (q.status) conds.push(eq(schema.equipment.status, q.status));
    if (q.q) {
      const like = `%${escapeLike(q.q)}%`;
      conds.push(or(ilike(schema.equipment.hostname, like), ilike(schema.equipment.serial, like), ilike(schema.accountRm.company, like))!);
    }
    const rows = await tx
      .select({ e: schema.equipment, company: schema.accountRm.company })
      .from(schema.equipment)
      .leftJoin(schema.accountRm, eq(schema.accountRm.accountId, schema.equipment.accountId))
      .where(and(...conds))
      .orderBy(asc(schema.accountRm.company), sql`case when ${schema.equipment.status} = 'retirado' then 1 else 0 end`, asc(schema.equipment.hostnameNorm))
      .limit(q.limit);
    return rows.map((r) => ({ ...equipmentView(r.e), company: r.company ?? "" }));
  }

  /**
   * F8.4: `monitoreo.inventario.actualizado` → upsert by asset id, then link a manual row by serial
   * or hostname (its type is kept), else insert (`source rmm`, the RMM type); rmm rows missing from the snapshot become
   * `desconocido` (never deleted). Emits `mesa.equipo.inventariado {source "rmm"}` with the changed
   * items only, and nothing when nothing changed.
   */
  async syncFromRmm(
    tx: MesaTx,
    p: PayloadOf<typeof InventarioActualizado>,
    meta: EventMeta,
    now = new Date(),
  ): Promise<{ changed: number; skipped?: boolean | undefined }> {
    if (new Date(meta.occurredAt) < (await this.settings.monitoreoEventsSince(tx))) {
      this.log.info({ accountId: p.accountId, occurredAt: meta.occurredAt }, "pre-cutover inventory event skipped");
      return { changed: 0, skipped: true };
    }
    await xactLock(tx, LOCK_EQUIPMENT, p.accountId);
    const existing = await tx.select().from(schema.equipment).where(eq(schema.equipment.accountId, p.accountId));
    const changed = new Map<string, EquipmentRow>();
    const seen = new Set<string>();
    const replace = (row: EquipmentRow) => {
      const i = existing.findIndex((e) => e.id === row.id);
      if (i >= 0) existing[i] = row;
      else existing.push(row);
    };
    for (const item of p.equipment) {
      seen.add(item.rmmAgentId);
      const status = item.status === "retirado" ? ("retirado" as const) : ("activo" as const);
      const lastSeenAt = item.lastSeenAt ? new Date(item.lastSeenAt) : null;
      const serialNorm = normalizeSerial(item.serial);
      let match = matchRmmItem(existing, item);
      if (match.by === "serial") {
        const serialId = match.id;
        const bySerial = existing.find((e) => e.id === serialId);
        if (bySerial && bySerial.assetId !== null && bySerial.assetId !== item.rmmAgentId) match = { by: "new" }; // a serial shared by two agents
      }
      if (match.by === "new") {
        const serialFree = serialNorm === null || !existing.some((e) => e.serialNorm === serialNorm);
        const [row] = await tx
          .insert(schema.equipment)
          .values({
            accountId: p.accountId,
            assetId: item.rmmAgentId,
            type: item.type ?? typeFromMonitoring(undefined),
            hostname: item.hostname,
            hostnameNorm: normalizeHostname(item.hostname),
            serial: serialFree ? (item.serial ?? null) : null,
            serialNorm: serialFree ? serialNorm : null,
            os: item.os ?? null,
            status,
            source: "rmm",
            lastSeenAt,
            createdBy: "rmm",
            updatedBy: "rmm",
            createdAt: now,
            updatedAt: now,
          })
          .returning();
        replace(row!);
        changed.set(row!.id, row!);
        continue;
      }
      const matchedId = match.id;
      const current = existing.find((e) => e.id === matchedId);
      if (!current) continue;
      const serialOk = serialNorm !== null && !existing.some((e) => e.id !== current.id && e.serialNorm === serialNorm);
      // No `type`: the RMM's coarse type (servidor | computadora) only fills rows the sync inserts (F8.4). A linked or
      // updated row keeps the type a person registered or corrected (a laptop stays a laptop on every snapshot).
      const next = {
        assetId: item.rmmAgentId,
        source: "rmm" as const,
        hostname: item.hostname,
        hostnameNorm: normalizeHostname(item.hostname),
        os: item.os ?? current.os,
        serial: serialOk ? (item.serial ?? null) : current.serial,
        serialNorm: serialOk ? serialNorm : current.serialNorm,
        status,
        lastSeenAt: lastSeenAt ?? current.lastSeenAt,
      };
      const significant =
        current.assetId !== next.assetId ||
        current.source !== next.source ||
        current.hostname !== next.hostname ||
        current.os !== next.os ||
        current.serialNorm !== next.serialNorm ||
        current.status !== next.status;
      const seenChanged = (current.lastSeenAt?.getTime() ?? null) !== (next.lastSeenAt?.getTime() ?? null);
      if (!significant && !seenChanged) continue;
      const [row] = await tx
        .update(schema.equipment)
        .set({ ...next, updatedAt: now, updatedBy: "rmm" })
        .where(eq(schema.equipment.id, current.id))
        .returning();
      replace(row!);
      if (significant) changed.set(row!.id, row!);
    }
    for (const row of [...existing]) {
      if (row.source !== "rmm" || row.assetId === null || seen.has(row.assetId) || row.status !== "activo") continue;
      const [u] = await tx
        .update(schema.equipment)
        .set({ status: "desconocido", updatedAt: now, updatedBy: "rmm" })
        .where(eq(schema.equipment.id, row.id))
        .returning();
      replace(u!);
      changed.set(u!.id, u!);
    }
    if (changed.size > 0) {
      await this.outbox.enqueue(
        tx,
        EquipoInventariado,
        { accountId: p.accountId, syncedAt: p.syncedAt, source: "rmm", equipment: [...changed.values()].map(itemOf) },
        { correlationId: meta.correlationId, causationId: meta.causationId },
      );
    }
    return { changed: changed.size };
  }

  private async bySerial(tx: MesaTx, accountId: string, serialNorm: string): Promise<EquipmentRow | undefined> {
    const [row] = await tx
      .select()
      .from(schema.equipment)
      .where(and(eq(schema.equipment.accountId, accountId), eq(schema.equipment.serialNorm, serialNorm)));
    return row;
  }
}
