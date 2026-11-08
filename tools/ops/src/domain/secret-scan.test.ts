import { describe, expect, it } from "vitest";

import { AZURITE_DEV_KEY, globToRegExp, isAllowedDevValue, parseAllowList, scanText } from "./secret-scan.js";

// Positive samples are assembled at run time so this file never contains a secret-shaped literal itself.
const SAMPLES: Record<string, string> = {
  pem_private_key: "-----BEGIN " + "RSA PRIVATE KEY-----",
  azure_account_key: "AccountName=x;" + "AccountKey=" + "K".repeat(43) + "=",
  azure_sas: "https://a.blob.core.windows.net/c?sv=2022-11-02&" + "sig=" + "s".repeat(30),
  age_identity: "AGE-SECRET-KEY-" + "1" + "Q".repeat(58),
  meta_token: "EA" + "A" + "b".repeat(64),
  github_token: "gh" + "p_" + "a".repeat(36),
  stripe_like: "sk_" + "live_" + "c".repeat(20),
};
const codesOf = (path: string, text: string): string[] => scanText(path, text, []).map((f) => f.code);

describe("scanText (CONTRACT §13.1.7)", () => {
  Object.entries(SAMPLES).forEach(([code, sample], i) => {
    it(`T-SEC${i + 1} ${code} is found in any file`, () => {
      expect(codesOf("src/x.ts", `const a = "${sample}";`)).toEqual([code]);
    });
  });
  it("T-SEC8 the Azurite development key is allowed", () => {
    expect(codesOf("infra/compose/azurite.yml", `AZ: "DefaultEndpointsProtocol=http;AccountName=devstoreaccount1;AccountKey=${AZURITE_DEV_KEY}"`)).toEqual([]);
  });
  it("T-SEC9 Turnstile test secrets and dev defaults are allowed", () => {
    expect(codesOf("infra/compose/.env.rehearsal.example", "TURNSTILE_SECRET=1x0000000000000000000000000000000AA\nTURNSTILE_SECRET=2x0000000000000000000000000000000AA\n")).toEqual([]);
    expect(codesOf(".env.example", "PG_PASS_X=catalogo_dev_password\nKEYCLOAK_CLIENT_SECRET=clientes-service-dev-secret\nVIJOR_OPS_SECRET=vijor-ops-dev-secret\nKC_PASSWORD=vijor-dev-2026\nTOKEN=CHANGE_ME\n")).toEqual([]);
    expect(isAllowedDevValue("mesa_dev_password,")).toBe(true);
    expect(isAllowedDevValue("change-me-admin-pass")).toBe(true);
    expect(isAllowedDevValue("process.env.VIJOR_OPS_SECRET")).toBe(true);
    expect(isAllowedDevValue("DEV_USER_PASSWORD")).toBe(true);
    expect(isAllowedDevValue("process.argv[1],response:")).toBe(true);
    expect(isAllowedDevValue("?VIJOR_OPS_SECRET is required")).toBe(true);
    expect(isAllowedDevValue("-clientes-service-dev-secret")).toBe(true);
    expect(isAllowedDevValue("-RealLookingValue99")).toBe(false);
  });
  it("T-SEC10 assignments only in config-like files", () => {
    const line = "REDIS_PASSWORD=Sup3rS3cretValue!!\n";
    const f = scanText(".env.example", `# redis\n${line}`, []);
    expect(f.map((x) => [x.code, x.path])).toEqual([["assignment", ".env.example:2"]]);
    expect(f[0]?.message).not.toContain("Sup3r");
    expect(codesOf("src/redis.ts", line)).toEqual([]);
    expect(codesOf("infra/x.json", '{ "password": "abcdefghijklmnop" }')).toEqual(["assignment"]);
    expect(codesOf("infra/x.yml", "secret: ${GARAGE_RPC_SECRET:?}\napi_key: short\n")).toEqual([]);
    expect(codesOf("infra/compose/.env.production.example", "GRAPH_API_KEY=abcdefghijklmnopq\n")).toEqual(["assignment"]);
    expect(codesOf("infra/compose/.env.production.example", "WHATSAPP_TOKEN=\nNEXT_LINE_VALUE_abcdefghijkl=1\n")).toEqual([]);
    expect(codesOf("docker-compose.yml", "X: ${CLIENTES_SERVICE_SECRET:-clientes-service-dev-secret}\nY: ${A_SECRET:-Real0ne-Looking-Value}\n")).toEqual(["assignment"]);
  });
  it("allow rules silence a path and code", () => {
    const allow = parseAllowList("# fixture with a fake key\ndocs/fixtures/** pem_private_key\n\nscripts/*.sh *  # generated test data\n");
    expect(allow).toEqual([
      { pathGlob: "docs/fixtures/**", code: "pem_private_key", comment: "fixture with a fake key" },
      { pathGlob: "scripts/*.sh", code: "*", comment: "generated test data" },
    ]);
    expect(scanText("docs/fixtures/a/b.md", SAMPLES["pem_private_key"] ?? "", allow)).toEqual([]);
    expect(scanText("docs/other.md", SAMPLES["pem_private_key"] ?? "", allow)).toHaveLength(1);
    expect(scanText("scripts/x.sh", "TOKEN=abcdefghijklmnop", allow)).toEqual([]);
    expect(scanText("scripts/sub/x.sh", "TOKEN=abcdefghijklmnop", allow)).toHaveLength(1);
  });
  it("allow list syntax errors", () => {
    expect(() => parseAllowList("a/b pem_private_key\n")).toThrow("needs a comment");
    expect(() => parseAllowList("onlyone # c\n")).toThrow('expected "<path-glob> <code>"');
    expect(parseAllowList("")).toEqual([]);
  });
  it("globs", () => {
    expect(globToRegExp("**/*.json").test("a/b/c.json")).toBe(true);
    expect(globToRegExp("**/*.json").test("c.json")).toBe(true);
    expect(globToRegExp("a/**").test("a/b/c")).toBe(true);
    expect(globToRegExp("a/?.md").test("a/b.md")).toBe(true);
    expect(globToRegExp("a/?.md").test("a/bc.md")).toBe(false);
    expect(globToRegExp("a.b").test("axb")).toBe(false);
  });
  it("T-SEC11 bcrypt hashes (Caddy basic_auth) are found, plain and base64", () => {
    const hash = "$2" + "a$14$" + "Zk3".repeat(17) + "ab";
    expect(hash).toHaveLength(60);
    const caddy = `admin.example.com {\n\tbasic_auth {\n\t\tadmin ${hash}\n\t}\n}\n`;
    const f = scanText("infra/caddy/host/Caddyfile.current", caddy, []);
    expect(f.map((x) => [x.code, x.path])).toEqual([["bcrypt_hash", "infra/caddy/host/Caddyfile.current:3"]]);
    expect(f[0]?.message).not.toContain("Zk3");
    expect(codesOf("x.conf", `u ${"$2" + "b$10$" + "Q".repeat(53)}`)).toEqual(["bcrypt_hash"]);
    expect(codesOf("x.conf", `u ${"$2" + "y$12$" + "Q".repeat(53)}`)).toEqual(["bcrypt_hash"]);
    expect(codesOf("Caddyfile", `basicauth /* {\n  admin ${Buffer.from(hash).toString("base64")}\n}`)).toEqual(["bcrypt_hash"]);
    // Too short or a different scheme is not a bcrypt hash.
    expect(codesOf("x.conf", `u ${"$2" + "a$14$" + "Q".repeat(20)}`)).toEqual([]);
    expect(codesOf("x.conf", `u ${"$1" + "$abc$" + "Q".repeat(53)}`)).toEqual([]);
  });
  it("reports the line of each finding, sorted", () => {
    const text = `x\n${SAMPLES["github_token"] ?? ""}\n\n${SAMPLES["stripe_like"] ?? ""}\n`;
    expect(scanText("a.txt", text, []).map((f) => f.path)).toEqual(["a.txt:2", "a.txt:4"]);
  });
});
