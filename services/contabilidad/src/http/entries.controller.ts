import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { type AuthUser, CurrentUser, Roles } from "@vijor/service-kit";

import { EntriesService } from "../application/entries.service.js";
import { SourceService } from "../application/source.service.js";
import { actorOf, fail } from "../application/support.js";

import {
  type DismissBody,
  type EntriesQueryDto,
  type ReverseBody,
  type SourceDocumentsQuery,
  SpanishZodPipe,
  UUID_PARAM,
  dismissBody,
  entriesQuery,
  reverseBody,
  sourceDocumentsQuery,
} from "./dto.js";

/**
 * Entries and source documents (§5.1). No route updates or deletes an entry or a line (D12): the only correction is
 * `POST /entries/:id/reverse`.
 */
@ApiTags("contabilidad · asientos")
@Controller()
export class EntriesController {
  constructor(
    @Inject(EntriesService) private readonly entries: EntriesService,
    @Inject(SourceService) private readonly sources: SourceService,
  ) {}

  @Roles("contador")
  @Get("entries")
  @ApiOperation({ summary: "Journal entries, newest first (filters period, account code, third party, kind, late)" })
  list(@Query(new SpanishZodPipe(entriesQuery)) q: EntriesQueryDto) {
    return this.entries.list(q);
  }

  @Roles("contador")
  @Get("entries/:id")
  @ApiOperation({ summary: "One entry with its lines (account and third-party snapshots) and its source document" })
  get(@Param("id") id: string) {
    if (!UUID_PARAM.test(id)) throw fail.notFound("No encontramos ese asiento.");
    return this.entries.get(id);
  }

  @Roles("contador")
  @Post("entries/:id/reverse")
  @ApiOperation({ summary: "Mirror entry (reverso:<id>) and optional repost with the current mapping (409 ya_revertido, es_reverso, sin_periodo_abierto)" })
  reverse(@Param("id") id: string, @Body(new SpanishZodPipe(reverseBody)) body: ReverseBody, @CurrentUser() user?: AuthUser) {
    if (!UUID_PARAM.test(id)) throw fail.notFound("No encontramos ese asiento.");
    return this.entries.reverse(id, body, actorOf(user));
  }

  @Roles("contador")
  @Get("source-documents")
  @ApiOperation({ summary: "Source documents by status (pending ones with their error code and missing concepts)" })
  sourceDocuments(@Query(new SpanishZodPipe(sourceDocumentsQuery)) q: SourceDocumentsQuery) {
    return this.sources.list(q);
  }

  @Roles("contador")
  @Post("source-documents/:id/retry")
  @HttpCode(200)
  @ApiOperation({ summary: "Retry one pending document now (409 no_pendiente)" })
  retry(@Param("id") id: string) {
    if (!UUID_PARAM.test(id)) throw fail.notFound("No encontramos ese documento.");
    return this.sources.retry(id);
  }

  @Roles("contador")
  @Post("source-documents/:id/dismiss")
  @HttpCode(200)
  @ApiOperation({ summary: "Dismiss a pending document with a reason (audited; it no longer blocks a close)" })
  dismiss(@Param("id") id: string, @Body(new SpanishZodPipe(dismissBody)) body: DismissBody, @CurrentUser() user?: AuthUser) {
    if (!UUID_PARAM.test(id)) throw fail.notFound("No encontramos ese documento.");
    return this.sources.dismiss(id, body.reason, actorOf(user));
  }
}
