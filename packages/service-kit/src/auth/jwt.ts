import {
  CanActivate,
  createParamDecorator,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  Optional,
  SetMetadata,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import { createRemoteJWKSet, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from "jose";
import { z } from "zod";

import type { BaseEnv } from "../env.js";
import { ENV } from "../tokens.js";

export const ROLES = ["admin", "ventas", "tecnico", "coordinador", "contador", "cliente"] as const;
export type Role = (typeof ROLES)[number];

export interface AuthUser {
  sub: string;
  name?: string;
  email?: string;
  roles: Role[];
  /** Customers (role cliente) carry the account they belong to (ADR-0005). */
  accountId?: string;
  /** Phase 5: the Keycloak client the token was issued to (`azp`: erp, portal, tecnico…). */
  clientId?: string | undefined;
  /** Phase 5: true only for a verified bearer token (never for the dev user or the dev header). */
  viaToken?: boolean | undefined;
  /** Phase 7: authentication context class of a verified token (`acr` claim, e.g. "pwd" | "mfa"); the dev header may carry it. */
  acr?: string | undefined;
}

export const IS_PUBLIC = "vijor:public";
export const REQUIRED_ROLES = "vijor:roles";
/** Marks an endpoint that needs no token (public site reads, webhooks with their own signature). */
export const Public = () => SetMetadata(IS_PUBLIC, true);
/** Any of the given roles is enough. `admin` always passes. */
export const Roles = (...roles: Role[]) => SetMetadata(REQUIRED_ROLES, roles);
export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthUser | undefined => {
  return (ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>()).user;
});

const DEV_USER: AuthUser = { sub: "dev", name: "Dev", roles: ["admin"] };

/**
 * Phase 5 (CONTRACT §4.1, D5): with AUTH_DISABLED=true (dev/test only) this header — base64url JSON — replaces the
 * dev admin, so demos, integration tests and the dev portal can act as a customer. Ignored when auth is enabled.
 */
export const DEV_USER_HEADER = "x-vijor-dev-user";

const devUserSchema = z
  .object({
    sub: z.string().min(1).max(120),
    name: z.string().max(120).optional(),
    email: z.string().email().optional(),
    roles: z.array(z.enum(ROLES)).min(1),
    accountId: z.string().uuid().optional(),
    clientId: z.enum(["erp", "portal", "tecnico"]).optional(),
    /** Phase 7: authentication context class (`mfa` proves the portal MFA path in dev). */
    acr: z.string().max(16).optional(),
  })
  .strict();
export type DevUser = z.infer<typeof devUserSchema>;

/** Decodes the dev identity header; anything invalid (base64, JSON, shape, role) → 401 "invalid dev user". */
export function parseDevUser(header: string): AuthUser {
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(header, "base64url").toString("utf8"));
  } catch {
    throw new UnauthorizedException("invalid dev user");
  }
  const parsed = devUserSchema.safeParse(raw);
  if (!parsed.success) throw new UnauthorizedException("invalid dev user");
  const d = parsed.data;
  const user: AuthUser = { sub: d.sub, roles: [...new Set(d.roles)] };
  if (d.name !== undefined) user.name = d.name;
  if (d.email !== undefined) user.email = d.email;
  if (d.accountId !== undefined) user.accountId = d.accountId;
  if (d.clientId !== undefined) user.clientId = d.clientId;
  if (d.acr !== undefined) user.acr = d.acr;
  return user;
}

/** Builds the dev identity header value (tests, demos, the dev portal). */
export function encodeDevUser(user: DevUser): string {
  return Buffer.from(JSON.stringify(devUserSchema.parse(user)), "utf8").toString("base64url");
}

/** Maps verified Keycloak claims to the request user (`azp` → `clientId`). */
export function toUser(payload: JWTPayload): AuthUser {
  const realmRoles = (payload["realm_access"] as { roles?: string[] } | undefined)?.roles ?? [];
  const flatRoles = (payload["roles"] as string[] | undefined) ?? [];
  const roles = [...new Set([...flatRoles, ...realmRoles])].filter((r): r is Role => (ROLES as readonly string[]).includes(r));
  const user: AuthUser = { sub: String(payload.sub), roles };
  if (typeof payload["name"] === "string") user.name = payload["name"];
  if (typeof payload["email"] === "string") user.email = payload["email"];
  if (typeof payload["accountId"] === "string") user.accountId = payload["accountId"];
  if (typeof payload["azp"] === "string") user.clientId = payload["azp"];
  if (typeof payload["acr"] === "string") user.acr = payload["acr"];
  return user;
}

/** Phase 5 (§19 M12): an injectable key set; services fall back to the remote JWKS of `KEYCLOAK_JWKS_URL`. */
export const JWKS_RESOLVER = Symbol("JWKS_RESOLVER");

@Injectable()
export class JwtAuthGuard implements CanActivate {
  private jwks: JWTVerifyGetKey | undefined;

  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(ENV) private readonly env: BaseEnv,
    @Optional() @Inject(JWKS_RESOLVER) private readonly jwksResolver?: JWTVerifyGetKey,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()]);
    const req = ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    if (isPublic) return true;
    if (this.env.AUTH_DISABLED) {
      const devHeader = req.headers[DEV_USER_HEADER];
      const value = Array.isArray(devHeader) ? devHeader[0] : devHeader;
      req.user = value ? parseDevUser(value) : DEV_USER;
      return true;
    }
    const header = req.headers.authorization ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : undefined;
    if (!token) throw new UnauthorizedException("missing bearer token");
    try {
      this.jwks ??= this.jwksResolver ?? createRemoteJWKSet(new URL(this.env.KEYCLOAK_JWKS_URL as string));
      const { payload } = await jwtVerify(token, this.jwks, { issuer: this.env.KEYCLOAK_ISSUER as string });
      req.user = { ...toUser(payload), viaToken: true };
      return true;
    } catch {
      throw new UnauthorizedException("invalid token");
    }
  }
}

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<Role[] | undefined>(REQUIRED_ROLES, [ctx.getHandler(), ctx.getClass()]);
    if (!required || required.length === 0) return true;
    const user = (ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>()).user;
    if (!user) throw new UnauthorizedException();
    if (user.roles.includes("admin") || required.some((r) => user.roles.includes(r))) return true;
    throw new ForbiddenException(`requires one of: ${required.join(", ")}`);
  }
}
