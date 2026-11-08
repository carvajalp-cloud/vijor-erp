import { Body, Controller, Get, Inject, Param, Post, StreamableFile } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { AccessRecorder, type AuthUser, CurrentUser, CustomerData, PortalAccount, ZodValidationPipe } from "@vijor/service-kit";

import { type PortalPdf, PortalService } from "../application/portal.service.js";

import { emptyBody, orEmpty, uuidParam } from "./dto.js";

/** Portal PDFs download (F3: `content-disposition: attachment; filename=<number>.pdf`). */
function attachment(pdf: PortalPdf): StreamableFile {
  return new StreamableFile(pdf.buffer, { type: "application/pdf", disposition: `attachment; filename="${pdf.number}.pdf"`, length: pdf.buffer.length });
}

/**
 * Customer portal API of facturacion (CONTRACT §5.3, F3, D3/D4/D7). The account comes only from the token
 * (`@PortalAccount()`: role cliente + accountId, no staff role, `azp portal`; anything else → 403 `solo_clientes`);
 * an id of another account answers 404. Reads are recorded in the access log (`facturacion.consulta.registrada`).
 */
@ApiTags("facturacion · portal")
@Controller("portal")
export class PortalController {
  constructor(
    @Inject(PortalService) private readonly portal: PortalService,
    @Inject(AccessRecorder) private readonly recorder: AccessRecorder,
  ) {}

  @Get("invoices")
  @CustomerData({ resource: "facturas", account: "portal" })
  @ApiOperation({ summary: "The signed-in customer's invoices (emitida, pagada, acreditada) and emitted credit notes" })
  invoices(@PortalAccount() accountId: string) {
    return this.portal.invoices(accountId);
  }

  @Get("invoices/:id/pdf")
  @ApiOperation({ summary: "Download one invoice PDF of the account (404 otherwise)" })
  async invoicePdf(@PortalAccount() accountId: string, @Param("id", new ZodValidationPipe(uuidParam)) id: string, @CurrentUser() user: AuthUser | undefined): Promise<StreamableFile> {
    const pdf = await this.portal.invoicePdf(accountId, id);
    await this.recorder.record(user, { accountId, resource: "factura", resourceId: id, resourceLabel: pdf.number, action: "descarga" });
    return attachment(pdf);
  }

  @Get("credit-notes/:id/pdf")
  @ApiOperation({ summary: "Download one credit-note PDF of the account (404 otherwise)" })
  async creditNotePdf(@PortalAccount() accountId: string, @Param("id", new ZodValidationPipe(uuidParam)) id: string, @CurrentUser() user: AuthUser | undefined): Promise<StreamableFile> {
    const pdf = await this.portal.creditNotePdf(accountId, id);
    await this.recorder.record(user, { accountId, resource: "nota_credito", resourceId: id, resourceLabel: pdf.number, action: "descarga" });
    return attachment(pdf);
  }

  @Get("billing")
  @CustomerData({ resource: "medio_pago", account: "portal" })
  @ApiOperation({ summary: "Payment method, balance due, overdue, suspension and the open setup link" })
  billing(@PortalAccount() accountId: string) {
    return this.portal.billing(accountId);
  }

  @Post("payment-setups")
  @CustomerData({ resource: "medio_pago", account: "portal", action: "cambio" })
  @ApiOperation({ summary: "Reuse or create the link to register a payment method (no medio_pago.solicitado)" })
  paymentSetup(@PortalAccount() accountId: string, @Body(new ZodValidationPipe(orEmpty(emptyBody))) _body: unknown, @CurrentUser() user: AuthUser | undefined) {
    // PortalAccount guarantees a user; `sub` is the portal user (§19 minor 16)
    return this.portal.paymentSetup(accountId, user?.sub ?? "cliente");
  }
}
