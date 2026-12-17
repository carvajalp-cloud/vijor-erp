import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { type AuthUser, type BaseEnv, ENV } from "@vijor/service-kit";
import { and, asc, desc, eq, inArray, isNotNull, ne } from "drizzle-orm";

import { portalStatusFilter } from "../domain/portal.js";
import type { PortalMessageBody, PortalTicketBody, PortalTicketsQuery } from "../http/dto.js";
import type { PortalEquipmentItem, PortalMessageView, PortalTicketDetail, PortalTicketItem } from "../http/views.js";
import * as schema from "../infrastructure/db/index.js";

import type { MesaTx } from "./agenda.service.js";
import { ClientCommandsService, type CommandOutcome } from "./client-commands.service.js";
import { ReadModelService } from "./read-model.service.js";
import { type PortalScope, TicketsService, portalTicketNotFound } from "./tickets.service.js";
import { portalEquipmentItem, portalMessageView, portalTicketDetail, portalTicketItem } from "./views.js";

/**
 * Phase 5 customer portal (CONTRACT §5.2, D3, D6, D8): every query is scoped to `tenant_id = env.TENANT_ID` and the
 * account of `@PortalAccount()`; an id of another account is a 404. Creation and replies go through the ticket
 * machinery (`TicketsService.createFromPortal`, `customerMessageFromPortal`) under the `client_commands` ledger with
 * `targetId = accountId`, so a replay from another account (or another ticket) is a 409 `conflicto_idempotencia`.
 */
@Injectable()
export class PortalService {
  constructor(
    @Inject(ENV) private readonly env: BaseEnv,
    @Inject(TicketsService) private readonly tickets: TicketsService,
    @Inject(ClientCommandsService) private readonly commands: ClientCommandsService,
    @Inject(ReadModelService) private readonly readModel: ReadModelService,
  ) {}

  scope(accountId: string): PortalScope {
    return { tenantId: this.env.TENANT_ID, accountId };
  }

  /** `GET /portal/tickets`: newest first, at most `limit` (≤ 100). */
  async list(tx: MesaTx, scope: PortalScope, q: PortalTicketsQuery): Promise<PortalTicketItem[]> {
    const rows = await tx
      .select()
      .from(schema.tickets)
      .where(
        and(
          eq(schema.tickets.tenantId, scope.tenantId),
          eq(schema.tickets.accountId, scope.accountId),
          inArray(schema.tickets.status, portalStatusFilter(q.estado)),
        ),
      )
      .orderBy(desc(schema.tickets.openedAt), desc(schema.tickets.id))
      .limit(q.limit);
    return rows.map(portalTicketItem);
  }

  /** `GET /portal/tickets/:id`: 404 "No encontramos este ticket." for any id that is not the account's. */
  async detail(tx: MesaTx, scope: PortalScope, id: string): Promise<PortalTicketDetail> {
    const [t] = await tx
      .select()
      .from(schema.tickets)
      .where(and(eq(schema.tickets.id, id), eq(schema.tickets.tenantId, scope.tenantId), eq(schema.tickets.accountId, scope.accountId)));
    if (!t) throw portalTicketNotFound();
    const events = await tx
      .select()
      .from(schema.ticketEvents)
      .where(and(eq(schema.ticketEvents.ticketId, t.id), inArray(schema.ticketEvents.kind, ["mensaje", "estado"])))
      .orderBy(asc(schema.ticketEvents.at), asc(schema.ticketEvents.createdAt));
    const visits = await tx.select().from(schema.visits).where(eq(schema.visits.ticketId, t.id)).orderBy(asc(schema.visits.scheduledAt));
    let siteName: string | null = null;
    if (t.siteId) {
      const account = await this.readModel.account(tx, scope.accountId);
      siteName = account?.sites.find((s) => s.siteId === t.siteId)?.name ?? null;
    }
    return portalTicketDetail(t, events, visits, siteName);
  }

  /** `POST /portal/tickets` (201; a replay answers the stored detail). */
  create(tx: MesaTx, scope: PortalScope, body: PortalTicketBody, user: AuthUser | undefined, now = new Date()): Promise<CommandOutcome<PortalTicketDetail>> {
    const claim = { clientEventId: body.clientRequestId, op: "portal_ticket" as const, targetId: scope.accountId, actorSub: user?.sub, receivedAt: now };
    return this.commands.run(tx, claim, 201, async () => {
      const t = await this.tickets.createFromPortal(tx, scope, body, user, now);
      return { body: await this.detail(tx, scope, t.id) };
    });
  }

  /** `POST /portal/tickets/:id/messages` (201); the same clientRequestId on another ticket → 409 `conflicto_idempotencia`. */
  reply(
    tx: MesaTx,
    scope: PortalScope,
    ticketId: string,
    body: PortalMessageBody,
    user: AuthUser | undefined,
    now = new Date(),
  ): Promise<CommandOutcome<PortalMessageView>> {
    const claim = {
      clientEventId: body.clientRequestId,
      op: "portal_message" as const,
      targetId: scope.accountId,
      actorSub: user?.sub,
      receivedAt: now,
      verifyReplay: async (stored: unknown) => {
        const eventId = (stored as { id?: unknown } | null)?.id;
        if (typeof eventId !== "string") return false;
        const [row] = await tx
          .select({ id: schema.ticketEvents.id })
          .from(schema.ticketEvents)
          .where(and(eq(schema.ticketEvents.id, eventId), eq(schema.ticketEvents.ticketId, ticketId)));
        return row !== undefined;
      },
    };
    return this.commands.run(tx, claim, 201, async () => ({
      body: portalMessageView(await this.tickets.customerMessageFromPortal(tx, scope, ticketId, body, user, now)),
    }));
  }

  /** `GET /portal/equipment`: the account's inventory except retired items (D8), by hostname. */
  /** Plan B: the account's finished visits that have their form / installation acta (newest first, at most 50). */
  async visits(tx: MesaTx, scope: PortalScope): Promise<{ id: string; kind: string; at: string; number: string; document: string }[]> {
    const rows = await tx
      .select({ id: schema.visits.id, kind: schema.visits.kind, checkoutAt: schema.visits.checkoutAt, reportKey: schema.visits.reportKey })
      .from(schema.visits)
      .where(and(eq(schema.visits.accountId, scope.accountId), eq(schema.visits.status, "hecha"), isNotNull(schema.visits.reportKey)))
      .orderBy(desc(schema.visits.checkoutAt))
      .limit(50);
    return rows.map((r) => {
      const install = r.kind === "instalacion";
      const at = r.checkoutAt ?? new Date(0);
      return {
        id: r.id,
        kind: r.kind,
        at: at.toISOString(),
        number: `${install ? "AI" : "FA"}-${at.toISOString().slice(0, 10).replaceAll("-", "")}-${r.id.slice(0, 6).toUpperCase()}`,
        document: install ? "acta" : "formulario",
      };
    });
  }

  /** Plan B: the stored PDF of one of the account's visits; a foreign or unfinished visit → 404. */
  async visitDocument(tx: MesaTx, scope: PortalScope, id: string): Promise<{ key: string; filename: string }> {
    const [r] = await tx
      .select({ reportKey: schema.visits.reportKey })
      .from(schema.visits)
      .where(and(eq(schema.visits.id, id), eq(schema.visits.accountId, scope.accountId), eq(schema.visits.status, "hecha")))
      .limit(1);
    if (!r?.reportKey) throw new NotFoundException({ message: "Visita no encontrada", errors: [{ path: "", code: "no_encontrado", message: "Visita no encontrada" }] });
    return { key: r.reportKey, filename: r.reportKey.split("/").pop() ?? "visita.pdf" };
  }

  async equipment(tx: MesaTx, scope: PortalScope): Promise<PortalEquipmentItem[]> {
    const rows = await tx
      .select()
      .from(schema.equipment)
      .where(
        and(
          eq(schema.equipment.tenantId, scope.tenantId),
          eq(schema.equipment.accountId, scope.accountId),
          ne(schema.equipment.status, "retirado"),
        ),
      )
      .orderBy(asc(schema.equipment.hostnameNorm));
    const account = rows.length > 0 ? await this.readModel.account(tx, scope.accountId) : undefined;
    const siteName = new Map((account?.sites ?? []).map((s) => [s.siteId, s.name]));
    return rows.map((e) => portalEquipmentItem(e, e.siteId ? (siteName.get(e.siteId) ?? null) : null));
  }
}
