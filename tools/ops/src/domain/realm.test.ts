import { describe, expect, it } from "vitest";

import {
  applyProductionOverrides,
  DEFAULT_SECRET_PLACEHOLDERS,
  DEFAULT_URL_MAP,
  findSecrets,
  PORTAL_BROWSER_FLOW_ID,
  sanitizeRealm,
  VIJOR_BROWSER_FLOW_ID,
} from "./realm.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- free-form realm JSON in fixtures
type J = Record<string, any>;
const MASK = "**********";
const OPTS = { secretPlaceholders: DEFAULT_SECRET_PLACEHOLDERS, urlMap: DEFAULT_URL_MAP };

function exportFixture(): J {
  return {
    id: "realm-uuid",
    realm: "vijor",
    passwordPolicy: "length(8)",
    webAuthnPolicyPasswordlessRpEntityName: "keycloak",
    users: [
      { id: "u1", username: "admin@vijor.test", credentials: [{ type: "password", secretData: "{\"value\":\"h\"}", credentialData: "{}" }] },
      { id: "u2", username: "service-account-clientes-service", serviceAccountClientId: "clientes-service", realmRoles: ["default-roles-vijor"], clientRoles: { "realm-management": ["view-users"] } },
    ],
    roles: { realm: [{ id: "r1", name: "admin", containerId: "realm-uuid" }] },
    components: {
      "org.keycloak.keys.KeyProvider": [{ id: "k1", providerId: "rsa-generated", config: { privateKey: ["MII"], certificate: ["MII"] } }],
      "org.keycloak.userprofile.UserProfileProvider": [{ id: "up1", providerId: "declarative-user-profile", config: { "kc.user.profile.config": ["{}"] } }],
    },
    clients: [
      { id: "c1", clientId: "erp", publicClient: true, redirectUris: ["https://erp.vijor.test/*", "http://localhost:3101/*"], attributes: { "post.logout.redirect.uris": "https://erp.vijor.test/*##http://localhost:3101/*" } },
      { id: "c2", clientId: "portal", publicClient: true, redirectUris: ["https://portal.vijor.test/*"], authenticationFlowBindingOverrides: { browser: "flow-portal-random" } },
      { id: "c3", clientId: "clientes-service", publicClient: false, secret: MASK, attributes: { "client.secret.creation.time": "1730000000", "tls.client.certificate.bound.access.tokens": "false" } },
      { id: "c4", clientId: "tecnico", publicClient: true, redirectUris: ["http://localhost:3103/*"], defaultClientScopes: ["roles", "acr"] },
    ],
    authenticationFlows: [
      { id: "flow-portal-random", alias: "portal browser", topLevel: true, authenticationExecutions: [{ authenticator: "auth-cookie", requirement: "ALTERNATIVE" }] },
      { id: "flow-builtin", alias: "browser", topLevel: true, builtIn: true, authenticationExecutions: [] },
    ],
    attributes: { frontendUrl: "http://localhost:8080" },
  };
}

function idsOutsideFlows(v: unknown, path = "$"): string[] {
  if (Array.isArray(v)) return v.flatMap((x, i) => idsOutsideFlows(x, `${path}[${i}]`));
  if (v && typeof v === "object") {
    return Object.entries(v).flatMap(([k, x]) => {
      const here = `${path}.${k}`;
      const own = (k === "id" || k === "containerId") && !/^\$\.authenticationFlows\[\d+\]\.id$/.test(here) ? [here] : [];
      return [...own, ...idsOutsideFlows(x, here)];
    });
  }
  return [];
}

describe("sanitizeRealm (CONTRACT §11.1, §13.1.6)", () => {
  it("T-RLM1 human users are removed (service accounts keep only role mappings)", () => {
    const humansOnly = { realm: "vijor", users: [{ username: "a@vijor.test", credentials: [] }] };
    expect(sanitizeRealm(humansOnly, OPTS).realm).not.toHaveProperty("users");
    const { realm } = sanitizeRealm(exportFixture(), OPTS);
    expect(realm["users"]).toEqual([
      { username: "service-account-clientes-service", enabled: true, serviceAccountClientId: "clientes-service", realmRoles: ["default-roles-vijor"], clientRoles: { "realm-management": ["view-users"] } },
    ]);
  });
  it("T-RLM2 key providers are dropped, other components kept", () => {
    const { realm } = sanitizeRealm(exportFixture(), OPTS);
    expect(realm["components"]).toEqual({ "org.keycloak.userprofile.UserProfileProvider": [{ providerId: "declarative-user-profile", config: { "kc.user.profile.config": ["{}"] } }] });
  });
  it("T-RLM3 a masked secret becomes its placeholder", () => {
    const { realm, findings } = sanitizeRealm(exportFixture(), OPTS);
    const c = (realm["clients"] as J[]).find((x) => x["clientId"] === "clientes-service");
    expect(c?.["secret"]).toBe("${CLIENTES_SERVICE_SECRET}");
    expect(c?.["attributes"]).toEqual({ "tls.client.certificate.bound.access.tokens": "false" });
    expect(findings).toEqual([]);
    const already = sanitizeRealm({ clients: [{ clientId: "vijor-ops", secret: "plain" }] }, { ...OPTS, secretPlaceholders: { "vijor-ops": "${VIJOR_OPS_SECRET}" } });
    expect((already.realm["clients"] as J[])[0]?.["secret"]).toBe("${VIJOR_OPS_SECRET}");
  });
  it("T-RLM4 an unmapped masked secret is a finding", () => {
    const fx = exportFixture();
    fx["clients"].push({ clientId: "other", secret: MASK });
    fx["identityProviders"] = [{ alias: "x", config: { clientSecret: MASK } }];
    fx["smtpServer"] = { host: "h", password: MASK };
    const { realm, findings } = sanitizeRealm(fx, OPTS);
    expect(findings.map((f) => [f.code, f.severity])).toEqual([
      ["unmapped_secret", "error"],
      ["unmapped_secret", "error"],
    ]);
    expect((realm["clients"] as J[]).find((x) => x["clientId"] === "other")?.["secret"]).toBe("${UNMAPPED_SECRET}");
    expect(realm["smtpServer"]).toEqual({ host: "h", password: "${KC_SMTP_PASSWORD}" });
  });
  it("T-RLM5 URLs become placeholders", () => {
    const { realm } = sanitizeRealm(exportFixture(), OPTS);
    const clients = realm["clients"] as J[];
    expect(clients[0]?.["redirectUris"]).toEqual(["${ERP_URL}/*", "${ERP_URL}/*"]);
    expect(clients[0]?.["attributes"]).toEqual({ "post.logout.redirect.uris": "${ERP_URL}/*##${ERP_URL}/*" });
    expect(clients[3]?.["redirectUris"]).toEqual(["${TECNICO_URL}/*"]);
    expect(realm["attributes"]).toEqual({ frontendUrl: "${KEYCLOAK_URL}" });
  });
  it("T-RLM6 ids and containerIds are removed everywhere", () => {
    const { realm } = sanitizeRealm(exportFixture(), OPTS);
    expect(idsOutsideFlows(realm)).toEqual([]);
    expect((realm["authenticationFlows"] as J[])[1]).not.toHaveProperty("id");
  });
  it("T-RLM8 the sanitized fixture has no secret", () => {
    expect(findSecrets(sanitizeRealm(exportFixture(), OPTS).realm)).toEqual([]);
  });
  it("T-RLM9 findSecrets paths", () => {
    expect(findSecrets({ smtpServer: { password: "x1" } })).toEqual(["$.smtpServer.password"]);
    expect(findSecrets({ a: [{ secret: "s" }, { secret: "${S}" }, { secret: "" }, { secret: "true" }] })).toEqual(["$.a[0].secret"]);
  });
  it("T-RLM10 bound flows keep fixed ids", () => {
    const { realm, findings } = sanitizeRealm(exportFixture(), OPTS);
    const portal = (realm["clients"] as J[]).find((x) => x["clientId"] === "portal");
    expect(portal?.["authenticationFlowBindingOverrides"]).toEqual({ browser: PORTAL_BROWSER_FLOW_ID });
    const flows = realm["authenticationFlows"] as J[];
    expect(flows.find((f) => f["alias"] === "portal browser")?.["id"]).toBe(PORTAL_BROWSER_FLOW_ID);
    expect(findings).toEqual([]);
    const fx = exportFixture();
    fx["clients"][0]["authenticationFlowBindingOverrides"] = { direct_grant: "flow-builtin", browser: "missing" };
    const r2 = sanitizeRealm(fx, OPTS);
    expect(r2.findings.map((f) => f.code)).toEqual(["unbound_flow", "unbound_flow"]);
    expect((r2.realm["clients"] as J[])[0]?.["authenticationFlowBindingOverrides"]).toEqual({});
  });
  it("rejects a non-object export", () => {
    expect(sanitizeRealm([], OPTS).findings.map((f) => f.code)).toEqual(["not_a_realm"]);
  });
});

describe("applyProductionOverrides (CONTRACT §11.1, §11.2)", () => {
  const prod = (): J => applyProductionOverrides(sanitizeRealm(exportFixture(), OPTS).realm);

  it("T-RLM7 overrides are present and idempotent", () => {
    const r = prod();
    expect(r).toMatchObject({
      sslRequired: "external",
      registrationAllowed: false,
      passwordPolicy: "length(12) and notUsername and notEmail and passwordHistory(3) and maxLength(128)",
      bruteForceProtected: true,
      failureFactor: 8,
      ssoSessionIdleTimeout: 28800,
      accessTokenLifespan: 300,
      eventsEnabled: true,
      adminEventsEnabled: true,
      otpPolicyDigits: 6,
      otpPolicyPeriod: 30,
      browserFlow: "vijor browser",
    });
    expect(r["smtpServer"]).toMatchObject({ host: "${KC_SMTP_HOST}", password: "${KC_SMTP_PASSWORD}", starttls: "true", auth: "true" });
    expect(JSON.parse(r["attributes"]["acr.loa.map"] as string)).toEqual({ pwd: 1, mfa: 2 });
    const flows = r["authenticationFlows"] as J[];
    const aliases = flows.map((f) => String(f["alias"]));
    expect(aliases).toEqual(expect.arrayContaining(["browser", "portal browser", "portal forms", "portal level 1", "portal level 2", "vijor browser", "vijor forms", "vijor admin otp"]));
    expect(aliases.filter((a) => a === "portal browser")).toHaveLength(1);
    expect(flows.find((f) => f["alias"] === "vijor browser")?.["id"]).toBe(VIJOR_BROWSER_FLOW_ID);
    expect(flows.find((f) => f["alias"] === "portal level 2")?.["authenticationExecutions"].map((e: J) => String(e["authenticator"]))).toEqual(["conditional-level-of-authentication", "auth-otp-form"]);
    expect((r["authenticatorConfig"] as J[]).map((c) => String(c["alias"]))).toEqual(["portal loa 1", "portal loa 2", "vijor admin role"]);
    const clients = r["clients"] as J[];
    const portal = clients.find((c) => c["clientId"] === "portal");
    expect(portal?.["authenticationFlowBindingOverrides"]).toEqual({ browser: PORTAL_BROWSER_FLOW_ID });
    expect(portal?.["attributes"]).toEqual({ "default.acr.values": "pwd" });
    expect(portal?.["defaultClientScopes"]).toEqual(["acr"]);
    expect(clients.find((c) => c["clientId"] === "tecnico")?.["defaultClientScopes"]).toEqual(["roles", "acr"]);
    const ops = clients.find((c) => c["clientId"] === "vijor-ops");
    expect(ops).toMatchObject({ serviceAccountsEnabled: true, standardFlowEnabled: false, directAccessGrantsEnabled: false, fullScopeAllowed: false, secret: "${VIJOR_OPS_SECRET}" });
    expect((r["users"] as J[]).find((u) => u["serviceAccountClientId"] === "vijor-ops")).toMatchObject({ realmRoles: ["admin"], clientRoles: { "realm-management": ["view-realm", "manage-realm", "view-clients", "query-groups"] } });
    expect(r["scopeMappings"]).toEqual([{ client: "vijor-ops", roles: ["admin"] }]);
    expect(r["clientScopeMappings"]).toEqual({ "realm-management": [{ client: "vijor-ops", roles: ["view-realm", "manage-realm", "view-clients", "query-groups"] }] });
    expect(JSON.stringify(applyProductionOverrides(r))).toBe(JSON.stringify(r));
    expect(findSecrets(r)).toEqual([]);
  });
  it("works on an empty realm", () => {
    const r = applyProductionOverrides({});
    expect(r["clients"]).toHaveLength(1);
    expect(r["attributes"]).toEqual({ "acr.loa.map": '{"pwd":1,"mfa":2}' });
  });
});
