import { type CallHandler, type ExecutionContext, Inject, Injectable, type NestInterceptor } from "@nestjs/common";
import type { Request } from "express";
import type { Observable } from "rxjs";
import { tap } from "rxjs/operators";
import { v7 as uuidv7 } from "uuid";

import type { AuthUser } from "../auth/jwt.js";
import type { Database } from "../db/database.js";
import { auditLog } from "../db/schema.js";
import type { BaseEnv } from "../env.js";
import type { Logger } from "../logger.js";
import { DB, ENV, LOGGER } from "../tokens.js";

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const MAX_JSON = 8_000;

function clip(value: unknown): unknown {
  if (value === undefined) return null;
  const s = JSON.stringify(value);
  return s.length > MAX_JSON ? { truncated: true, preview: s.slice(0, MAX_JSON) } : value;
}

/** Who did what: every mutating request leaves an audit row (brief §3 security). Best-effort, never blocks the response. */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(ENV) private readonly env: BaseEnv,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    if (!MUTATING.has(req.method)) return next.handle();
    const params = req.params as Record<string, string | undefined>;
    const route = (req as { route?: { path?: string } }).route;
    return next.handle().pipe(
      tap((response) => {
        void this.db
          .insert(auditLog)
          .values({
            id: uuidv7(),
            tenantId: this.env.TENANT_ID,
            actorKind: req.user ? "user" : "system",
            actorId: req.user?.sub ?? null,
            action: `${req.method} ${route?.path ?? req.path}`,
            entity: ctx.getClass().name.replace(/Controller$/, ""),
            entityId: params["id"] ?? params["code"] ?? params["key"] ?? null,
            before: null,
            after: clip(response),
            ip: req.ip ?? null,
          })
          .catch((err: unknown) => this.log.warn({ err }, "audit row not written"));
      }),
    );
  }
}
