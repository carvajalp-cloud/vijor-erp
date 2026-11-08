import { Inject, Injectable } from "@nestjs/common";
import type { CustomerDataAccess } from "@vijor/events";
import { type AccessSink, DB, ENV } from "@vijor/service-kit";

import * as schema from "../infrastructure/db/index.js";

import { accessRowOf } from "./access-log.service.js";
import type { RepDb, RepEnv } from "./support.js";

/**
 * reportes' own `@CustomerData` endpoints (D14): the access goes straight into `access_log` (producer "reportes")
 * instead of an event. Built inside the kit module (`ServiceKitModule.forRoot({ accessSink })`), so it depends only on
 * the kit's global tokens.
 */
@Injectable()
export class DirectAccessSink implements AccessSink {
  constructor(
    @Inject(DB) private readonly db: RepDb,
    @Inject(ENV) private readonly env: RepEnv,
  ) {}

  async write(access: CustomerDataAccess): Promise<void> {
    await this.db.insert(schema.accessLog).values(accessRowOf(access, "reportes", this.env.TENANT_ID)).onConflictDoNothing();
  }
}
