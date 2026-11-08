import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { DB, ENV, LOGGER, type Logger } from "@vijor/service-kit";
import { v7 as uuidv7 } from "uuid";

import { SEEDED_SEQUENCES } from "../domain/texts.js";
import * as schema from "../infrastructure/db/index.js";

import type { MerDb, MerEnv } from "./support.js";

/**
 * Boot seed (CONTRACT §7.2, §11, §12.1): the two sequences, **inactive** (an admin activates them), inserted with
 * `onConflictDoNothing` on the code, so a staff edit or an activation is never overwritten.
 */
@Injectable()
export class SequencesSeed implements OnModuleInit {
  constructor(
    @Inject(DB) private readonly db: MerDb,
    @Inject(ENV) private readonly env: MerEnv,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  async onModuleInit(): Promise<void> {
    let created = 0;
    for (const s of SEEDED_SEQUENCES) {
      const rows = await this.db
        .insert(schema.sequences)
        .values({
          id: uuidv7(),
          tenantId: this.env.TENANT_ID,
          code: s.code,
          name: s.name,
          trigger: s.trigger,
          active: false,
          maxDays: s.maxDays,
          steps: s.steps,
          createdBy: "system",
          updatedBy: "system",
        })
        .onConflictDoNothing()
        .returning({ id: schema.sequences.id });
      created += rows.length;
    }
    if (created > 0) this.log.info({ created }, "seeded follow-up sequences (inactive)");
  }
}
