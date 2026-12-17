import { HttpCode, Body, Controller, Get, Inject, Param, Patch, Post, Put, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { type AuthUser, CurrentUser, Roles, ZodValidationPipe } from "@vijor/service-kit";

import { CatalogRmService } from "../application/catalog-rm.service.js";
import { ContractsService } from "../application/contracts.service.js";
import { LeadsService } from "../application/leads.service.js";
import { PipelineService } from "../application/pipeline.service.js";
import { ProspectingService } from "../application/prospecting.service.js";
import { QuotesService } from "../application/quotes.service.js";
import { quoteSplit } from "../domain/quote.js";

import {
  type AllowEmailOtpBody,
  allowEmailOtpBody,
  listLeadsQuery,
  type ListLeadsQuery,
  type ListQuotesQuery,
  listQuotesQuery,
  type ManualLeadBody,
  manualLeadBody,
  noteBody,
  type QuoteRequestBody,
  quoteRequestBody,
  type UpdateLeadBody,
  updateLeadBody,
  uuidParam,
} from "./dto.js";

/** Internal API for the ERP (roles admin, ventas): pipeline, quotes, contracts. */
@ApiTags("ventas · ERP")
@ApiBearerAuth()
@Controller()
export class SalesController {
  constructor(
    @Inject(LeadsService) private readonly leads: LeadsService,
    @Inject(PipelineService) private readonly pipeline: PipelineService,
    @Inject(QuotesService) private readonly quotes: QuotesService,
    @Inject(ContractsService) private readonly contracts: ContractsService,
    @Inject(CatalogRmService) private readonly catalog: CatalogRmService,
    @Inject(ProspectingService) private readonly prospecting: ProspectingService,
  ) {}

  // leads
  @Roles("admin", "ventas")
  @Get("leads")
  list(@Query(new ZodValidationPipe(listLeadsQuery)) q: ListLeadsQuery, @CurrentUser() user: AuthUser | undefined) {
    return this.prospecting.listLeads(q, user);
  }

  @Roles("admin", "ventas")
  @Get("leads/:id")
  get(@Param("id", new ZodValidationPipe(uuidParam)) id: string) {
    return this.leads.getLead(id);
  }

  @Roles("admin", "ventas")
  @Post("leads/manual")
  @ApiOperation({ summary: "A lead that arrived by phone, email or in person (POST /leads is the public form)" })
  createManual(@Body(new ZodValidationPipe(manualLeadBody)) body: ManualLeadBody, @CurrentUser() user: AuthUser | undefined) {
    return this.pipeline.createManual(body, user);
  }

  @Roles("admin", "ventas")
  @Patch("leads/:id")
  @ApiOperation({ summary: "Pipeline move (stage, owner, lost reason) or contact data" })
  update(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Body(new ZodValidationPipe(updateLeadBody)) body: UpdateLeadBody, @CurrentUser() user: AuthUser | undefined) {
    return this.pipeline.update(id, body, user);
  }

  @Roles("admin", "ventas")
  @Post("leads/:id/notes")
  note(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Body(new ZodValidationPipe(noteBody)) body: { text: string }, @CurrentUser() user: AuthUser | undefined) {
    return this.pipeline.addNote(id, body.text, user);
  }

  // quotes
  @Roles("admin", "ventas")
  @Get("catalog")
  @ApiOperation({ summary: "Plans, add-ons, promotion and combo rule as ventas sees them (read models) — for the quote form" })
  async catalogSnapshot() {
    const [plans, addons, promo, combo] = await Promise.all([this.catalog.plans(), this.catalog.addons(), this.catalog.installationPromo(), this.catalog.comboRule()]);
    return { plans, addons, installationPromo: promo ?? null, comboRule: combo ?? null };
  }

  @Roles("admin", "ventas")
  @Post("quotes/preview")
  @ApiOperation({ summary: "Price a request without saving it" })
  async preview(@Body(new ZodValidationPipe(quoteRequestBody)) body: QuoteRequestBody) {
    const { totals } = await this.quotes.price(body);
    // A3: the ERP shows the one-time and the monthly subtotals apart
    return { ...totals, split: quoteSplit(totals) };
  }

  @Roles("admin", "ventas")
  @Post("leads/:id/quotes")
  createQuote(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Body(new ZodValidationPipe(quoteRequestBody)) body: QuoteRequestBody, @CurrentUser() user: AuthUser | undefined) {
    return this.quotes.create(id, body, user);
  }

  @Roles("admin", "ventas")
  @Get("quotes")
  @ApiOperation({ summary: "Quotes, filtered by lead, kind (plan | visita_extra) or mesa visit" })
  listQuotes(@Query(new ZodValidationPipe(listQuotesQuery)) q: ListQuotesQuery) {
    return this.quotes.list(q);
  }

  @Roles("admin", "ventas")
  @Get("quotes/:id")
  getQuote(@Param("id", new ZodValidationPipe(uuidParam)) id: string) {
    return this.quotes.get(id);
  }

  @Roles("admin", "ventas")
  @Put("quotes/:id")
  @ApiOperation({ summary: "Modify a draft or sent plan quote in place (same number and link; a sent one gets a new PDF)" })
  updateQuote(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Body(new ZodValidationPipe(quoteRequestBody)) body: QuoteRequestBody, @CurrentUser() user: AuthUser | undefined) {
    return this.quotes.update(id, body, user);
  }

  @Roles("admin", "ventas")
  @Post("quotes/:id/send")
  @ApiOperation({ summary: "Render the PDF and send the quote (notificaciones delivers the link)" })
  sendQuote(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @CurrentUser() user: AuthUser | undefined) {
    return this.quotes.send(id, user);
  }

  @Roles("admin", "ventas")
  @Post("quotes/:id/void")
  @HttpCode(200)
  @ApiOperation({ summary: "Void a draft or sent quote made by mistake (the number stays)" })
  voidQuote(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @CurrentUser() user: AuthUser | undefined) {
    return this.quotes.voidQuote(id, user);
  }

  // contracts
  @Roles("admin", "ventas")
  @Get("contracts")
  listContracts() {
    return this.contracts.list();
  }

  @Roles("admin", "ventas")
  @Get("contracts/:id")
  getContract(@Param("id", new ZodValidationPipe(uuidParam)) id: string) {
    return this.contracts.get(id);
  }

  @Roles("admin", "ventas")
  @Post("contracts/:id/resend")
  resend(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @CurrentUser() user: AuthUser | undefined) {
    return this.contracts.resend(id, user);
  }

  @Roles("admin")
  @Post("contracts/:id/allow-email-otp")
  @ApiOperation({ summary: "A1: allow the e-mail signing code for this one contract, with a written reason (audited)" })
  allowEmailOtp(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Body(new ZodValidationPipe(allowEmailOtpBody)) body: AllowEmailOtpBody, @CurrentUser() user: AuthUser | undefined) {
    return this.contracts.allowEmailOtp(id, body, user);
  }
}
