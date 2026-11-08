// Keycloak production realm (CONTRACT §11.1, §11.2, §13.1.6): sanitize a partial export of the dev realm and apply
// the production overrides. Pure JSON transforms; the realm file never carries a secret (placeholders `${NAME}` only).
import { finding, isRecord, type Finding } from "./findings.js";

export interface SanitizeOptions {
  /** clientId → placeholder name (`CLIENTES_SERVICE_SECRET`) or `${CLIENTES_SERVICE_SECRET}`. */
  secretPlaceholders: Readonly<Record<string, string>>;
  /** URL prefix (e.g. `http://localhost:3101`, `https://erp.vijor.test`) → placeholder (`${ERP_URL}`). */
  urlMap: Readonly<Record<string, string>>;
}

export const PORTAL_BROWSER_FLOW_ID = "7a1c0d52-7c1f-4d2e-9a77-000000000701";
export const VIJOR_BROWSER_FLOW_ID = "7a1c0d52-7c1f-4d2e-9a77-000000000702";
export const FIXED_FLOW_IDS: Readonly<Record<string, string>> = { "portal browser": PORTAL_BROWSER_FLOW_ID, "vijor browser": VIJOR_BROWSER_FLOW_ID };
export const DEFAULT_SECRET_PLACEHOLDERS: Readonly<Record<string, string>> = { "clientes-service": "CLIENTES_SERVICE_SECRET", "vijor-ops": "VIJOR_OPS_SECRET" };
export const DEFAULT_URL_MAP: Readonly<Record<string, string>> = {
  "http://localhost:3101": "${ERP_URL}",
  "http://localhost:3102": "${PORTAL_URL}",
  "http://localhost:3103": "${TECNICO_URL}",
  "https://erp.vijor.test": "${ERP_URL}",
  "https://portal.vijor.test": "${PORTAL_URL}",
  "https://tecnico.vijor.test": "${TECNICO_URL}",
  "http://localhost:8080": "${KEYCLOAK_URL}",
  "https://id.vijor.test": "${KEYCLOAK_URL}",
};

const MASK = "**********";
const PLACEHOLDER = /^\$\{[A-Za-z0-9_.:-]+\}$/;
const SECRET_KEY = /secret|password|privateKey|certificate|credentialData|secretData/i;
/** Keys that match SECRET_KEY but never hold a secret (policies, flags, timestamps). */
const NON_SECRET_KEY = /^(passwordPolicy|webAuthnPolicyPasswordless.*|clientAuthenticatorType|client\.secret\.creation\.time|.*\.certificate\.bound\.access\.tokens|resetPasswordAllowed)$/;

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

function placeholder(name: string): string {
  return PLACEHOLDER.test(name) ? name : `\${${name}}`;
}

function records(v: unknown): Record<string, unknown>[] {
  return Array.isArray(v) ? v.filter(isRecord) : [];
}

/** JSON paths of secret-looking keys whose value is a non-empty string that is not a `${NAME}` placeholder. */
export function findSecrets(json: unknown, path = "$"): string[] {
  const out: string[] = [];
  if (Array.isArray(json)) {
    json.forEach((v, i) => out.push(...findSecrets(v, `${path}[${i}]`)));
  } else if (isRecord(json)) {
    for (const [k, v] of Object.entries(json)) {
      const p = `${path}.${k}`;
      if (typeof v === "string") {
        if (SECRET_KEY.test(k) && !NON_SECRET_KEY.test(k) && v !== "" && !PLACEHOLDER.test(v) && !/^(true|false|\d+)$/.test(v)) out.push(p);
      } else out.push(...findSecrets(v, p));
    }
  }
  return out;
}

function replaceUrls(v: unknown, map: readonly [string, string][]): unknown {
  if (typeof v === "string") {
    let s = v;
    for (const [from, to] of map) s = s.split(from).join(to);
    return s;
  }
  if (Array.isArray(v)) return v.map((x) => replaceUrls(x, map));
  if (isRecord(v)) {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) o[k] = replaceUrls(x, map);
    return o;
  }
  return v;
}

function stripIds(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(stripIds);
  if (isRecord(v)) {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) if (k !== "id" && k !== "containerId") o[k] = stripIds(x);
    return o;
  }
  return v;
}

function maskedElsewhere(v: unknown, path: string, findings: Finding[]): unknown {
  if (typeof v === "string") {
    if (v !== MASK) return v;
    findings.push(finding("unmapped_secret", path, "A masked secret has no placeholder mapping."));
    return "${UNMAPPED_SECRET}";
  }
  if (Array.isArray(v)) return v.map((x, i) => maskedElsewhere(x, `${path}[${i}]`, findings));
  if (isRecord(v)) {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) o[k] = maskedElsewhere(x, `${path}.${k}`, findings);
    return o;
  }
  return v;
}

export function sanitizeRealm(exported: unknown, opts: SanitizeOptions): { realm: Record<string, unknown>; findings: Finding[] } {
  const findings: Finding[] = [];
  if (!isRecord(exported)) return { realm: {}, findings: [finding("not_a_realm", "$", "The export is not a JSON object.")] };
  const realm = clone(exported);

  // Users: humans are never exported; service-account users keep only their role mappings.
  if (Array.isArray(realm["users"])) {
    const accounts = records(realm["users"])
      .filter((u) => typeof u["serviceAccountClientId"] === "string")
      .map((u) => {
        const kept: Record<string, unknown> = { username: u["username"], enabled: u["enabled"] ?? true, serviceAccountClientId: u["serviceAccountClientId"] };
        if (u["realmRoles"] !== undefined) kept["realmRoles"] = u["realmRoles"];
        if (u["clientRoles"] !== undefined) kept["clientRoles"] = u["clientRoles"];
        return kept;
      });
    if (accounts.length > 0) realm["users"] = accounts;
    else delete realm["users"];
  }

  // Keys are generated fresh in each environment.
  if (isRecord(realm["components"])) {
    delete realm["components"]["org.keycloak.keys.KeyProvider"];
  }

  // Client secrets → placeholders; creation timestamps dropped.
  realm["clients"] = records(realm["clients"]).map((c) => {
    const clientId = typeof c["clientId"] === "string" ? c["clientId"] : "?";
    const secret = c["secret"];
    if (typeof secret === "string" && secret !== "" && !PLACEHOLDER.test(secret)) {
      const mapped = opts.secretPlaceholders[clientId];
      if (mapped) c["secret"] = placeholder(mapped);
      else {
        findings.push(finding("unmapped_secret", `$.clients[${clientId}].secret`, `Client ${clientId} has a secret without a placeholder mapping.`));
        c["secret"] = "${UNMAPPED_SECRET}";
      }
    }
    if (isRecord(c["attributes"])) delete c["attributes"]["client.secret.creation.time"];
    return c;
  });
  if (isRecord(realm["smtpServer"]) && realm["smtpServer"]["password"] === MASK) realm["smtpServer"]["password"] = "${KC_SMTP_PASSWORD}";

  // Flow bindings: remember which flow each override points to before ids are dropped (critique M8).
  const aliasById = new Map<string, string>();
  for (const f of records(realm["authenticationFlows"])) {
    if (typeof f["id"] === "string" && typeof f["alias"] === "string") aliasById.set(f["id"], f["alias"]);
  }
  const bindings: { client: Record<string, unknown>; kind: string; alias: string | undefined }[] = [];
  for (const c of records(realm["clients"])) {
    const o = c["authenticationFlowBindingOverrides"];
    if (!isRecord(o)) continue;
    for (const [kind, id] of Object.entries(o)) bindings.push({ client: c, kind, alias: typeof id === "string" ? aliasById.get(id) : undefined });
  }

  const urlPairs = Object.entries(opts.urlMap).sort((a, b) => b[0].length - a[0].length);
  const stripped = stripIds(replaceUrls(realm, urlPairs)) as Record<string, unknown>;
  const out = maskedElsewhere(stripped, "$", findings) as Record<string, unknown>;
  if (isRecord(out["attributes"]) && out["attributes"]["frontendUrl"] !== undefined) out["attributes"]["frontendUrl"] = "${KEYCLOAK_URL}";

  // Fixed ids on the bound flows, and the overrides rewritten to them.
  for (const f of records(out["authenticationFlows"])) {
    const fixed = typeof f["alias"] === "string" ? FIXED_FLOW_IDS[f["alias"]] : undefined;
    if (fixed) f["id"] = fixed;
  }
  const outClients = records(out["clients"]);
  for (const b of bindings) {
    const clientId = b.client["clientId"];
    const target = outClients.find((c) => c["clientId"] === clientId);
    const overrides = target?.["authenticationFlowBindingOverrides"];
    if (!isRecord(overrides)) continue;
    const fixed = b.alias ? FIXED_FLOW_IDS[b.alias] : undefined;
    if (fixed && records(out["authenticationFlows"]).some((f) => f["alias"] === b.alias)) overrides[b.kind] = fixed;
    else {
      delete overrides[b.kind];
      findings.push(finding("unbound_flow", `$.clients[${String(clientId)}].authenticationFlowBindingOverrides.${b.kind}`, `The ${b.kind} binding points to a flow without a fixed id (${b.alias ?? "unknown"}); it was removed.`));
    }
  }
  return { realm: out, findings };
}

// ---------------------------------------------------------------------------------------------------------------
// Production overrides (§11.1). Idempotent: entries are upserted by alias / clientId / username.

interface ExecSpec {
  authenticator?: string;
  flowAlias?: string;
  requirement: "REQUIRED" | "ALTERNATIVE" | "CONDITIONAL";
  config?: string;
}

function exec(spec: ExecSpec, priority: number): Record<string, unknown> {
  const sub = spec.flowAlias !== undefined;
  const e: Record<string, unknown> = { requirement: spec.requirement, priority, authenticatorFlow: sub, autheticatorFlow: sub, userSetupAllowed: false };
  if (spec.authenticator) e["authenticator"] = spec.authenticator;
  if (sub) e["flowAlias"] = spec.flowAlias;
  if (spec.config) e["authenticatorConfig"] = spec.config;
  return e;
}

function flow(alias: string, description: string, topLevel: boolean, executions: ExecSpec[], id?: string): Record<string, unknown> {
  const f: Record<string, unknown> = { alias, description, providerId: "basic-flow", topLevel, builtIn: false, authenticationExecutions: executions.map((e, i) => exec(e, (i + 1) * 10)) };
  return id ? { id, ...f } : f;
}

const PORTAL_FLOWS = [
  flow("portal browser", "Portal: password (LoA 1), OTP when the client asks acr=mfa (LoA 2)", true, [
    { authenticator: "auth-cookie", requirement: "ALTERNATIVE" },
    { flowAlias: "portal forms", requirement: "ALTERNATIVE" },
  ], PORTAL_BROWSER_FLOW_ID),
  flow("portal forms", "Portal sign-in levels", false, [
    { flowAlias: "portal level 1", requirement: "CONDITIONAL" },
    { flowAlias: "portal level 2", requirement: "CONDITIONAL" },
  ]),
  flow("portal level 1", "Level of authentication 1: password", false, [
    { authenticator: "conditional-level-of-authentication", requirement: "REQUIRED", config: "portal loa 1" },
    { authenticator: "auth-username-password-form", requirement: "REQUIRED" },
  ]),
  flow("portal level 2", "Level of authentication 2: one-time code", false, [
    { authenticator: "conditional-level-of-authentication", requirement: "REQUIRED", config: "portal loa 2" },
    { authenticator: "auth-otp-form", requirement: "REQUIRED" },
  ]),
];
const VIJOR_FLOWS = [
  flow("vijor browser", "Staff: password; one-time code for the admin role (D26)", true, [
    { authenticator: "auth-cookie", requirement: "ALTERNATIVE" },
    { flowAlias: "vijor forms", requirement: "ALTERNATIVE" },
  ], VIJOR_BROWSER_FLOW_ID),
  flow("vijor forms", "Username and password, OTP for admins", false, [
    { authenticator: "auth-username-password-form", requirement: "REQUIRED" },
    { flowAlias: "vijor admin otp", requirement: "CONDITIONAL" },
  ]),
  flow("vijor admin otp", "OTP when the user has the admin role", false, [
    { authenticator: "conditional-user-role", requirement: "REQUIRED", config: "vijor admin role" },
    { authenticator: "auth-otp-form", requirement: "REQUIRED" },
  ]),
];
const AUTH_CONFIGS = [
  { alias: "portal loa 1", config: { "loa-condition-level": "1", "loa-max-age": "36000" } },
  { alias: "portal loa 2", config: { "loa-condition-level": "2", "loa-max-age": "43200" } },
  { alias: "vijor admin role", config: { condUserRole: "admin", negate: "false" } },
];

export const PRODUCTION_EVENT_TYPES = [
  "LOGIN",
  "LOGIN_ERROR",
  "LOGOUT",
  "LOGOUT_ERROR",
  "CODE_TO_TOKEN_ERROR",
  "CLIENT_LOGIN_ERROR",
  "UPDATE_TOTP",
  "REMOVE_TOTP",
  "UPDATE_CREDENTIAL",
  "REMOVE_CREDENTIAL",
  "UPDATE_PASSWORD",
  "UPDATE_PASSWORD_ERROR",
];

const VIJOR_OPS_CLIENT = {
  clientId: "vijor-ops",
  name: "Vijor ops (backups, admin republish)",
  enabled: true,
  publicClient: false,
  protocol: "openid-connect",
  clientAuthenticatorType: "client-secret",
  secret: "${VIJOR_OPS_SECRET}",
  standardFlowEnabled: false,
  implicitFlowEnabled: false,
  directAccessGrantsEnabled: false,
  serviceAccountsEnabled: true,
  fullScopeAllowed: false,
  defaultClientScopes: ["roles", "vijor-account"],
  optionalClientScopes: [],
};
const OPS_REALM_ROLES = ["admin"];
// view-clients and query-groups: Keycloak's partial export (exportClients=true&exportGroupsAndRoles=true) requires
// them besides view-realm (found on the first staging backup, 2026-11-08: HTTP 403 without them).
const OPS_MGMT_ROLES = ["view-realm", "manage-realm", "view-clients", "query-groups"];

/** Removes a top-level flow and every sub-flow and authenticator config it references (recursively). */
function removeFlowTree(flows: Record<string, unknown>[], configs: Record<string, unknown>[], alias: string): void {
  const i = flows.findIndex((f) => f["alias"] === alias);
  if (i < 0) return;
  const [f] = flows.splice(i, 1);
  for (const e of records(f?.["authenticationExecutions"])) {
    if (typeof e["authenticatorConfig"] === "string") {
      const ci = configs.findIndex((c) => c["alias"] === e["authenticatorConfig"]);
      if (ci >= 0) configs.splice(ci, 1);
    }
    if (typeof e["flowAlias"] === "string") removeFlowTree(flows, configs, e["flowAlias"]);
  }
}

function upsertBy(list: Record<string, unknown>[], key: string, entry: Record<string, unknown>): void {
  const i = list.findIndex((x) => x[key] === entry[key]);
  if (i >= 0) list.splice(i, 1);
  list.push(entry);
}

function withAll(list: unknown, add: readonly string[]): string[] {
  const cur = Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
  return [...cur, ...add.filter((a) => !cur.includes(a))];
}

export function applyProductionOverrides(realm: Record<string, unknown>): Record<string, unknown> {
  const r = clone(realm);
  Object.assign(r, {
    sslRequired: "external",
    registrationAllowed: false,
    resetPasswordAllowed: true,
    rememberMe: true,
    loginWithEmailAllowed: true,
    duplicateEmailsAllowed: false,
    verifyEmail: false,
    passwordPolicy: "length(12) and notUsername and notEmail and passwordHistory(3) and maxLength(128)",
    bruteForceProtected: true,
    failureFactor: 8,
    waitIncrementSeconds: 60,
    maxFailureWaitSeconds: 900,
    maxDeltaTimeSeconds: 43200,
    permanentLockout: false,
    ssoSessionIdleTimeout: 28800,
    ssoSessionMaxLifespan: 36000,
    ssoSessionIdleTimeoutRememberMe: 2592000,
    ssoSessionMaxLifespanRememberMe: 2592000,
    accessTokenLifespan: 300,
    offlineSessionIdleTimeout: 2592000,
    eventsEnabled: true,
    eventsExpiration: 7776000,
    enabledEventTypes: PRODUCTION_EVENT_TYPES,
    adminEventsEnabled: true,
    adminEventsDetailsEnabled: false,
    smtpServer: {
      host: "${KC_SMTP_HOST}",
      port: "${KC_SMTP_PORT}",
      from: "${KC_SMTP_FROM}",
      fromDisplayName: "Vijor Networks",
      user: "${KC_SMTP_USER}",
      password: "${KC_SMTP_PASSWORD}",
      starttls: "true",
      auth: "true",
      ssl: "false",
    },
    otpPolicyType: "totp",
    otpPolicyAlgorithm: "HmacSHA1",
    otpPolicyDigits: 6,
    otpPolicyPeriod: 30,
    otpPolicyLookAheadWindow: 1,
    otpPolicyCodeReusable: false,
    browserFlow: "vijor browser",
  });
  const attributes = isRecord(r["attributes"]) ? r["attributes"] : {};
  attributes["acr.loa.map"] = JSON.stringify({ pwd: 1, mfa: 2 });
  r["attributes"] = attributes;

  const flows = records(r["authenticationFlows"]);
  const configs = records(r["authenticatorConfig"]);
  for (const alias of ["portal browser", "vijor browser"]) removeFlowTree(flows, configs, alias);
  for (const f of [...PORTAL_FLOWS, ...VIJOR_FLOWS]) upsertBy(flows, "alias", clone(f));
  for (const c of AUTH_CONFIGS) upsertBy(configs, "alias", clone(c));
  r["authenticationFlows"] = flows;
  r["authenticatorConfig"] = configs;

  const clients = records(r["clients"]);
  for (const c of clients) {
    if (c["clientId"] === "portal") {
      c["authenticationFlowBindingOverrides"] = { ...(isRecord(c["authenticationFlowBindingOverrides"]) ? c["authenticationFlowBindingOverrides"] : {}), browser: PORTAL_BROWSER_FLOW_ID };
      c["attributes"] = { ...(isRecord(c["attributes"]) ? c["attributes"] : {}), "default.acr.values": "pwd" };
    }
    if (c["clientId"] === "erp" || c["clientId"] === "portal" || c["clientId"] === "tecnico") c["defaultClientScopes"] = withAll(c["defaultClientScopes"], ["acr"]);
  }
  const existingOps = clients.find((c) => c["clientId"] === "vijor-ops");
  upsertBy(clients, "clientId", { ...(existingOps ?? {}), ...clone(VIJOR_OPS_CLIENT) });
  r["clients"] = clients;

  const users = records(r["users"]);
  upsertBy(users, "username", {
    username: "service-account-vijor-ops",
    enabled: true,
    serviceAccountClientId: "vijor-ops",
    realmRoles: [...OPS_REALM_ROLES],
    clientRoles: { "realm-management": [...OPS_MGMT_ROLES] },
  });
  r["users"] = users;

  // Client scope mappings of vijor-ops: the same roles, else the token omits them (fullScopeAllowed=false, M7).
  const scopeMappings = records(r["scopeMappings"]);
  upsertBy(scopeMappings, "client", { client: "vijor-ops", roles: [...OPS_REALM_ROLES] });
  r["scopeMappings"] = scopeMappings;
  const csm = isRecord(r["clientScopeMappings"]) ? r["clientScopeMappings"] : {};
  const mgmt = records(csm["realm-management"]);
  upsertBy(mgmt, "client", { client: "vijor-ops", roles: [...OPS_MGMT_ROLES] });
  csm["realm-management"] = mgmt;
  r["clientScopeMappings"] = csm;
  return r;
}
