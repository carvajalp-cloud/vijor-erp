import { Controller, Get, HttpCode, Inject, Param, Post } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Public } from "@vijor/service-kit";

import { ConsentService } from "../application/consent.service.js";

/**
 * The e-mail opt-out link (D25, F7), called by the portal's `/preferencias/<token>` page and route handler. Public;
 * **no IP limit here** (every call arrives from the portal server's single IP; the portal throttles failed lookups per
 * client IP, CONTRACT §5.5). A bad or unknown token is a 404 (unique-index lookup).
 */
@ApiTags("mercadeo · público")
@Controller("public/preferences")
export class PublicController {
  constructor(@Inject(ConsentService) private readonly consent: ConsentService) {}

  @Public()
  @Get(":token")
  @ApiOperation({ summary: "Masked address and consent status of a preferences token" })
  get(@Param("token") token: string) {
    return this.consent.publicGet(token);
  }

  @Public()
  @Post(":token/opt-out")
  @HttpCode(200)
  @ApiOperation({ summary: "Opt out (idempotent; 200 for a known token)" })
  optOut(@Param("token") token: string) {
    return this.consent.publicOptOut(token);
  }
}
