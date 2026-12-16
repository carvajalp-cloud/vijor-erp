import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req, Res, StreamableFile } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { AccessRecorder, type AuthUser, CurrentUser, CustomerData, DB, ENV, Roles, ZodValidationPipe } from "@vijor/service-kit";
import { eq } from "drizzle-orm";

import type { MesaEnv } from "../app.module.js";
import { type MesaDb, fail } from "../application/support.js";
import { VisitFormService } from "../application/visit-form.service.js";
import { PHOTO_TYPES, VisitsService } from "../application/visits.service.js";
import { quotaPeriod } from "../domain/quota.js";
import * as schema from "../infrastructure/db/index.js";
import { readRawBody } from "../infrastructure/raw-body.js";

import {
  type CancelVisitBody,
  type CheckinBody,
  type CheckoutBody,
  type NoShowBody,
  type PhotoQuery,
  type QuotaQuery,
  type VisitNoteBody,
  cancelVisitBody,
  checkinBody,
  checkoutBody,
  noShowBody,
  orEmpty,
  photoQuery,
  quotaQuery,
  uuidParam,
  visitNoteBody,
} from "./dto.js";
import { type RawRequest, type ReplyHeaders, header, respond } from "./support.js";
import type { QuotaView, VisitView } from "./views.js";

/**
 * Technician commands on a visit (CONTRACT §4.3, F5): R1 + ownership, `clientEventId` ledger
 * (a replay answers the stored body with `Idempotent-Replayed: true`), raw photo uploads.
 */
@ApiTags("mesa · visitas")
@ApiBearerAuth()
@Controller()
export class VisitsController {
  constructor(
    @Inject(DB) private readonly db: MesaDb,
    @Inject(VisitsService) private readonly visits: VisitsService,
    @Inject(VisitFormService) private readonly forms: VisitFormService,
    @Inject(ENV) private readonly env: MesaEnv,
    @Inject(AccessRecorder) private readonly access: AccessRecorder,
  ) {}

  @Roles("admin", "coordinador", "tecnico")
  @Get("visits/:id")
  @CustomerData({ resource: "visita", account: "result", id: "param:id" })
  get(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @CurrentUser() user: AuthUser | undefined): Promise<VisitView> {
    return this.db.transaction((tx) => this.visits.get(tx, id, user));
  }

  @Roles("admin", "coordinador", "tecnico")
  @Post("visits/:id/checkin")
  @HttpCode(200)
  @ApiOperation({ summary: "Arrival (device time corrected with the send offset, N4)" })
  async checkin(
    @Param("id", new ZodValidationPipe(uuidParam)) id: string,
    @Body(new ZodValidationPipe(checkinBody)) body: CheckinBody,
    @CurrentUser() user: AuthUser | undefined,
    @Res({ passthrough: true }) res: ReplyHeaders,
  ): Promise<unknown> {
    return respond(res, await this.db.transaction((tx) => this.visits.checkin(tx, id, body, user)));
  }

  @Roles("admin", "coordinador", "tecnico")
  @Post("visits/:id/depart")
  @HttpCode(200)
  @ApiOperation({ summary: "O12: the technician is on the way (the customer gets a WhatsApp)" })
  async depart(
    @Param("id", new ZodValidationPipe(uuidParam)) id: string,
    @Body(new ZodValidationPipe(checkinBody)) body: CheckinBody,
    @CurrentUser() user: AuthUser | undefined,
    @Res({ passthrough: true }) res: ReplyHeaders,
  ): Promise<unknown> {
    return respond(res, await this.db.transaction((tx) => this.visits.depart(tx, id, body, user)));
  }

  @Roles("admin", "coordinador", "tecnico")
  @Post("visits/:id/checkout")
  @HttpCode(200)
  @ApiOperation({ summary: "Departure: quota recomputed, an early check-out frees the slot (N32)" })
  async checkout(
    @Param("id", new ZodValidationPipe(uuidParam)) id: string,
    @Body(new ZodValidationPipe(checkoutBody)) body: CheckoutBody,
    @CurrentUser() user: AuthUser | undefined,
    @Res({ passthrough: true }) res: ReplyHeaders,
  ): Promise<unknown> {
    return respond(res, await this.db.transaction((tx) => this.visits.checkout(tx, id, body, user)));
  }

  @Roles("admin", "coordinador", "tecnico")
  @Post("visits/:id/no-show")
  @HttpCode(200)
  async noShow(
    @Param("id", new ZodValidationPipe(uuidParam)) id: string,
    @Body(new ZodValidationPipe(noShowBody)) body: NoShowBody,
    @CurrentUser() user: AuthUser | undefined,
    @Res({ passthrough: true }) res: ReplyHeaders,
  ): Promise<unknown> {
    return respond(res, await this.db.transaction((tx) => this.visits.noShow(tx, id, body, user)));
  }

  @Roles("admin", "coordinador", "tecnico")
  @Post("visits/:id/notes")
  @HttpCode(200)
  async note(
    @Param("id", new ZodValidationPipe(uuidParam)) id: string,
    @Body(new ZodValidationPipe(visitNoteBody)) body: VisitNoteBody,
    @CurrentUser() user: AuthUser | undefined,
    @Res({ passthrough: true }) res: ReplyHeaders,
  ): Promise<unknown> {
    return respond(res, await this.db.transaction((tx) => this.visits.note(tx, id, body, user)));
  }

  @Roles("admin", "coordinador", "tecnico")
  @Post("visits/:id/photos")
  @ApiOperation({ summary: "Raw image/jpeg|png|webp body (≤ MESA_PHOTO_MAX_BYTES) → Garage bucket fotos" })
  async photo(
    @Param("id", new ZodValidationPipe(uuidParam)) id: string,
    @Query(new ZodValidationPipe(photoQuery)) q: PhotoQuery,
    @Req() req: RawRequest,
    @CurrentUser() user: AuthUser | undefined,
    @Res({ passthrough: true }) res: ReplyHeaders,
  ): Promise<unknown> {
    const contentType = (header(req, "content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    const ext = PHOTO_TYPES[contentType];
    if (!ext) throw fail.unsupported();
    const max = this.env.MESA_PHOTO_MAX_BYTES;
    const declared = Number(header(req, "content-length") ?? "0");
    if (Number.isFinite(declared) && declared > max) throw fail.tooLarge(`máximo ${Math.max(1, Math.round(max / 1_048_576))} MB`);
    if (!this.visits.storageConfigured) throw fail.unavailable();
    const bytes = await readRawBody(req, max);
    if (bytes.length === 0) throw fail.unsupported("La foto llegó vacía");
    const input = { clientEventId: q.clientEventId, ...(q.at ? { at: q.at } : {}), contentType, ext, body: bytes };
    return respond(res, await this.db.transaction((tx) => this.visits.photo(tx, id, input, user)));
  }

  @Roles("admin", "coordinador", "tecnico")
  @Get("visits/:id/photos/:photoId")
  async photoFile(
    @Param("id", new ZodValidationPipe(uuidParam)) id: string,
    @Param("photoId", new ZodValidationPipe(uuidParam)) photoId: string,
    @Res({ passthrough: true }) res: ReplyHeaders,
    @CurrentUser() user: AuthUser | undefined,
  ): Promise<StreamableFile> {
    const file = await this.db.transaction((tx) => this.visits.photoFile(tx, id, photoId));
    // Phase 5 (§5.2): a photo download is an access to the visit's account (streams are recorded by hand).
    const [visit] = await this.db.select({ accountId: schema.visits.accountId }).from(schema.visits).where(eq(schema.visits.id, id));
    if (visit?.accountId) void this.access.record(user, { accountId: visit.accountId, resource: "visita", resourceId: id, action: "descarga" });
    res.setHeader("cache-control", "private, max-age=300");
    return new StreamableFile(file.body, { type: file.contentType, length: file.body.length });
  }

  @Roles("admin", "coordinador", "tecnico")
  @Get("visits/:id/form")
  @ApiOperation({ summary: "O4: the signed service form (PDF) of a finished visit; 404 until it is rendered" })
  async form(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Res({ passthrough: true }) res: ReplyHeaders): Promise<StreamableFile> {
    const file = await this.forms.file(id);
    if (!file) throw fail.notFound("form_not_ready");
    res.setHeader("content-disposition", `inline; filename="${file.filename}"`);
    res.setHeader("cache-control", "private, max-age=60");
    return new StreamableFile(file.body, { type: "application/pdf", length: file.body.length });
  }

  @Roles("admin", "coordinador")
  @Post("visits/:id/cancel")
  @HttpCode(200)
  @ApiOperation({ summary: "Cancel a support or preventive visit (the slot is offered again; the body {reason?} may be omitted); pre-sale visits are cancelled from ventas" })
  cancel(
    @Param("id", new ZodValidationPipe(uuidParam)) id: string,
    @Body(new ZodValidationPipe(orEmpty(cancelVisitBody))) body: CancelVisitBody,
    @CurrentUser() user: AuthUser | undefined,
  ): Promise<VisitView> {
    return this.db.transaction((tx) => this.visits.cancel(tx, id, body.reason, user));
  }

  @Roles("admin", "coordinador", "tecnico", "ventas", "contador")
  @Get("accounts/:id/visit-quota")
  @CustomerData({ resource: "visitas", account: "param:id" })
  @ApiOperation({ summary: "Included visits of a Panamá month (default: the current one)" })
  quota(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Query(new ZodValidationPipe(quotaQuery)) q: QuotaQuery): Promise<QuotaView> {
    const now = new Date();
    return this.db.transaction((tx) => this.visits.quotaOf(tx, id, q.period ?? quotaPeriod(now), now));
  }
}
