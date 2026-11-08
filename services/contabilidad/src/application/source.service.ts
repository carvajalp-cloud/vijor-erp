import { Inject, Injectable } from "@nestjs/common";
import { DB, ENV, LOGGER, type Logger, auditLog } from "@vijor/service-kit";
import { and, asc, desc, eq } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import * as schema from "../infrastructure/db/index.js";
import type { SourceStatus } from "../infrastructure/db/index.js";

import { PostingService, type SourceRow } from "./posting.service.js";
import { type Actor, type ContaDb, type ContaEnv, fail, iso } from "./support.js";

export function sourceView(r: SourceRow) {
  return {
    id: r.id,
    businessKey: r.businessKey,
    kind: r.kind,
    documentNumber: r.documentNumber,
    fiscalNumber: r.fiscalNumber,
    documentDate: r.documentDate,
    period: r.period,
    customerAccountId: r.customerAccountId,
    customerName: r.customerName,
    simulated: r.simulated,
    status: r.status,
    errorCode: r.errorCode,
    detail: r.errorDetail,
    missingRoles: r.missingRoles ?? [],
    attempts: r.attempts,
    alertedAt: iso(r.alertedAt),
    entryId: r.entryId,
    dismissedBy: r.dismissedBy ?? undefined,
    dismissedAt: iso(r.dismissedAt) ?? undefined,
    dismissReason: r.dismissReason ?? undefined,
    createdAt: r.createdAt.toISOString(),
  };
}

/**
 * Source documents (D2, D4): listing, the retry of one pending document and the audited dismissal (B6). The retry of
 * every pending document lives in `retry.service.ts`.
 */
@Injectable()
export class SourceService {
  constructor(
    @Inject(DB) private readonly db: ContaDb,
    @Inject(ENV) private readonly env: ContaEnv,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(PostingService) private readonly posting: PostingService,
  ) {}

  async list(q: { status?: SourceStatus | undefined; limit: number }) {
    const t = schema.sourceDocuments;
    const where = q.status ? and(eq(t.tenantId, this.env.TENANT_ID), eq(t.status, q.status)) : eq(t.tenantId, this.env.TENANT_ID);
    const rows = await this.db
      .select()
      .from(t)
      .where(where)
      .orderBy(q.status === "pendiente" ? asc(t.documentDate) : desc(t.updatedAt), desc(t.id))
      .limit(q.limit);
    return rows.map(sourceView);
  }

  /** `POST /source-documents/:id/retry` → `{ status }`; 409 `no_pendiente`. */
  async retry(id: string, now = new Date()): Promise<{ status: SourceRow["status"] }> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(schema.sourceDocuments)
        .where(and(eq(schema.sourceDocuments.tenantId, this.env.TENANT_ID), eq(schema.sourceDocuments.id, id)))
        .for("update");
      if (!row) throw fail.notFound("No encontramos ese documento.");
      if (row.status !== "pendiente") throw fail.conflict("no_pendiente");
      return { status: await this.posting.process(tx, row, now) };
    });
  }

  /**
   * D4 / B6: a document that can never post is dismissed with a reason (admin, contador): `ignorado`, `error_code`
   * kept, `dismissed_by/at/reason` recorded and an audit row with the reason. It no longer blocks a close.
   */
  async dismiss(id: string, reason: string, actor: Actor): Promise<{ status: "ignorado" }> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(schema.sourceDocuments)
        .where(and(eq(schema.sourceDocuments.tenantId, this.env.TENANT_ID), eq(schema.sourceDocuments.id, id)))
        .for("update");
      if (!row) throw fail.notFound("No encontramos ese documento.");
      if (row.status !== "pendiente") throw fail.conflict("no_pendiente");
      const now = new Date();
      await tx
        .update(schema.sourceDocuments)
        .set({ status: "ignorado", dismissedBy: actor.name ? `${actor.name} (${actor.sub})` : actor.sub, dismissedAt: now, dismissReason: reason, updatedAt: now })
        .where(eq(schema.sourceDocuments.id, id));
      await tx.insert(auditLog).values({
        id: uuidv7(),
        tenantId: this.env.TENANT_ID,
        actorKind: actor.sub === "system" ? "system" : "user",
        actorId: actor.sub,
        action: "dismiss source document",
        entity: "SourceDocument",
        entityId: id,
        before: { status: row.status, errorCode: row.errorCode, businessKey: row.businessKey },
        after: { status: "ignorado", reason },
      });
      this.log.info({ businessKey: row.businessKey, errorCode: row.errorCode }, "source document dismissed");
      return { status: "ignorado" as const };
    });
  }
}
