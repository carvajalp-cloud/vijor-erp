import { Body, Controller, Get, Inject, Param, Post, Query, Res } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { type AuthUser, CurrentUser, CustomerData, DB, PortalAccount, ZodValidationPipe } from "@vijor/service-kit";

import { PortalService } from "../application/portal.service.js";
import type { MesaDb } from "../application/support.js";

import {
  type PortalMessageBody,
  type PortalTicketBody,
  type PortalTicketsQuery,
  portalMessageBody,
  portalTicketBody,
  portalTicketsQuery,
  uuidParam,
} from "./dto.js";
import { type ReplyHeaders, respond } from "./support.js";
import type { PortalEquipmentItem, PortalTicketDetail, PortalTicketItem } from "./views.js";

/**
 * Phase 5 customer portal (CONTRACT §5.2, D3/D4/D6): the account comes only from `@PortalAccount()` (role `cliente`
 * + `accountId`, no staff role, `azp portal`; anything else → 403 `solo_clientes`); a foreign id is a 404. Every
 * handler is also `@CustomerData({ account: "portal" })`: the customer's own accesses go to the access log.
 */
@ApiTags("mesa · portal")
@ApiBearerAuth()
@Controller("portal")
export class PortalController {
  constructor(
    @Inject(DB) private readonly db: MesaDb,
    @Inject(PortalService) private readonly portal: PortalService,
  ) {}

  @Get("tickets")
  @CustomerData({ resource: "tickets", account: "portal" })
  @ApiOperation({ summary: "The account's tickets, newest first (estado abiertos | resueltos | todos)" })
  list(@PortalAccount() accountId: string, @Query(new ZodValidationPipe(portalTicketsQuery)) q: PortalTicketsQuery): Promise<PortalTicketItem[]> {
    return this.db.transaction((tx) => this.portal.list(tx, this.portal.scope(accountId), q));
  }

  @Get("tickets/:id")
  @CustomerData({ resource: "ticket", account: "portal", id: "param:id", label: "number" })
  @ApiOperation({ summary: "A ticket of the account: messages, status changes and visits (never internal notes or SLA)" })
  detail(@PortalAccount() accountId: string, @Param("id", new ZodValidationPipe(uuidParam)) id: string): Promise<PortalTicketDetail> {
    return this.db.transaction((tx) => this.portal.detail(tx, this.portal.scope(accountId), id));
  }

  @Post("tickets")
  @CustomerData({ resource: "ticket", account: "portal", id: "result", label: "number", action: "cambio" })
  @ApiOperation({ summary: "Open a ticket from the portal (idempotent by clientRequestId)" })
  async create(
    @PortalAccount() accountId: string,
    @Body(new ZodValidationPipe(portalTicketBody)) body: PortalTicketBody,
    @CurrentUser() user: AuthUser | undefined,
    @Res({ passthrough: true }) res: ReplyHeaders,
  ): Promise<unknown> {
    return respond(res, await this.db.transaction((tx) => this.portal.create(tx, this.portal.scope(accountId), body, user)));
  }

  @Post("tickets/:id/messages")
  @CustomerData({ resource: "ticket", account: "portal", id: "param:id", action: "cambio" })
  @ApiOperation({ summary: "Customer reply on an open ticket; 409 ticket_closed once resolved" })
  async reply(
    @PortalAccount() accountId: string,
    @Param("id", new ZodValidationPipe(uuidParam)) id: string,
    @Body(new ZodValidationPipe(portalMessageBody)) body: PortalMessageBody,
    @CurrentUser() user: AuthUser | undefined,
    @Res({ passthrough: true }) res: ReplyHeaders,
  ): Promise<unknown> {
    return respond(res, await this.db.transaction((tx) => this.portal.reply(tx, this.portal.scope(accountId), id, body, user)));
  }

  @Get("equipment")
  @CustomerData({ resource: "equipos", account: "portal" })
  @ApiOperation({ summary: "The account's equipment (manual + RMM-synced, retired excluded)" })
  equipment(@PortalAccount() accountId: string): Promise<PortalEquipmentItem[]> {
    return this.db.transaction((tx) => this.portal.equipment(tx, this.portal.scope(accountId)));
  }
}
