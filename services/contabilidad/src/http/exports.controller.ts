import { Controller, Get, Inject, Query, Res } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { type AuthUser, CurrentUser, Roles } from "@vijor/service-kit";

import { type CsvSink, type ExportSpec, ExportsService } from "../application/exports.service.js";
import { actorOf } from "../application/support.js";

import { type LedgerQuery, type RangeQuery, type ReceivablesQuery, SpanishZodPipe, ledgerQuery, rangeQuery, receivablesQuery } from "./dto.js";

/**
 * Accountant exports (D13, §10): CSV generated on demand and streamed (`text/csv; charset=utf-8`, attachment, file names
 * per §10). Validation and the provisional decision happen before the first byte; each download writes `export_log`.
 */
@ApiTags("contabilidad · exportación")
@Controller("exports")
export class ExportsController {
  constructor(@Inject(ExportsService) private readonly exports: ExportsService) {}

  private async send(spec: Promise<ExportSpec>, res: CsvSink, user: AuthUser | undefined): Promise<void> {
    await this.exports.stream(await spec, res, actorOf(user));
  }

  @Roles("contador")
  @Get()
  @ApiOperation({ summary: "Last 100 exports with sha256 and changedSinceLast" })
  history() {
    return this.exports.history();
  }

  @Roles("contador")
  @Get("journal.csv")
  @ApiOperation({ summary: "Diario (one row per line)" })
  journal(@Query(new SpanishZodPipe(rangeQuery)) q: RangeQuery, @Res() res: CsvSink, @CurrentUser() user?: AuthUser) {
    return this.send(this.exports.journal(q.from, q.to), res, user);
  }

  @Roles("contador")
  @Get("trial-balance.csv")
  @ApiOperation({ summary: "Balance de comprobación" })
  trialBalance(@Query(new SpanishZodPipe(rangeQuery)) q: RangeQuery, @Res() res: CsvSink, @CurrentUser() user?: AuthUser) {
    return this.send(this.exports.trialBalance(q.from, q.to), res, user);
  }

  @Roles("contador")
  @Get("ledger.csv")
  @ApiOperation({ summary: "Mayor of one account" })
  ledger(@Query(new SpanishZodPipe(ledgerQuery)) q: LedgerQuery, @Res() res: CsvSink, @CurrentUser() user?: AuthUser) {
    return this.send(this.exports.ledger(q.account, q.from, q.to), res, user);
  }

  @Roles("contador")
  @Get("itbms.csv")
  @ApiOperation({ summary: "ITBMS summary per posting month (informative)" })
  itbms(@Query(new SpanishZodPipe(rangeQuery)) q: RangeQuery, @Res() res: CsvSink, @CurrentUser() user?: AuthUser) {
    return this.send(this.exports.itbms(q.from, q.to), res, user);
  }

  @Roles("contador")
  @Get("itbms-detalle.csv")
  @ApiOperation({ summary: "ITBMS per document (invoices and credit notes with fiscal number and CUFE)" })
  itbmsDetail(@Query(new SpanishZodPipe(rangeQuery)) q: RangeQuery, @Res() res: CsvSink, @CurrentUser() user?: AuthUser) {
    return this.send(this.exports.itbmsDetail(q.from, q.to), res, user);
  }

  @Roles("contador")
  @Get("cxc.csv")
  @ApiOperation({ summary: "Receivables per customer at a date" })
  receivables(@Query(new SpanishZodPipe(receivablesQuery)) q: ReceivablesQuery, @Res() res: CsvSink, @CurrentUser() user?: AuthUser) {
    return this.send(this.exports.receivables(q.at), res, user);
  }
}
