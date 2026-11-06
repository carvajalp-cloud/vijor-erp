import {
  CanActivate,
  createParamDecorator,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";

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

function toUser(payload: JWTPayload): AuthUser {
  const realmRoles = (payload["realm_access"] as { roles?: string[] } | undefined)?.roles ?? [];
  const flatRoles = (payload["roles"] as string[] | undefined) ?? [];
  const roles = [...new Set([...flatRoles, ...realmRoles])].filter((r): r is Role => (ROLES as readonly string[]).includes(r));
  const user: AuthUser = { sub: String(payload.sub), roles };
  if (typeof payload["name"] === "string") user.name = payload["name"];
  if (typeof payload["email"] === "string") user.email = payload["email"];
  if (typeof payload["accountId"] === "string") user.accountId = payload["accountId"];
  return user;
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  private jwks: ReturnType<typeof createRemoteJWKSet> | undefined;

  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(ENV) private readonly env: BaseEnv,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()]);
    const req = ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    if (isPublic) return true;
    if (this.env.AUTH_DISABLED) {
      req.user = DEV_USER;
      return true;
    }
    const header = req.headers.authorization ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : undefined;
    if (!token) throw new UnauthorizedException("missing bearer token");
    try {
      this.jwks ??= createRemoteJWKSet(new URL(this.env.KEYCLOAK_JWKS_URL as string));
      const { payload } = await jwtVerify(token, this.jwks, { issuer: this.env.KEYCLOAK_ISSUER as string });
      req.user = toUser(payload);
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
