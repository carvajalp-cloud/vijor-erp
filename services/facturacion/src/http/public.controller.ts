import { Body, Controller, Get, Headers, HttpCode, Inject, Ip, Param, Post, Query, StreamableFile } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { DB, Public, ZodValidationPipe } from "@vijor/service-kit";
import { and, eq } from "drizzle-orm";

import { MethodsService } from "../application/methods.service.js";
import { PacService } from "../application/pac.service.js";
import { PaymentsService } from "../application/payments.service.js";
import { type FactDb, fail } from "../application/support.js";
import { ViewsService } from "../application/views.js";
import * as schema from "../infrastructure/db/index.js";

import { pdfFile } from "./billing.controller.js";
import { payBody, setupStartBody, uuidParam } from "./dto.js";

/**
 * The customer's tokenized pages (F10), called by apps/web's route handlers: the 48-hex token is compared in
 * constant time and a mismatch is a 404 (never "wrong token").
 */
@ApiTags("facturacion · público")
@Controller("public")
export class PublicController {
  constructor(
    @Inject(DB) private readonly db: FactDb,
    @Inject(ViewsService) private readonly views: ViewsService,
    @Inject(PaymentsService) private readonly payments: PaymentsService,
    @Inject(MethodsService) private readonly methods: MethodsService,
    @Inject(PacService) private readonly pac: PacService,
  ) {}

  @Public()
  @Get("invoices/:id")
  @ApiOperation({ summary: "Customer view of an invoice (token)" })
  async invoice(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Query("token") token: string | undefined) {
    const inv = await this.payments.loadPublicInvoice(this.db, id, token);
    return this.views.publicInvoice(inv);
  }

  @Public()
  @Get("invoices/:id/pdf")
  async invoicePdf(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Query("token") token: string | undefined): Promise<StreamableFile> {
    const inv = await this.payments.loadPublicInvoice(this.db, id, token);
    return pdfFile(await this.pac.pdfOf(inv.pdfKey), `${inv.number}.pdf`);
  }

  /** The credit note's PDF with its invoice's token (`?invoiceId=` is not needed: the note names its invoice). */
  @Public()
  @Get("credit-notes/:id/pdf")
  async creditNotePdf(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Query("token") token: string | undefined): Promise<StreamableFile> {
    const [cn] = await this.db.select().from(schema.creditNotes).where(and(eq(schema.creditNotes.id, id), eq(schema.creditNotes.status, "emitida")));
    if (!cn) throw fail.notFound("No encontramos esta nota de crédito.");
    await this.payments.loadPublicInvoice(this.db, cn.invoiceId, token);
    return pdfFile(await this.pac.pdfOf(cn.pdfKey), `${cn.number}.pdf`);
  }

  @Public()
  @Post("invoices/:id/pay")
  @HttpCode(200)
  @ApiOperation({ summary: "Pay now (Yappy or tarjeta): a provider session" })
  pay(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Query("token") token: string | undefined, @Body(new ZodValidationPipe(payBody)) body: { gateway: string }) {
    if (body.gateway !== "tarjeta" && body.gateway !== "yappy") throw fail.badRequest("pasarela_no_disponible");
    return this.payments.startPagePayment(id, token, body.gateway);
  }

  @Public()
  @Get("payment-setups/:id")
  setup(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Query("token") token: string | undefined) {
    return this.methods.publicView(id, token);
  }

  @Public()
  @Post("payment-setups/:id/start")
  @HttpCode(200)
  @ApiOperation({ summary: "Start the registration of an automatic method (tarjeta or ACH) with the customer's consent" })
  start(
    @Param("id", new ZodValidationPipe(uuidParam)) id: string,
    @Query("token") token: string | undefined,
    @Body(new ZodValidationPipe(setupStartBody)) body: { gateway: string; consent: boolean },
    @Ip() ip: string | undefined,
    @Headers("user-agent") userAgent: string | undefined,
  ) {
    return this.methods.start(id, token, body, { ip, userAgent });
  }
}
