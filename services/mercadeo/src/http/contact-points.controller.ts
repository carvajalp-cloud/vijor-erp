import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { type AuthUser, CurrentUser, Roles, ZodValidationPipe } from "@vijor/service-kit";

import { ConsentService } from "../application/consent.service.js";
import { ContactPointsService } from "../application/contact-points.service.js";
import { NOT_FOUND, fail } from "../application/support.js";

import { type ContactPointsQuery, type OptInBody, type OptOutBody, UUID_PARAM, contactPointsQuery, optInBody, optOutBody, orEmpty } from "./dto.js";

const cpId = (id: string): string => {
  if (!UUID_PARAM.test(id)) throw fail.notFound(NOT_FOUND.contactPoint);
  return id.toLowerCase();
};

/** Contacts and consent (§5.2, D17, F7): staff opt-in with evidence and opt-out. */
@ApiTags("mercadeo · contactos")
@Controller("contact-points")
export class ContactPointsController {
  constructor(
    @Inject(ContactPointsService) private readonly cps: ContactPointsService,
    @Inject(ConsentService) private readonly consent: ConsentService,
  ) {}

  @Roles("ventas")
  @Get()
  @ApiOperation({ summary: "Search contact points by phone, e-mail or company, with the consent history" })
  search(@Query(new ZodValidationPipe(contactPointsQuery)) q: ContactPointsQuery) {
    return this.cps.search(q.q, q.limit);
  }

  @Roles("ventas")
  @Post(":id/opt-in")
  @HttpCode(200)
  @ApiOperation({ summary: "Record an opt-in with written evidence (≥ 10 characters)" })
  optIn(@Param("id") id: string, @Body(new ZodValidationPipe(orEmpty(optInBody))) body: OptInBody, @CurrentUser() user: AuthUser | undefined) {
    return this.consent.optIn(cpId(id), body.evidence, user);
  }

  @Roles("ventas")
  @Post(":id/opt-out")
  @HttpCode(200)
  @ApiOperation({ summary: "Record an opt-out" })
  optOut(@Param("id") id: string, @Body(new ZodValidationPipe(orEmpty(optOutBody))) body: OptOutBody, @CurrentUser() user: AuthUser | undefined) {
    return this.consent.optOut(cpId(id), body.evidence, user);
  }
}
