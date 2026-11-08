import { randomBytes } from "node:crypto";

import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";

import { type BaseEnv, optionalString } from "../env.js";
import type { Logger } from "../logger.js";
import { ENV, LOGGER } from "../tokens.js";

import { CUSTOMER_ROLE, STAFF_ROLES } from "./portal.js";

export const keycloakAdminEnvSchema = {
  KEYCLOAK_URL: z.string().url().default("http://localhost:8080"),
  KEYCLOAK_REALM: z.string().default("vijor"),
  KEYCLOAK_CLIENT_ID: z.string().default("clientes-service"),
  KEYCLOAK_CLIENT_SECRET: optionalString(),
  /** `simulated` (dev/test without Keycloak reachable) returns fake ids and sends nothing. */
  KEYCLOAK_ADMIN_MODE: z.enum(["real", "simulated"]).default("real"),
};
export type KeycloakAdminEnv = BaseEnv & {
  KEYCLOAK_URL: string;
  KEYCLOAK_REALM: string;
  KEYCLOAK_CLIENT_ID: string;
  KEYCLOAK_CLIENT_SECRET?: string | undefined;
  KEYCLOAK_ADMIN_MODE: "real" | "simulated";
};

export interface CreateUserInput {
  email: string;
  firstName: string;
  lastName?: string | undefined;
  roles: string[];
  attributes?: Record<string, string> | undefined;
  /** When set, a temporary password is assigned and the user must change it at first login. */
  temporaryPassword?: string | undefined;
}

/**
 * Keycloak Admin REST through the confidential service account (ADR-0005).
 * Creates users for customer contacts (role `cliente`, attribute `accountId`) and internal staff.
 */
@Injectable()
export class KeycloakAdminClient {
  private token: { value: string; expiresAt: number } | undefined;

  constructor(
    @Inject(ENV) private readonly env: KeycloakAdminEnv,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  get simulated(): boolean {
    return this.env.KEYCLOAK_ADMIN_MODE === "simulated";
  }

  static temporaryPassword(): string {
    // 12 chars, unambiguous alphabet, from crypto
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
    return Array.from(randomBytes(12), (b) => alphabet[b % alphabet.length]).join("");
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now() + 10_000) return this.token.value;
    if (!this.env.KEYCLOAK_CLIENT_SECRET) throw new Error("KEYCLOAK_CLIENT_SECRET is required (clientes-service)");
    const res = await fetch(`${this.env.KEYCLOAK_URL}/realms/${this.env.KEYCLOAK_REALM}/protocol/openid-connect/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: this.env.KEYCLOAK_CLIENT_ID, client_secret: this.env.KEYCLOAK_CLIENT_SECRET }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`keycloak token ${res.status}`);
    const json = (await res.json()) as { access_token: string; expires_in: number };
    this.token = { value: json.access_token, expiresAt: Date.now() + json.expires_in * 1000 };
    return json.access_token;
  }

  private async admin(method: string, path: string, body?: unknown): Promise<Response> {
    const token = await this.accessToken();
    const res = await fetch(`${this.env.KEYCLOAK_URL}/admin/realms/${this.env.KEYCLOAK_REALM}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok && res.status !== 409) {
      const text = await res.text().catch(() => "");
      throw new Error(`keycloak admin ${method} ${path} → ${res.status} ${text.slice(0, 200)}`);
    }
    return res;
  }

  async findUserByEmail(email: string): Promise<{ id: string } | undefined> {
    if (this.simulated) return undefined;
    const res = await this.admin("GET", `/users?exact=true&email=${encodeURIComponent(email)}`);
    const users = (await res.json()) as { id: string }[];
    if (users[0]) return users[0];
    // the username is the e-mail too: a 409 on create may come from the username side (or a concurrent create)
    const byName = await this.admin("GET", `/users?exact=true&username=${encodeURIComponent(email.toLowerCase())}`);
    return ((await byName.json()) as { id: string }[])[0];
  }

  /** Idempotent: an existing user (same email) is updated (attributes, roles) and returned. */
  async ensureUser(input: CreateUserInput): Promise<{ id: string; created: boolean }> {
    if (this.simulated) {
      this.log.info({ email: input.email, roles: input.roles }, "keycloak (simulated): user ensured");
      return { id: `sim-${Buffer.from(input.email).toString("hex").slice(0, 24)}`, created: true };
    }
    const existing = await this.findUserByEmail(input.email);
    let id = existing?.id;
    let created = false;
    if (!id) {
      const res = await this.admin("POST", "/users", {
        username: input.email,
        email: input.email,
        emailVerified: false,
        enabled: true,
        firstName: input.firstName,
        lastName: input.lastName ?? "",
        attributes: Object.fromEntries(Object.entries(input.attributes ?? {}).map(([k, v]) => [k, [v]])),
        ...(input.temporaryPassword ? { credentials: [{ type: "password", value: input.temporaryPassword, temporary: true }], requiredActions: ["UPDATE_PASSWORD"] } : {}),
      });
      if (res.status === 409) {
        id = (await this.findUserByEmail(input.email))?.id;
      } else {
        id = res.headers.get("location")?.split("/").pop();
        created = true;
      }
      if (!id) throw new Error("keycloak: could not determine user id");
    } else if (input.attributes) {
      // Keycloak ≥ 24 treats PUT as a full replace (a partial body wipes e-mail and names): send the current representation back, merged
      const current = (await (await this.admin("GET", `/users/${id}`)).json()) as Record<string, unknown> & { email?: string; attributes?: Record<string, string[]> };
      await this.admin("PUT", `/users/${id}`, {
        ...current,
        email: current.email ?? input.email,
        attributes: { ...(current.attributes ?? {}), ...Object.fromEntries(Object.entries(input.attributes).map(([k, v]) => [k, [v]])) },
      });
    }
    if (input.roles.length > 0) {
      const roles: { id: string; name: string }[] = [];
      for (const name of input.roles) {
        const r = await this.admin("GET", `/roles/${encodeURIComponent(name)}`);
        roles.push((await r.json()) as { id: string; name: string });
      }
      await this.admin("POST", `/users/${id}/role-mappings/realm`, roles);
    }
    this.log.info({ email: input.email, id, created }, "keycloak user ensured");
    return { id, created };
  }

  /**
   * Phase 5 (§19 B4, D4): a portal user of one account. Like `ensureUser` with role `cliente` and attribute `accountId`,
   * but an existing user that holds a staff role, or belongs to another account, is refused and nothing is written.
   */
  async ensureCustomerUser(
    input: CreateUserInput & { accountId: string },
  ): Promise<{ id: string; created: boolean; refused?: "staff_role" | "other_account" | undefined }> {
    const roles = [...new Set([...input.roles, CUSTOMER_ROLE])];
    const attributes = { ...(input.attributes ?? {}), accountId: input.accountId };
    const { accountId: _accountId, ...base } = input;
    if (this.simulated) return this.ensureUser({ ...base, roles, attributes });
    const existing = await this.findUserByEmail(input.email);
    if (!existing) return this.ensureUser({ ...base, roles, attributes });
    const id = existing.id;
    const current = (await (await this.admin("GET", `/users/${id}`)).json()) as Record<string, unknown> & { email?: string; attributes?: Record<string, string[]> };
    const mapped = (await (await this.admin("GET", `/users/${id}/role-mappings/realm`)).json()) as { name?: string }[];
    if (mapped.some((r) => typeof r.name === "string" && (STAFF_ROLES as readonly string[]).includes(r.name))) {
      this.log.warn({ email: input.email, id }, "keycloak: contact holds a staff role; no portal access");
      return { id, created: false, refused: "staff_role" };
    }
    const owner = current.attributes?.["accountId"]?.[0];
    if (owner && owner !== input.accountId) {
      this.log.warn({ email: input.email, id }, "keycloak: contact belongs to another account; no portal access");
      return { id, created: false, refused: "other_account" };
    }
    await this.admin("PUT", `/users/${id}`, {
      ...current,
      email: current.email ?? input.email,
      attributes: { ...(current.attributes ?? {}), ...Object.fromEntries(Object.entries(attributes).map(([k, v]) => [k, [v]])) },
    });
    await this.assignRealmRoles(id, roles);
    this.log.info({ email: input.email, id, created: false }, "keycloak customer user ensured");
    return { id, created: false };
  }

  /**
   * Phase 5 (dev portal fixture only): sets a password. `temporary: false` also removes the pending UPDATE_PASSWORD
   * action (full representation PUT, Keycloak ≥ 24). Never logs the password.
   */
  async setPassword(userId: string, password: string, opts: { temporary: boolean }): Promise<void> {
    if (this.simulated) return;
    await this.admin("PUT", `/users/${encodeURIComponent(userId)}/reset-password`, { type: "password", value: password, temporary: opts.temporary });
    if (!opts.temporary) {
      const current = (await (await this.admin("GET", `/users/${encodeURIComponent(userId)}`)).json()) as Record<string, unknown> & { requiredActions?: string[] };
      await this.admin("PUT", `/users/${encodeURIComponent(userId)}`, {
        ...current,
        requiredActions: (current.requiredActions ?? []).filter((a) => a !== "UPDATE_PASSWORD"),
      });
    }
    this.log.info({ userId, temporary: opts.temporary }, "keycloak password set");
  }

  private async assignRealmRoles(id: string, names: string[]): Promise<void> {
    if (names.length === 0) return;
    const roles: { id: string; name: string }[] = [];
    for (const name of names) {
      const r = await this.admin("GET", `/roles/${encodeURIComponent(name)}`);
      roles.push((await r.json()) as { id: string; name: string });
    }
    await this.admin("POST", `/users/${id}/role-mappings/realm`, roles);
  }
}
