import { Controller, Inject, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { DB, type Database, OutboxWriter, Roles } from "@vijor/service-kit";

import { republishAll } from "../application/republish.js";
import * as schema from "../infrastructure/db/index.js";

type Db = Database<typeof schema>;

@ApiTags("catalogo · admin")
@ApiBearerAuth()
@Controller("admin")
export class AdminController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
  ) {}

  @Roles("admin")
  @Post("republish")
  @ApiOperation({ summary: "Re-emit every catalogue entity as *.actualizado so other modules rebuild their read models" })
  republish() {
    return this.db.transaction((tx) => republishAll(tx, this.outbox));
  }
}
