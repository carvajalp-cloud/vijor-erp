import { Inject, Injectable } from "@nestjs/common";
import { EquipoInventariado, type PayloadOf } from "@vijor/events";
import { type AuthUser, OutboxWriter } from "@vijor/service-kit";
import { type SQL, and, asc, eq, ilike, ne, or, sql } from "drizzle-orm";

import { holdsSerial, normalizeHostname, normalizeSerial } from "../domain/equipment.js";
import type { AccountEquipmentQuery, EquipmentBody, EquipmentPatchBody, EquipmentQuery } from "../http/dto.js";
import type { EquipmentView } from "../http/views.js";
import * as schema from "../infrastructure/db/index.js";

import type { MesaTx } from "./agenda.service.js";
import { type CommandOutcome, ClientCommandsService } from "./client-commands.service.js";
import { ReadModelService } from "./read-model.service.js";
import { LOCK_EQUIPMENT, actorOf, fail, staffName, xactLock } from "./support.js";
import { insertTicketEvent } from "./ticket-events.js";
import { type EquipmentRow, equipmentView } from "./views.js";

type EquipmentItem = PayloadOf<typeof EquipoInventariado>["equipment"][number];

const escapeLike = (s: string): string => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** One item of `mesa.equipo.inventariado` (optional fields by spread, C2; `assetId`/`lastSeenAt` never sent since Phase 8). */
function itemOf(e: EquipmentRow): EquipmentItem {
  return {
    equipmentId: e.id,
    type: e.type,
    hostname: e.hostname,
    ...(e.serial ? { serial: e.serial } : {}),
    ...(e.os ? { os: e.os } : {}),
    status: e.status,
    source: e.source,
    ...(e.siteId ? { siteId: e.siteId } : {}),
  };
}

/**
 * Customer equipment (F8, decision 33): the commercial asset record of the ERP and the PWA (ledger
 * `equipment_create` / `equipment_update`). Phase 8 (D13): the technical inventory is Vijor NetOps'; the RMM sync is
 * gone and the old `source rmm` rows were retired by the migration. Per-account work runs under lock 7302 (C13) so
 * the partial unique index on the serial never races; a retired row never holds its serial (B3).
 */
@Injectable()
export class EquipmentService {
  constructor(
    @Inject(ReadModelService) private readonly readModel: ReadModelService,
    @Inject(ClientCommandsService) private readonly commands: ClientCommandsService,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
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
      // Lock 7302 of the account before the row (C13), as every equipment write of the account takes them: the
      // opposite order could deadlock two writers. `account_id` of a row never changes.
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
      const nextStatus = body.status ?? current.status;
      // A new serial, or a retired row coming back (Phase 8, B3: its serial may now belong to an active row), must
      // not take a serial another row holds.
      const serialChanged = body.serial !== undefined && serialNorm !== current.serialNorm;
      const reactivated = !holdsSerial(current.status) && holdsSerial(nextStatus);
      if (serialNorm !== null && holdsSerial(nextStatus) && (serialChanged || reactivated)) {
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

  /** The row of the account that holds this serial: retired rows never do (Phase 8, B3; `equipment_serial_uq` predicate). */
  private async bySerial(tx: MesaTx, accountId: string, serialNorm: string): Promise<EquipmentRow | undefined> {
    const [row] = await tx
      .select()
      .from(schema.equipment)
      .where(and(eq(schema.equipment.accountId, accountId), eq(schema.equipment.serialNorm, serialNorm), ne(schema.equipment.status, "retirado")));
    return row;
  }
}
