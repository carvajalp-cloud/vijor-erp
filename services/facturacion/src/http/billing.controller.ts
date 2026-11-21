import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Query, StreamableFile } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { AccessRecorder, type AuthUser, CurrentUser, CustomerData, DB, ENV, Public, Roles, ZodValidationPipe } from "@vijor/service-kit";
import { eq } from "drizzle-orm";

import { CarrierCreditsService } from "../application/carrier-credits.service.js";
import { DunningService } from "../application/dunning.service.js";
import { MethodsService } from "../application/methods.service.js";
import { PacService } from "../application/pac.service.js";
import { PaymentsService } from "../application/payments.service.js";
import { SlaService } from "../application/sla.service.js";
import { type FactDb, type FacturacionEnv, assertDev, fail, links } from "../application/support.js";
import { TerminationService } from "../application/termination.service.js";
import { ViewsService } from "../application/views.js";
import * as schema from "../infrastructure/db/index.js";

import {
  type DunningBody,
  type InvoicesQuery,
  type ManualPaymentBody,
  type NoticeEvidenceBody,
  type TerminationQuery,
  type CarrierCreditBody,
  type TerminationCalcBody,
  accountQuery,
  carrierCreditBody,
  terminationCalcBody,
  dunningBody,
  emptyBody,
  invoicesQuery,
  manualPaymentBody,
  noticeEvidenceBody,
  optionalAccountQuery,
  orEmpty,
  reactivateBody,
  terminationQuery,
  uuidParam,
} from "./dto.js";

/** RB = admin, contador, coordinador (read) · WB = admin, contador (write) · A = admin (`admin` always passes the kit's RolesGuard). */
const RB = ["contador", "coordinador"] as const;

export function pdfFile(buffer: Buffer, filename: string): StreamableFile {
  return new StreamableFile(buffer, { type: "application/pdf", disposition: `inline; filename="${filename}"`, length: buffer.length });
}

/** Staff API of facturacion (CONTRACT §7.1). */
@ApiTags("facturacion")
@Controller()
export class BillingController {
  constructor(
    @Inject(DB) private readonly db: FactDb,
    @Inject(ENV) private readonly env: FacturacionEnv,
    @Inject(ViewsService) private readonly views: ViewsService,
    @Inject(PaymentsService) private readonly payments: PaymentsService,
    @Inject(DunningService) private readonly dunning: DunningService,
    @Inject(PacService) private readonly pac: PacService,
    @Inject(MethodsService) private readonly methods: MethodsService,
    @Inject(TerminationService) private readonly termination: TerminationService,
    @Inject(CarrierCreditsService) private readonly carrierCredits: CarrierCreditsService,
    @Inject(SlaService) private readonly sla: SlaService,
    @Inject(AccessRecorder) private readonly recorder: AccessRecorder,
  ) {}

  @Public()
  @Get("status")
  @ApiOperation({ summary: "Modes, gateways, cutover and the informational combo rule" })
  status() {
    return this.views.status();
  }

  @Roles(...RB)
  @CustomerData({ resource: "facturas", account: "param:accountId" })
  @Get("accounts/:accountId/billing")
  account(@Param("accountId", new ZodValidationPipe(uuidParam)) accountId: string) {
    return this.views.accountBilling(accountId);
  }

  @Roles(...RB)
  @CustomerData({ resource: "facturas", account: "query:accountId" })
  @Get("invoices")
  list(@Query(new ZodValidationPipe(invoicesQuery)) q: InvoicesQuery) {
    return this.views.listInvoices(q);
  }

  @Roles(...RB)
  @CustomerData({ resource: "factura", account: "result", id: "result", label: "number" })
  @Get("invoices/:id")
  detail(@Param("id", new ZodValidationPipe(uuidParam)) id: string) {
    return this.views.invoiceDetail(id);
  }

  @Roles(...RB)
  @Get("invoices/:id/pdf")
  async pdf(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @CurrentUser() user: AuthUser | undefined): Promise<StreamableFile> {
    const [inv] = await this.db.select().from(schema.invoices).where(eq(schema.invoices.id, id));
    if (!inv) throw fail.notFound("No encontramos esa factura.");
    await this.recorder.record(user, { accountId: inv.accountId, resource: "factura", resourceId: inv.id, resourceLabel: inv.number, action: "descarga" });
    return pdfFile(await this.pac.pdfOf(inv.pdfKey), `${inv.number}.pdf`);
  }

  @Roles("contador")
  @Post("invoices/:id/charge")
  @HttpCode(202)
  charge(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Body(new ZodValidationPipe(orEmpty(emptyBody))) _body: unknown) {
    return this.payments.chargeNow(id);
  }

  @Roles("contador")
  @Post("invoices/:id/manual-payments")
  manualPayment(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Body(new ZodValidationPipe(manualPaymentBody)) body: ManualPaymentBody, @CurrentUser() user: AuthUser | undefined) {
    return this.payments.manualPayment(id, body, user);
  }

  @Roles("contador")
  @Post("invoices/:id/dunning/notice-evidence")
  @HttpCode(200)
  noticeEvidence(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Body(new ZodValidationPipe(noticeEvidenceBody)) body: NoticeEvidenceBody, @CurrentUser() user: AuthUser | undefined) {
    return this.dunning.noticeEvidence(id, body, user);
  }

  @Roles("contador")
  @Post("invoices/:id/pac/retry")
  @HttpCode(202)
  retry(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Body(new ZodValidationPipe(orEmpty(emptyBody))) _body: unknown) {
    return this.pac.retry(id);
  }

  @Roles("contador")
  @Put("invoices/:id/dunning")
  pause(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Body(new ZodValidationPipe(dunningBody)) body: DunningBody, @CurrentUser() user: AuthUser | undefined) {
    return this.dunning.setPaused(id, body.paused, body.reason, user);
  }

  @Roles(...RB)
  @CustomerData({ resource: "facturas", account: "query:accountId" })
  @Get("credit-notes")
  creditNotes(@Query(new ZodValidationPipe(optionalAccountQuery)) q: { accountId?: string | undefined }) {
    return this.views.creditNotes(q.accountId);
  }

  @Roles(...RB)
  @Get("credit-notes/:id/pdf")
  async creditNotePdf(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @CurrentUser() user: AuthUser | undefined): Promise<StreamableFile> {
    const [cn] = await this.db.select().from(schema.creditNotes).where(eq(schema.creditNotes.id, id));
    if (!cn) throw fail.notFound("No encontramos esa nota de crédito.");
    await this.recorder.record(user, { accountId: cn.accountId, resource: "nota_credito", resourceId: cn.id, resourceLabel: cn.number, action: "descarga" });
    return pdfFile(await this.pac.pdfOf(cn.pdfKey), `${cn.number}.pdf`);
  }

  @Roles("contador")
  @Post("accounts/:accountId/payment-setups")
  async createSetup(@Param("accountId", new ZodValidationPipe(uuidParam)) accountId: string, @Body(new ZodValidationPipe(orEmpty(emptyBody))) _body: unknown) {
    const s = await this.db.transaction(async (tx) => {
      await this.methods.customerOf(tx, accountId);
      return this.methods.ensureSetup(tx, accountId, "manual", new Date());
    });
    if (!s) throw fail.notFound();
    return { setupId: s.id, url: links.setup(this.env, s.id, s.publicToken).url, expiresAt: s.expiresAt.toISOString() };
  }

  @Roles("admin")
  @Delete("payment-methods/:id")
  async deactivate(@Param("id", new ZodValidationPipe(uuidParam)) id: string) {
    const mth = await this.methods.deactivate(id);
    return { id: mth.id, status: mth.status };
  }

  @Roles("admin")
  @Post("accounts/:accountId/reactivate")
  @HttpCode(200)
  reactivate(@Param("accountId", new ZodValidationPipe(uuidParam)) accountId: string, @Body(new ZodValidationPipe(reactivateBody)) body: { reason: string }, @CurrentUser() user: AuthUser | undefined) {
    return this.dunning.manualReactivate(accountId, body.reason, user);
  }

  @Roles(...RB)
  @Get("contracts/:contractId/termination-preview")
  preview(@Param("contractId", new ZodValidationPipe(uuidParam)) contractId: string, @Query(new ZodValidationPipe(terminationQuery)) q: TerminationQuery) {
    if (q.at === undefined) return this.termination.preview(contractId, q.exit, q.effectiveDate);
    // the simulated instant is a dev simulator input: refused outside dev|test
    assertDev(this.env);
    return this.termination.preview(contractId, q.exit, q.effectiveDate, new Date(q.at));
  }

  /** A2 «Calcular terminación anticipada»: the breakdown with the carrier penalties the person entered (read-only). */
  @Roles(...RB)
  @Post("contracts/:contractId/termination-calc")
  @HttpCode(200)
  @ApiOperation({ summary: "A2: early-termination breakdown (installation clause + per resold site: lesser of fees left and carrier penalty, + unamortized link installation). Writes nothing." })
  calc(@Param("contractId", new ZodValidationPipe(uuidParam)) contractId: string, @Body(new ZodValidationPipe(terminationCalcBody)) b: TerminationCalcBody) {
    if (b.at === undefined) return this.termination.preview(contractId, b.exit, b.effectiveDate, new Date(), b.sites);
    assertDev(this.env);
    return this.termination.preview(contractId, b.exit, b.effectiveDate, new Date(b.at), b.sites);
  }

  /** A2 «Confirmar»: keeps what the person entered; billed when the cancellation (clientes) ends the link's service. */
  @Roles("contador", "coordinador")
  @Put("contracts/:contractId/termination-inputs")
  @ApiOperation({ summary: "A2: save the carrier penalties (with receipt), link installation costs and 3+ carrier failures per resold site; refused while a charged site lacks its penalty" })
  saveInputs(@Param("contractId", new ZodValidationPipe(uuidParam)) contractId: string, @Body(new ZodValidationPipe(terminationCalcBody)) b: TerminationCalcBody, @CurrentUser() user: AuthUser | undefined) {
    if (b.at !== undefined) assertDev(this.env);
    return this.termination.saveInputs(contractId, { exit: b.exit, effectiveDate: b.effectiveDate, sites: b.sites }, user, b.at ? new Date(b.at) : new Date());
  }

  @Roles(...RB)
  @Get("contracts/:contractId/termination-inputs")
  termInputs(@Param("contractId", new ZodValidationPipe(uuidParam)) contractId: string) {
    return this.termination.inputsOf(contractId);
  }

  /** A2 «Créditos del operador»: applied on the account's next invoice, at most the site's monthly link fee. */
  @Roles("contador")
  @Post("accounts/:accountId/carrier-credits")
  @ApiOperation({ summary: "A2: register a credit the carrier recognized for a site's link failures (applied on the next invoice as a negative line)" })
  addCarrierCredit(@Param("accountId", new ZodValidationPipe(uuidParam)) accountId: string, @Body(new ZodValidationPipe(carrierCreditBody)) b: CarrierCreditBody, @CurrentUser() user: AuthUser | undefined) {
    return this.carrierCredits.register(accountId, b, user);
  }

  @Roles(...RB)
  @Get("accounts/:accountId/carrier-credits")
  listCarrierCredits(@Param("accountId", new ZodValidationPipe(uuidParam)) accountId: string) {
    return this.carrierCredits.list(accountId);
  }

  @Roles(...RB)
  @CustomerData({ resource: "sla", account: "query:accountId" })
  @Get("sla-breaches")
  breaches(@Query(new ZodValidationPipe(accountQuery)) q: { accountId: string }) {
    return this.sla.ledger(this.db, q.accountId);
  }
}
