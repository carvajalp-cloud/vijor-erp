import type { Logger } from "@vijor/service-kit";

import type { GraphEnv } from "./env.js";
import { GraphError, type GraphDirectory, type GraphSku, type GraphUser, type NewGraphUser } from "./types.js";

const USER_SELECT = "id,userPrincipalName,displayName,accountEnabled,assignedLicenses";
const GRAPH_SCOPE = "https://graph.microsoft.com/.default";
/** A token is renewed this long before it expires. */
const TOKEN_MARGIN_MS = 60_000;
/** Safety stop for `@odata.nextLink` loops. */
const MAX_PAGES = 100;

interface RawUser {
  id: string;
  userPrincipalName: string;
  displayName?: string | null;
  accountEnabled?: boolean | null;
  assignedLicenses?: { skuId: string }[] | null;
}
interface RawSku {
  skuId: string;
  skuPartNumber: string;
  consumedUnits?: number | null;
  prepaidUnits?: { enabled?: number | null } | null;
}
interface Page<T> {
  value?: T[];
  "@odata.nextLink"?: string;
}

const clip = (s: string, n = 300) => (s.length > n ? s.slice(0, n) : s);

function toUser(u: RawUser): GraphUser {
  return {
    id: u.id,
    userPrincipalName: u.userPrincipalName,
    displayName: u.displayName ?? u.userPrincipalName,
    accountEnabled: u.accountEnabled ?? false,
    skuIds: (u.assignedLicenses ?? []).map((l) => l.skuId),
  };
}

/**
 * Microsoft Graph v1.0 with app-only client credentials (CONTRACT §6). One token per customer tenant, cached until
 * `expires_in − 60 s`; every request has `AbortSignal.timeout(GRAPH_TIMEOUT_MS)`. Failures become
 * `GraphError(status, error.code, error.message)` (status 0 = no answer). Logs carry tenant, method, path and status
 * only — never the secret, a token, a request body or a password.
 *
 * Verified only against a scripted fetch: `m365_administrado` stays locked until a staging test with real credentials
 * (README checklist, §17.11).
 */
export class RealGraphDirectory implements GraphDirectory {
  readonly mode = "real" as const;
  private readonly tokens = new Map<string, { value: string; expiresAt: number }>();

  constructor(
    private readonly env: GraphEnv,
    private readonly log: Logger,
  ) {}

  async listSubscribedSkus(tenantId: string): Promise<GraphSku[]> {
    const skus = await this.pages<RawSku>(tenantId, "/subscribedSkus");
    return skus.map((s) => ({ skuId: s.skuId, skuPartNumber: s.skuPartNumber, total: s.prepaidUnits?.enabled ?? 0, consumed: s.consumedUnits ?? 0 }));
  }

  async listUsers(tenantId: string): Promise<GraphUser[]> {
    const users = await this.pages<RawUser>(tenantId, `/users?$select=${USER_SELECT}&$top=999`);
    return users.map(toUser);
  }

  async findUser(tenantId: string, upn: string): Promise<GraphUser | null> {
    try {
      const u = await this.request<RawUser>(tenantId, "GET", `/users/${encodeURIComponent(upn)}?$select=${USER_SELECT}`);
      return u ? toUser(u) : null;
    } catch (err) {
      if (err instanceof GraphError && err.status === 404) return null;
      throw err;
    }
  }

  async createUser(tenantId: string, input: NewGraphUser): Promise<GraphUser> {
    const created = await this.request<RawUser>(tenantId, "POST", "/users", {
      accountEnabled: true,
      displayName: input.displayName,
      givenName: input.givenName,
      surname: input.surname,
      mailNickname: input.mailNickname,
      userPrincipalName: input.userPrincipalName,
      usageLocation: "PA",
      passwordProfile: { password: input.password, forceChangePasswordNextSignIn: true },
    });
    if (!created) throw new GraphError(502, "emptyResponse", "Graph created the user but answered without a body");
    return toUser({ ...created, accountEnabled: created.accountEnabled ?? true });
  }

  async assignLicense(tenantId: string, userId: string, add: string[], remove: string[]): Promise<void> {
    await this.request(tenantId, "POST", `/users/${encodeURIComponent(userId)}/assignLicense`, {
      addLicenses: add.map((skuId) => ({ skuId, disabledPlans: [] })),
      removeLicenses: remove,
    });
  }

  async disableUser(tenantId: string, userId: string): Promise<void> {
    await this.request(tenantId, "PATCH", `/users/${encodeURIComponent(userId)}`, { accountEnabled: false });
  }

  async revokeSessions(tenantId: string, userId: string): Promise<void> {
    await this.request(tenantId, "POST", `/users/${encodeURIComponent(userId)}/revokeSignInSessions`);
  }

  async directoryRoles(tenantId: string, userId: string): Promise<string[]> {
    const roles = await this.pages<{ displayName?: string | null }>(
      tenantId,
      `/users/${encodeURIComponent(userId)}/transitiveMemberOf/microsoft.graph.directoryRole?$select=displayName`,
    );
    return roles.map((r) => r.displayName ?? "").filter((n) => n.length > 0);
  }

  // ---------------------------------------------------------------- transport

  private async token(tenantId: string): Promise<string> {
    const cached = this.tokens.get(tenantId);
    if (cached && cached.expiresAt > Date.now()) return cached.value;
    const { GRAPH_CLIENT_ID: clientId, GRAPH_CLIENT_SECRET: clientSecret } = this.env;
    if (!clientId || !clientSecret) throw new GraphError(403, "Authorization_RequestDenied", "Graph client credentials are not configured");
    const url = `${this.env.GRAPH_AUTHORITY.replace(/\/+$/, "")}/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`;
    const res = await this.fetchSafely(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: clientId, client_secret: clientSecret, scope: GRAPH_SCOPE }),
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      const code = typeof err.error === "string" ? err.error : "token_error";
      this.log.warn({ tenantId, status: res.status, code }, "graph token request refused");
      // 400/401 from the authority = no consent in that tenant or bad credentials: a permission problem for the API
      if (res.status === 400 || res.status === 401) throw new GraphError(403, "Authorization_RequestDenied", `token request refused (${code})`);
      throw new GraphError(res.status, code, "token request failed");
    }
    const json = (await res.json()) as { access_token: string; expires_in: number };
    this.tokens.set(tenantId, { value: json.access_token, expiresAt: Date.now() + json.expires_in * 1000 - TOKEN_MARGIN_MS });
    return json.access_token;
  }

  private async fetchSafely(url: string, init: RequestInit): Promise<Response> {
    try {
      return await fetch(url, { ...init, signal: AbortSignal.timeout(this.env.GRAPH_TIMEOUT_MS) });
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      const timeout = name === "TimeoutError" || name === "AbortError";
      throw new GraphError(0, timeout ? "timeout" : "network", timeout ? `no answer within ${this.env.GRAPH_TIMEOUT_MS} ms` : "network error");
    }
  }

  /** One Graph call; `path` is relative to GRAPH_API_URL, or an absolute `@odata.nextLink`. Empty body → undefined. */
  private async request<T>(tenantId: string, method: string, path: string, body?: unknown): Promise<T | undefined> {
    const absolute = path.startsWith("https://") || path.startsWith("http://");
    // the bearer token only ever goes to the configured Graph host (a nextLink elsewhere is refused)
    if (absolute && new URL(path).origin !== new URL(this.env.GRAPH_API_URL).origin) throw new GraphError(502, "badNextLink", "nextLink outside the Graph host");
    const token = await this.token(tenantId);
    const url = absolute ? path : `${this.env.GRAPH_API_URL.replace(/\/+$/, "")}${path}`;
    const res = await this.fetchSafely(url, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const logPath = path.split("?")[0];
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: { code?: string; message?: string } };
      const code = err.error?.code ?? "";
      const message = clip(err.error?.message ?? "");
      this.log.warn({ tenantId, method, path: logPath, status: res.status, code }, "graph call failed");
      if (res.status === 401) this.tokens.delete(tenantId);
      throw new GraphError(res.status, code, message);
    }
    this.log.debug({ tenantId, method, path: logPath, status: res.status }, "graph call");
    if (res.status === 204) return undefined;
    const text = await res.text();
    return text.length === 0 ? undefined : (JSON.parse(text) as T);
  }

  private async pages<T>(tenantId: string, path: string): Promise<T[]> {
    const out: T[] = [];
    let next: string | undefined = path;
    for (let i = 0; next && i < MAX_PAGES; i += 1) {
      const page: Page<T> | undefined = await this.request<Page<T>>(tenantId, "GET", next);
      out.push(...(page?.value ?? []));
      next = page?.["@odata.nextLink"];
    }
    return out;
  }
}
