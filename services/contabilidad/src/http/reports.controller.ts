import { Controller, Get, Inject, Query } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Roles } from "@vijor/service-kit";

import { ReportsService } from "../application/reports.service.js";

import { type LedgerQuery, type RangeQuery, type ReceivablesQuery, SpanishZodPipe, ledgerQuery, rangeQuery, receivablesQuery } from "./dto.js";

/** Reports (§5.1) as JSON; the same data as the CSV exports, from line and document snapshots. */
@ApiTags("contabilidad · reportes")
@Controller("reports")
export class ReportsController {
  constructor(@Inject(ReportsService) private readonly reports: ReportsService) {}

  @Roles("contador")
  @Get("trial-balance")
  @ApiOperation({ summary: "Trial balance of [from, to] with opening balances (provisional per D13)" })
  trialBalance(@Query(new SpanishZodPipe(rangeQuery)) q: RangeQuery) {
    return this.reports.trialBalance(q.from, q.to);
  }

  @Roles("contador")
  @Get("ledger")
  @ApiOperation({ summary: "Ledger of one account with running balance" })
  ledger(@Query(new SpanishZodPipe(ledgerQuery)) q: LedgerQuery) {
    return this.reports.ledger(q.account, q.from, q.to);
  }

  @Roles("contador")
  @Get("itbms")
  @ApiOperation({ summary: "Informative ITBMS summary grouped by posting period (late documents apart)" })
  itbms(@Query(new SpanishZodPipe(rangeQuery)) q: RangeQuery) {
    return this.reports.itbms(q.from, q.to);
  }

  @Roles("contador")
  @Get("itbms-detail")
  @ApiOperation({ summary: "One row per invoice and credit note posted in the range, with fiscal number and CUFE" })
  itbmsDetail(@Query(new SpanishZodPipe(rangeQuery)) q: RangeQuery) {
    return this.reports.itbmsDetail(q.from, q.to);
  }

  @Roles("contador")
  @Get("receivables")
  @ApiOperation({ summary: "Receivables per customer at a date (default today, Panamá)" })
  receivables(@Query(new SpanishZodPipe(receivablesQuery)) q: ReceivablesQuery) {
    return this.reports.receivables(q.at);
  }
}
