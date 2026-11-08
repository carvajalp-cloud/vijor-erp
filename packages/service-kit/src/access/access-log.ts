import {
  type CallHandler,
  type ExecutionContext,
  Inject,
  Injectable,
  type NestInterceptor,
  Optional,
  SetMetadata,
  StreamableFile,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import {
  type AccessAction,
  type AccessActor,
  type CustomerDataAccess,
  type CustomerDataResource,
  customerDataAccessSchema,
  EVENTS_BY_SUBJECT,
} from "@vijor/events";
import type { Request } from "express";
import type { Observable } from "rxjs";
import { tap } from "rxjs/operators";
import { v7 as uuidv7 } from "uuid";
import { z } from "zod";

import type { AuthUser } from "../auth/jwt.js";
import { hasStaffRole, portalAccountOf } from "../auth/portal.js";
import type { Database } from "../db/database.js";
import type { BaseEnv } from "../env.js";
import type { OutboxWriter } from "../events/outbox.js";
import type { Logger } from "../logger.js";
import { DB, ENV, LOGGER, OUTBOX } from "../tokens.js";

/**
 * Phase 5 access log (CONTRACT §4.3, D14/D15, ADR-0013): who read or changed a customer's data, from which app.
 * Each service records accesses to its own data (`<module>.consulta.registrada` through the outbox); reportes stores them.
 * Recording never fails the request.
 */
export const CUSTOMER_DATA = "vijor:customerData";

export type AccountSource = `param:${string}` | `query:${string}` | "result" | "portal";

export interface CustomerDataOptions {
  resource: CustomerDataResource;
  account: AccountSource;
  /** Where the resource id comes from; omitted = none. */
  id?: `param:${string}` | "result" | undefined;
  /** Field of the result used as resourceLabel (e.g. "number", "hostname"). */
  label?: string | undefined;
  /** Default "consulta"; mutating requests (POST/PUT/PATCH/DELETE) default "cambio". */
  action?: AccessAction | undefined;
}

/** Marks a handler whose successful answer is an access to one account's data. */
export const CustomerData = (o: CustomerDataOptions): MethodDecorator => SetMetadata(CUSTOMER_DATA, o);

export interface AccessInput {
  accountId: string;
  resource: CustomerDataResource;
  resourceId?: string | undefined;
  resourceLabel?: string | undefined;
  action: AccessAction;
  at?: Date | undefined;
}

export const ACCESS_SINK = Symbol("vijor.accessSink");
/** Optional clock for the throttle (tests); defaults to `Date.now`. */
export const ACCESS_CLOCK = Symbol("vijor.accessClock");

export interface AccessSink {
  write(access: CustomerDataAccess): Promise<void>;
}

/** One entry per (actor, account, resource, resource id, action) per 10 minutes, per process. */
export const ACCESS_THROTTLE_MS = 600_000;
const MAX_THROTTLE_KEYS = 10_000;
const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const APPS = new Set(["erp", "portal", "tecnico"]);
const email = z.string().email().max(200);

function clip120(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value !== "string") return undefined;
  const s = value.trim();
  return s.length === 0 ? undefined : s.slice(0, 120);
}

/**
 * The actor of an access: no user → null (nothing recorded); `cliente` when the user has role cliente, an accountId
 * and no staff role, else `staff`; `app` from the token's client (erp, portal, tecnico) else `api`.
 */
export function accessActorOf(user: AuthUser | undefined): AccessActor | null {
  if (!user) return null;
  const sub = clip120(user.sub);
  if (!sub) return null;
  const kind = user.roles.includes("cliente") && !!user.accountId && !hasStaffRole(user) ? "cliente" : "staff";
  const app = user.clientId && APPS.has(user.clientId) ? (user.clientId as AccessActor["app"]) : "api";
  const actor: AccessActor = { kind, sub, app };
  const name = clip120(user.name);
  if (name) actor.name = name;
  if (user.email && email.safeParse(user.email).success) actor.email = user.email;
  return actor;
}

/** Default sink: `<SERVICE_NAME>.consulta.registrada.v1` into the service's outbox; a service without that event → no-op. */
@Injectable()
export class OutboxAccessSink implements AccessSink {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(OUTBOX) private readonly outbox: OutboxWriter,
    @Inject(ENV) private readonly env: BaseEnv,
  ) {}

  async write(access: CustomerDataAccess): Promise<void> {
    const def = EVENTS_BY_SUBJECT.get(`${this.env.SERVICE_NAME}.consulta.registrada.v1`);
    if (!def) return;
    await this.outbox.enqueue(this.db, def, access, { actor: access.actor.kind === "sistema" ? { kind: "system" } : { kind: "user", id: access.actor.sub } });
  }
}

/** Records one access (throttled); never throws. */
@Injectable()
export class AccessRecorder {
  private readonly seen = new Map<string, number>();
  private readonly now: () => number;

  constructor(
    @Inject(ACCESS_SINK) private readonly sink: AccessSink,
    @Inject(LOGGER) private readonly log: Logger,
    @Optional() @Inject(ACCESS_CLOCK) clock?: () => number,
  ) {
    this.now = clock ?? (() => Date.now());
  }

  async record(user: AuthUser | undefined, input: AccessInput): Promise<void> {
    let key: string | undefined;
    try {
      const actor = accessActorOf(user);
      if (!actor) return;
      if (typeof input.accountId !== "string" || !UUID.test(input.accountId)) return;
      const resourceId = clip120(input.resourceId);
      const resourceLabel = clip120(input.resourceLabel);
      key = `${actor.sub}|${input.accountId}|${input.resource}|${resourceId ?? "-"}|${input.action}`;
      const t = this.now();
      const last = this.seen.get(key);
      if (last !== undefined && t - last < ACCESS_THROTTLE_MS) return;
      this.seen.delete(key);
      this.seen.set(key, t);
      while (this.seen.size > MAX_THROTTLE_KEYS) {
        const oldest = this.seen.keys().next();
        if (oldest.done) break;
        this.seen.delete(oldest.value);
      }
      const access = customerDataAccessSchema.parse({
        accessId: uuidv7(),
        accountId: input.accountId.toLowerCase(),
        actor,
        resource: input.resource,
        ...(resourceId ? { resourceId } : {}),
        ...(resourceLabel ? { resourceLabel } : {}),
        action: input.action,
        at: (input.at ?? new Date(t)).toISOString(),
      });
      await this.sink.write(access);
    } catch (err) {
      if (key) this.seen.delete(key); // a failed write may be retried by the next read
      this.log.warn({ err }, "access not recorded");
    }
  }

  /** Throttle entries held (tests). */
  get size(): number {
    return this.seen.size;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value) || value instanceof StreamableFile || Buffer.isBuffer(value)) return false;
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

function firstString(value: unknown): string | undefined {
  if (Array.isArray(value)) return firstString(value[0]);
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/** Records handlers marked `@CustomerData(...)` after a successful answer; every other handler is untouched. */
@Injectable()
export class AccessLogInterceptor implements NestInterceptor {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(AccessRecorder) private readonly recorder: AccessRecorder,
  ) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const opts = this.reflector.get<CustomerDataOptions | undefined>(CUSTOMER_DATA, ctx.getHandler());
    if (!opts || ctx.getType() !== "http") return next.handle();
    const req = ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    return next.handle().pipe(
      tap((result: unknown) => {
        const input = this.inputFor(opts, req, result);
        if (input) void this.recorder.record(req.user, input);
      }),
    );
  }

  /** Pure resolution of account, id, label and action (exported behaviour, tested). */
  inputFor(opts: CustomerDataOptions, req: Request & { user?: AuthUser }, result: unknown): AccessInput | undefined {
    const params = (req.params ?? {}) as Record<string, unknown>;
    const query = (req.query ?? {}) as Record<string, unknown>;
    const plain = isPlainObject(result) ? result : undefined;
    let accountId: string | undefined;
    if (opts.account === "portal") {
      try {
        accountId = portalAccountOf(req.user);
      } catch {
        return undefined;
      }
    } else if (opts.account === "result") {
      accountId = firstString(plain?.["accountId"]);
    } else if (opts.account.startsWith("param:")) {
      accountId = firstString(params[opts.account.slice(6)]);
    } else if (opts.account.startsWith("query:")) {
      accountId = firstString(query[opts.account.slice(6)]);
    }
    if (!accountId || !UUID.test(accountId)) return undefined;
    let resourceId: string | undefined;
    if (opts.id === "result") resourceId = clip120(plain?.["id"]);
    else if (opts.id?.startsWith("param:")) resourceId = clip120(firstString(params[opts.id.slice(6)]));
    const resourceLabel = opts.label ? clip120(plain?.[opts.label]) : undefined;
    const action: AccessAction = opts.action ?? (MUTATING.has(req.method) ? "cambio" : "consulta");
    return { accountId, resource: opts.resource, resourceId, resourceLabel, action };
  }
}
