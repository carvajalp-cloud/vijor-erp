import { Body, Controller, ForbiddenException, Get, HttpCode, Inject, Param, Post, Put, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { AuditRedact, type AuthUser, type BaseEnv, CurrentUser, CustomerData, ENV, Public, Roles, ZodValidationPipe } from "@vijor/service-kit";
import { z } from "zod";

import { M365Service, type Requester } from "../application/m365.service.js";

const uuid = z.string().uuid();
const ALIAS = /^[a-z0-9]([a-z0-9._-]{0,62}[a-z0-9])?$/;
const HOSTNAME = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** `POST …/m365/users` (CONTRACT §5.1); the alias never contains `..` (§19 minor 1). */
export const altaBody = z
  .object({
    clientRequestId: uuid,
    firstName: z.string().trim().min(1).max(60),
    lastName: z.string().trim().min(1).max(60),
    alias: z
      .string()
      .regex(ALIAS)
      .refine((a) => !a.includes(".."), { message: "alias must not contain .." }),
  })
  .strict();
export const bajaBody = z.object({ clientRequestId: uuid }).strict();
const linkBody = z
  .object({
    msTenantId: uuid,
    domain: z.string().trim().toLowerCase().regex(HOSTNAME),
    defaultSkuId: uuid,
    portalChangesEnabled: z.boolean(),
  })
  .strict();
const protectedBody = z.object({ upns: z.array(z.string().trim().toLowerCase().email().max(200)).max(50) }).strict();
const skusQuery = z.object({ msTenantId: uuid }).strict();
const devSyncBody = z.object({ accountId: uuid }).strict();

const staffRequester = (user: AuthUser | undefined): Requester => ({
  kind: "staff",
  sub: user?.sub ?? "system",
  ...(user?.name ? { name: user.name } : {}),
  app: "erp",
});

/**
 * Staff side of Microsoft 365 (CONTRACT F4.1, F4.4b, §5.1): link the customer's directory, protected users,
 * reconciliation and the staff alta/baja (the protected rule applies, the self rule does not).
 */
@ApiTags("microsoft-365")
@ApiBearerAuth()
@Controller()
export class M365Controller {
  constructor(
    @Inject(M365Service) private readonly m365: M365Service,
    @Inject(ENV) private readonly env: BaseEnv,
  ) {}

  @Roles("admin", "coordinador", "ventas", "contador", "tecnico")
  @Get("accounts/:id/m365")
  @CustomerData({ resource: "microsoft_365", account: "param:id" })
  @ApiOperation({ summary: "Microsoft 365 of the account (staff view: directory id, sync state, protected users)" })
  view(@Param("id", new ZodValidationPipe(uuid)) id: string) {
    return this.m365.view(id, "staff");
  }

  @Roles("admin", "coordinador")
  @Put("accounts/:id/m365")
  @ApiOperation({ summary: "Link the customer's Microsoft 365 directory (the default SKU must exist in it) and run a first sync" })
  link(@Param("id", new ZodValidationPipe(uuid)) id: string, @Body(new ZodValidationPipe(linkBody)) body: z.infer<typeof linkBody>, @CurrentUser() user: AuthUser | undefined) {
    return this.m365.link(id, body, user?.sub ?? "system");
  }

  @Roles("admin", "coordinador")
  @Get("accounts/:id/m365/skus")
  @ApiOperation({ summary: "Subscribed SKUs of a Microsoft 365 directory (for the link form)" })
  skus(@Param("id", new ZodValidationPipe(uuid)) id: string, @Query(new ZodValidationPipe(skusQuery)) q: z.infer<typeof skusQuery>) {
    return this.m365.skus(id, q.msTenantId);
  }

  @Roles("admin", "coordinador")
  @Post("accounts/:id/m365/sync")
  @HttpCode(200)
  @ApiOperation({ summary: "Reconcile the mirror and the counts with Microsoft 365 now (errors go to lastSyncError)" })
  async sync(@Param("id", new ZodValidationPipe(uuid)) id: string) {
    await this.m365.sync(id);
    return this.m365.view(id, "staff");
  }

  @Roles("admin", "coordinador")
  @Put("accounts/:id/m365/protected")
  @ApiOperation({ summary: "UPNs the portal can never disable (staff list, §19 M8)" })
  protectedUpns(@Param("id", new ZodValidationPipe(uuid)) id: string, @Body(new ZodValidationPipe(protectedBody)) body: z.infer<typeof protectedBody>, @CurrentUser() user: AuthUser | undefined) {
    return this.m365.setProtected(id, body.upns, user?.sub ?? "system");
  }

  @Roles("admin", "coordinador")
  @Post("accounts/:id/m365/users")
  @AuditRedact("temporaryPassword")
  @ApiOperation({ summary: "Staff alta of a Microsoft 365 user (same rules and answer as the portal's)" })
  alta(@Param("id", new ZodValidationPipe(uuid)) id: string, @Body(new ZodValidationPipe(altaBody)) body: z.infer<typeof altaBody>, @CurrentUser() user: AuthUser | undefined) {
    return this.m365.alta(id, body, staffRequester(user));
  }

  @Roles("admin", "coordinador")
  @Post("accounts/:id/m365/users/:userId/disable")
  @HttpCode(200)
  @ApiOperation({ summary: "Staff baja of a Microsoft 365 user (protected users refused; finishes a failed portal change)" })
  baja(
    @Param("id", new ZodValidationPipe(uuid)) id: string,
    @Param("userId", new ZodValidationPipe(uuid)) userId: string,
    @Body(new ZodValidationPipe(bajaBody)) body: z.infer<typeof bajaBody>,
    @CurrentUser() user: AuthUser | undefined,
  ) {
    return this.m365.baja(id, userId, body.clientRequestId, staffRequester(user));
  }

  @Public()
  @Post("dev/m365/sync")
  @HttpCode(200)
  @ApiOperation({ summary: "Dev/test only: reconcile one account's Microsoft 365 now" })
  async devSync(@Body(new ZodValidationPipe(devSyncBody)) body: z.infer<typeof devSyncBody>) {
    this.devOnly();
    const ok = await this.m365.sync(body.accountId);
    return { ok };
  }

  private devOnly(): void {
    if (this.env.ENV_NAME !== "dev" && this.env.ENV_NAME !== "test") {
      throw new ForbiddenException({ message: "solo en desarrollo", errors: [{ path: "", code: "dev_only", message: "solo en desarrollo" }] });
    }
  }
}
