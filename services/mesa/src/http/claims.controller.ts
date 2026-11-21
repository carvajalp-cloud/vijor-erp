import { Body, Controller, ForbiddenException, Get, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { type AuthUser, CurrentUser, DB, ENV, Public, Roles, ZodValidationPipe } from "@vijor/service-kit";
import { z } from "zod";

import type { MesaEnv } from "../app.module.js";
import { type ClaimView, ClaimsService } from "../application/claims.service.js";
import { type MesaDb, fail } from "../application/support.js";
import { CLAIM_CATEGORIES } from "../domain/claims.js";

import { uuidParam } from "./dto.js";

const registerBody = z.object({ category: z.enum(CLAIM_CATEGORIES).optional(), receivedAt: z.coerce.date().optional() }).strict();
const responseBody = z
  .object({ text: z.string().trim().min(3).max(4000).optional(), url: z.string().trim().url().max(500).optional(), respondedAt: z.coerce.date().optional() })
  .strict()
  .refine((b) => b.text !== undefined || b.url !== undefined, { path: ["text"], message: "Escribe la respuesta enviada o pega el enlace del documento" });
const asepBody = z.object({ note: z.string().trim().min(3).max(1000) }).strict();
const listQuery = z.object({ status: z.enum(["abiertos", "abierto", "respondido", "cerrado", "escalado_asep"]).optional(), limit: z.coerce.number().int().min(1).max(500).optional() }).strict();
const devEvaluateBody = z.object({ at: z.coerce.date() }).strict();

const DESK = ["admin", "coordinador"] as const;
const READ = ["admin", "coordinador", "tecnico", "ventas"] as const;

/**
 * A2 «Reclamos y derechos del usuario»: customer claims on tickets (ERP list with traffic light, «Marcar como reclamo»,
 * «Registrar respuesta escrita», ASEP escalation, closing). The clock and its notices live in `ClaimsService`.
 */
@ApiTags("mesa · reclamos")
@Controller()
export class ClaimsController {
  constructor(
    @Inject(DB) private readonly db: MesaDb,
    @Inject(ENV) private readonly env: MesaEnv,
    @Inject(ClaimsService) private readonly claims: ClaimsService,
  ) {}

  @Roles(...READ)
  @Get("claims")
  @ApiOperation({ summary: "Customer claims with their traffic light (en_plazo | por_vencer | vencido) and the open counters" })
  list(@Query(new ZodValidationPipe(listQuery)) q: z.infer<typeof listQuery>) {
    return this.claims.list(q);
  }

  @Roles(...READ)
  @Get("claims/counts")
  counts() {
    return this.claims.counts();
  }

  @Roles(...READ)
  @Get("tickets/:id/claim")
  get(@Param("id", new ZodValidationPipe(uuidParam)) id: string): Promise<ClaimView> {
    return this.claims.get(id);
  }

  @Roles(...DESK)
  @Post("tickets/:id/claim")
  @ApiOperation({ summary: "Mark a customer ticket as a claim: RC-YYYY-NNNN, written answer due in 10 Panamá business days (idempotent)" })
  register(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Body(new ZodValidationPipe(registerBody)) b: z.infer<typeof registerBody>, @CurrentUser() user: AuthUser | undefined): Promise<ClaimView> {
    return this.db.transaction((tx) => this.claims.register(tx, id, b, user));
  }

  @Roles(...DESK)
  @Post("tickets/:id/claim/response")
  @HttpCode(200)
  @ApiOperation({ summary: "Register the written answer sent to the customer (text and/or link): stops the clock" })
  respond(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Body(new ZodValidationPipe(responseBody)) b: z.infer<typeof responseBody>, @CurrentUser() user: AuthUser | undefined): Promise<ClaimView> {
    return this.db.transaction((tx) => this.claims.respond(tx, id, b, user));
  }

  @Roles(...DESK)
  @Post("tickets/:id/claim/asep")
  @HttpCode(200)
  @ApiOperation({ summary: "The customer went to the ASEP: the claim is kept as escalado_asep" })
  escalate(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Body(new ZodValidationPipe(asepBody)) b: z.infer<typeof asepBody>, @CurrentUser() user: AuthUser | undefined): Promise<ClaimView> {
    return this.db.transaction((tx) => this.claims.escalate(tx, id, b, user));
  }

  @Roles(...DESK)
  @Post("tickets/:id/claim/close")
  @HttpCode(200)
  close(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @CurrentUser() user: AuthUser | undefined): Promise<ClaimView> {
    return this.db.transaction((tx) => this.claims.close(tx, id, user));
  }

  /** Dev simulator (C8): evaluate one claim's clock as of `at`, notices marked simulated. Refused unless ENV_NAME is dev|test. */
  @Public()
  @Post("dev/claims/:id/evaluate")
  @HttpCode(200)
  async devEvaluate(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Body(new ZodValidationPipe(devEvaluateBody)) b: z.infer<typeof devEvaluateBody>) {
    if (this.env.ENV_NAME !== "dev" && this.env.ENV_NAME !== "test") throw new ForbiddenException({ message: "solo en desarrollo", errors: [{ path: "", code: "dev_only", message: "solo en desarrollo" }] });
    const r = await this.db.transaction((tx) => this.claims.evaluate(tx, id, b.at, { simulated: true }));
    if (!r) throw fail.notFound("claim_unknown");
    return r;
  }
}
