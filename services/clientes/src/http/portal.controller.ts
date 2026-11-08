import { Body, Controller, Get, HttpCode, Inject, Param, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { AuditRedact, type AuthUser, CurrentUser, CustomerData, PortalAccount, ZodValidationPipe } from "@vijor/service-kit";
import { z } from "zod";

import { M365Service, type Requester } from "../application/m365.service.js";
import { PortalService } from "../application/portal.service.js";

import { altaBody, bajaBody } from "./m365.controller.js";

const uuid = z.string().uuid();

const requesterOf = (user: AuthUser | undefined): Requester => ({
  kind: "cliente",
  sub: user?.sub ?? "desconocido",
  ...(user?.name ? { name: user.name } : {}),
  ...(user?.email ? { email: user.email } : {}),
  app: "portal",
});

/**
 * Customer portal endpoints of clientes (CONTRACT §5.1, D3/D4). The account comes only from the token
 * (`@PortalAccount()`: role cliente + accountId, no staff role, azp portal); anything else → 403 solo_clientes.
 * Reads are recorded in the access log; the two M365 POSTs are logged once through their event (`m365:<changeId>`, §19 M4).
 * Request and response bodies are never logged (temporary passwords).
 */
@ApiTags("portal")
@ApiBearerAuth()
@Controller("portal")
export class PortalController {
  constructor(
    @Inject(PortalService) private readonly portal: PortalService,
    @Inject(M365Service) private readonly m365: M365Service,
  ) {}

  @Get("me")
  @CustomerData({ resource: "cuenta", account: "portal" })
  @ApiOperation({ summary: "The signed-in customer's account: company, sites, contracts and whether Microsoft 365 is linked" })
  me(@PortalAccount() accountId: string) {
    return this.portal.me(accountId);
  }

  @Get("m365")
  @CustomerData({ resource: "microsoft_365", account: "portal" })
  @ApiOperation({ summary: "Microsoft 365 of the account: users, licences, counts and the last 30 changes (never a password)" })
  m365View(@PortalAccount() accountId: string) {
    return this.m365.view(accountId, "portal");
  }

  @Post("m365/users")
  @AuditRedact("temporaryPassword")
  @ApiOperation({ summary: "Alta of a Microsoft 365 user (temporary password returned once, only in this answer); a Graph refusal answers 201 with status fallido" })
  alta(@PortalAccount() accountId: string, @Body(new ZodValidationPipe(altaBody)) body: z.infer<typeof altaBody>, @CurrentUser() user: AuthUser | undefined) {
    return this.m365.alta(accountId, body, requesterOf(user));
  }

  @Post("m365/users/:id/disable")
  @HttpCode(200)
  @ApiOperation({ summary: "Baja of a Microsoft 365 user: block sign-in, revoke sessions, free the licence (never deletes)" })
  baja(
    @PortalAccount() accountId: string,
    @Param("id", new ZodValidationPipe(uuid)) id: string,
    @Body(new ZodValidationPipe(bajaBody)) body: z.infer<typeof bajaBody>,
    @CurrentUser() user: AuthUser | undefined,
  ) {
    return this.m365.baja(accountId, id, body.clientRequestId, requesterOf(user));
  }
}
