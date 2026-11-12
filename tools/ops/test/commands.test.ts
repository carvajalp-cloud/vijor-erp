import { chmod, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { main } from "../src/cli.js";
import { adminUrl } from "../src/commands/admin.js";
import { mergeRefs } from "../src/commands/env-check.js";
import { fillEnv } from "../src/commands/env-fill.js";
import { runParity, sitemapPaths } from "../src/commands/parity.js";
import { locationPath } from "../src/commands/redirects-check.js";
import { renderKuma } from "../src/commands/render-kuma.js";
import { absentList, renderObs, runRenderObs } from "../src/commands/render-obs.js";
import { chooseReplaceSet } from "../src/commands/restore.js";
import { fileList, isBinary, runSecretScan, skipPath } from "../src/commands/secret-scan.js";
import type { SetInfo } from "../src/commands/sets.js";

describe("env-fill", () => {
  it("fills empty keys only; secrets get CHANGE_ME; --keep leaves keys empty", () => {
    const r = fillEnv("# c\nAPEX=vijornetworks.com\nPG_PASS_MESA=\nWHATSAPP_TOKEN=   # S9\nOTEL_ENDPOINT=\nSMTP_HOST=\n", ["OTEL_ENDPOINT"]);
    expect(r.text).toBe("# c\nAPEX=vijornetworks.com\nPG_PASS_MESA=CHANGE_ME\nWHATSAPP_TOKEN=CHANGE_ME # S9\nOTEL_ENDPOINT=\nSMTP_HOST=dummy\n");
    expect(r.filled).toEqual(["PG_PASS_MESA", "WHATSAPP_TOKEN", "SMTP_HOST"]);
  });

  it("uses the domain parser: quoted empties and `export` lines are empty, quoted values are kept", () => {
    const r = fillEnv('export REDIS_PASSWORD=\nSMTP_FROM=""\nAPEX="vijornetworks.com"\nENV_NAME=prod # fixed\n');
    expect(r.text).toBe('export REDIS_PASSWORD=CHANGE_ME\nSMTP_FROM=dummy\nAPEX="vijornetworks.com"\nENV_NAME=prod # fixed\n');
    expect(r.filled).toEqual(["REDIS_PASSWORD", "SMTP_FROM"]);
  });
});

describe("env-check refs merge", () => {
  it("required wins; default only when every file has one", () => {
    const m = mergeRefs([
      [{ name: "A", required: false, hasDefault: true }],
      [
        { name: "A", required: true, hasDefault: false },
        { name: "B", required: false, hasDefault: true },
      ],
    ]);
    expect(m).toEqual([
      { name: "A", required: true, hasDefault: false },
      { name: "B", required: false, hasDefault: true },
    ]);
  });
});

describe("render-obs", () => {
  const rules = 'groups:\n- name: v\n  rules:\n  - alert: A7\n    expr: jetstream_consumer_num_pending{ABSENT_CONSUMER_MATCHER} > 500\n    annotations:\n      runbook_url: RUNBOOK_BASE_URL/incident.md#a7\n';
  const am = "route:\n  receiver: notificaciones\nreceivers:\n- name: email\n  email_configs:\n  - to: ${ALERT_EMAIL_TO}\n";

  it("renders the three outputs with ABSENT_COMPONENTS=mercadeo", () => {
    const r = renderObs({ rulesText: rules, amTemplate: am, vars: { RUNBOOK_BASE_URL: "https://example.test/runbooks/", ABSENT_COMPONENTS: "mercadeo", ALERT_EMAIL_TO: "ops@example.test" } });
    expect(r.alertmanager).toContain("to: ops@example.test");
    expect(r.rules).toContain('consumer_name!~"(mercadeo)-on-.+"');
    expect(r.rules).toContain("https://example.test/runbooks/incident.md#a7");
    const targets = JSON.parse(r.targets) as { targets: string[]; labels: { service: string } }[];
    expect(targets).toHaveLength(9);
    expect(targets.some((t) => t.labels.service === "mercadeo")).toBe(false);
  });

  it("no absent component → no matcher; missing variables fail", () => {
    const r = renderObs({ rulesText: rules, amTemplate: am, vars: { RUNBOOK_BASE_URL: "https://x.test", ALERT_EMAIL_TO: "a@x.test" } });
    expect(r.rules).toContain("jetstream_consumer_num_pending > 500");
    expect(JSON.parse(r.targets)).toHaveLength(10);
    expect(() => renderObs({ rulesText: rules, amTemplate: am, vars: { RUNBOOK_BASE_URL: "https://x.test" } })).toThrow(/ALERT_EMAIL_TO/);
    expect(() => renderObs({ rulesText: rules, amTemplate: am, vars: { ALERT_EMAIL_TO: "a@x.test" } })).toThrow(/RUNBOOK_BASE_URL/);
    expect(() => renderObs({ rulesText: rules, amTemplate: am, vars: { RUNBOOK_BASE_URL: "https://x.test", ALERT_EMAIL_TO: "a", ABSENT_COMPONENTS: "redis" } })).toThrow(/unknown/);
    expect(absentList(" mesa, ,integraciones ")).toEqual(["integraciones", "mesa"]);
  });

  it("writes world-readable files (644) and directories (755) for Prometheus/Alertmanager, also over old files", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ops-obs-"));
    const rulesFile = join(dir, "in.rules.yml");
    const amFile = join(dir, "am.tmpl");
    await writeFile(rulesFile, rules);
    await writeFile(amFile, am);
    const out = join(dir, "obs-config");
    const vars = { RUNBOOK_BASE_URL: "https://x.test/", ALERT_EMAIL_TO: "a@x.test" };
    await runRenderObs({ out, rules: rulesFile, amTemplate: amFile, vars });
    await writeFile(join(out, "alertmanager.yml"), "old", { mode: 0o600 }); // existing file keeps its mode on write
    await chmod(join(out, "rules"), 0o700); // a directory left with a private mode is opened up again
    await runRenderObs({ out, rules: rulesFile, amTemplate: amFile, vars });
    for (const f of ["alertmanager.yml", "rules/vijor.rules.yml", "targets/vijor-services.json"]) expect((await stat(join(out, f))).mode & 0o777).toBe(0o644);
    for (const d of ["", "rules", "targets"]) expect((await stat(join(out, d))).mode & 0o777).toBe(0o755);
    expect(await readFile(join(out, "alertmanager.yml"), "utf8")).toContain("to: a@x.test");
    await rm(dir, { recursive: true, force: true });
  });
});

describe("render-kuma", () => {
  const doc = JSON.stringify({
    version: "1.23.16",
    monitorList: [
      { name: "Sitio web", type: "http", url: "https://{APEX}/" },
      { name: "integraciones ready", type: "http", url: "http://integraciones:3000/health/ready" },
      { name: "mesa ready", type: "http", url: "http://mesa:3000/health/ready" },
    ],
  });
  it("replaces {APEX} and drops skipped components", () => {
    const r = renderKuma(doc, "vijornetworks.com", ["integraciones"]);
    expect(r.monitors).toBe(2);
    expect(r.dropped).toEqual(["integraciones ready"]);
    expect(r.json).toContain("https://vijornetworks.com/");
    expect(r.json).not.toContain("{APEX}");
    expect(() => renderKuma(doc, "not an apex", [])).toThrow(/--apex/);
  });
});

describe("secret-scan wrapper", () => {
  it("skips the lockfile and report JSON, detects binaries", () => {
    expect(skipPath("pnpm-lock.yaml")).toBe(true);
    expect(skipPath("docs/reports/x.json")).toBe(true);
    expect(skipPath("docs/reports/backup-verification-2026-11.md")).toBe(false);
    expect(isBinary(Buffer.from([0x50, 0x00, 0x4b]))).toBe(true);
    expect(isBinary(Buffer.from("text"))).toBe(false);
  });

  it("scans files and reports a private key", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ops-scan-"));
    const f = join(dir, "key.pem");
    await writeFile(f, `${"-".repeat(5)}BEGIN RSA PRIVATE KEY${"-".repeat(5)}\nabc\n`); // assembled: no PEM literal in the repo
    const g = join(dir, "ok.md");
    await writeFile(g, "nothing here");
    const r = await runSecretScan([f, g, join(dir, "missing.txt")], []);
    expect(r.scanned).toBe(2);
    expect(r.findings.map((x) => x.code)).toEqual(["pem_private_key"]);
    await rm(dir, { recursive: true, force: true });
  });

  it("fileList splits lines or NULs and drops blanks", () => {
    expect(fileList("a.ts\r\n\n  b.md  \n")).toEqual(["a.ts", "b.md"]);
    expect(fileList("a\0b\0")).toEqual(["a", "b"]);
  });

  it("`--files-from <file>` scans only the listed files (edge report: it used to scan every tracked file)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ops-scan-list-"));
    const bad = join(dir, "key.pem");
    await writeFile(bad, `${"-".repeat(5)}BEGIN ${"OPENSSH"} PRIVATE KEY${"-".repeat(5)}\nabc\n`); // assembled at run time
    const ok = join(dir, "ok.md");
    await writeFile(ok, "nothing here");
    const list = join(dir, "list.txt");
    await writeFile(list, `${ok}\n${bad}\n\n`);
    const out: string[] = [];
    await writeFile(join(dir, "empty.allow"), "");
    const code2 = await main(["secret-scan", "--files-from", list, "--allow", join(dir, "empty.allow")], (s) => out.push(s), () => undefined);
    const text = out.join("");
    expect(text).toContain("secret-scan (2 files): 1 error(s)");
    expect(text).toContain("pem_private_key");
    expect(code2).toBe(1);
    const noValue = await main(["secret-scan", "--files-from"], () => undefined, () => undefined);
    expect(noValue).toBe(2);
    await rm(dir, { recursive: true, force: true });
  });
});

describe("admin URL", () => {
  it("internal service URL, known services and absolute paths only", () => {
    expect(adminUrl({ service: "catalogo", method: "POST", path: "/api/v1/admin/republish" })).toBe("http://catalogo:3000/api/v1/admin/republish");
    expect(adminUrl({ service: "mesa", method: "POST", path: "/api/v1/admin/extra-visits/republish", baseUrl: "http://localhost:3013/" })).toBe(
      "http://localhost:3013/api/v1/admin/extra-visits/republish",
    );
    expect(() => adminUrl({ service: "redis", method: "GET", path: "/" })).toThrow(/unknown service/);
    expect(() => adminUrl({ service: "mesa", method: "GET", path: "http://evil" })).toThrow(/path/);
  });
});

describe("parity and redirects helpers", () => {
  it("sitemapPaths keeps paths of every <loc>", () => {
    expect(sitemapPaths("<urlset><url><loc>https://vijornetworks.com/</loc></url><url><loc> https://vijornetworks.com/internet </loc></url><url><loc>https://vijornetworks.com/</loc></url></urlset>")).toEqual([
      "/",
      "/internet",
    ]);
  });

  it("locationPath resolves absolute and relative Location headers", () => {
    expect(locationPath("https://x.test/soporte-ti", "https://x.test")).toBe("/soporte-ti");
    expect(locationPath("/privacidad", "https://x.test")).toBe("/privacidad");
    expect(locationPath(undefined, "https://x.test")).toBeNull();
  });

  let server: Server;
  let base = "";
  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === "/sitemap.xml") res.writeHead(200).end("<urlset><url><loc>https://vijornetworks.com/malo</loc></url></urlset>");
      else if (req.url === "/") res.writeHead(200, { "content-type": "text/html" }).end("<html><head><title>Vijor</title></head><body>ok</body></html>");
      else if (req.url === "/malo") res.writeHead(200).end("<html><head><title>x</title></head><body>localhost TEST cliente</body></html>");
      else res.writeHead(404).end();
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()));
  });

  it("parity fetches / and the sitemap and reports forbidden text", async () => {
    const r = await runParity({ base, sitemap: true, paths: ["/"] });
    expect(r.pages).toBe(2);
    const codes = r.findings.filter((f) => f.severity === "error").map((f) => `${f.code}`);
    expect(codes).toContain("forbidden_text");
    const missing = await runParity({ base, sitemap: false, paths: ["/nada"] });
    expect(missing.findings.map((f) => f.code)).toContain("status_not_200");
  });

  it("readme lists every command of the CLI", async () => {
    const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");
    for (const c of ["backup", "verify", "drill", "restore", "retention", "daemon", "admin", "render-obs", "render-redirects", "render-kuma", "realm-sanitize", "compose-check", "env-check", "env-fill", "secret-scan", "dashboards-check", "parity", "redirects-check", "caddy-diff"]) {
      expect(readme).toContain(`ops ${c}`);
    }
  });
});

describe("restore --mode replace set choice", () => {
  const item = (kind: string, name: string) => ({ kind, name, key: `${kind}/${name}` });
  const set = (id: string, items: ReturnType<typeof item>[], done = true): SetInfo => {
    const kinds = new Set(items.map((i) => i.kind));
    const full = done && ["pg", "pg_globals", "garage", "keycloak_realm"].every((k) => kinds.has(k));
    return { id, prefix: `staging/${id}/`, objects: [], bytes: 0, done, manifestText: null, full, manifest: { items } } as unknown as SetInfo;
  };
  const fullItems = [item("pg", "vijor_mesa"), item("pg", "vijor_catalogo"), item("pg_globals", "globals"), item("garage", "contratos"), item("keycloak_realm", "vijor")];
  const sets = [
    set("2026-11-09T0700Z", fullItems),
    set("2026-11-10T0700Z", fullItems),
    set("2026-11-10T0800Z", [item("pg", "vijor_catalogo")]), // newer partial `backup --only pg:vijor_catalogo`
    set("2026-11-10T0900Z", fullItems, false), // newest, not done
  ];

  it("latest without --only takes the newest FULL set, never a newer partial one", () => {
    expect(chooseReplaceSet(sets, undefined, null)?.id).toBe("2026-11-10T0700Z");
    expect(chooseReplaceSet(sets, "latest", [])?.id).toBe("2026-11-10T0700Z");
  });

  it("latest with --only takes the newest done set holding a selected item", () => {
    expect(chooseReplaceSet(sets, "latest", [{ kind: "pg", name: "vijor_catalogo" }])?.id).toBe("2026-11-10T0800Z");
    expect(chooseReplaceSet(sets, "latest", [{ kind: "pg", name: "vijor_mesa" }])?.id).toBe("2026-11-10T0700Z");
    expect(chooseReplaceSet(sets, "latest", [{ kind: "garage", name: null }])?.id).toBe("2026-11-10T0700Z");
    expect(chooseReplaceSet(sets, "latest", [{ kind: "pg", name: "vijor_nada" }])).toBeNull();
  });

  it("latest with a multi-item --only takes the newest set holding ALL of them, never a partial with only some", () => {
    const both = [{ kind: "pg", name: "vijor_catalogo" }, { kind: "pg", name: "vijor_mesa" }] as const;
    expect(chooseReplaceSet(sets, "latest", [...both])?.id).toBe("2026-11-10T0700Z");
    const mixed = [{ kind: "pg", name: "vijor_catalogo" }, { kind: "garage", name: "contratos" }] as const;
    expect(chooseReplaceSet(sets, "latest", [...mixed])?.id).toBe("2026-11-10T0700Z");
    expect(chooseReplaceSet(sets, "latest", [{ kind: "pg", name: "vijor_catalogo" }, { kind: "pg", name: "vijor_nada" }])).toBeNull();
    // a newer partial set holding every selected item is still preferred (newest data for those items)
    const withPair = [...sets.slice(0, 3), set("2026-11-10T0830Z", [item("pg", "vijor_catalogo"), item("pg", "vijor_mesa")]), sets[3] as SetInfo];
    expect(chooseReplaceSet(withPair, "latest", [...both])?.id).toBe("2026-11-10T0830Z");
    // a whole-kind selector (`pg`) needs a FULL set: the newer partial pair never stands for "every database"
    expect(chooseReplaceSet(withPair, "latest", [{ kind: "pg", name: null }])?.id).toBe("2026-11-10T0700Z");
    expect(chooseReplaceSet([sets[2] as SetInfo], "latest", [{ kind: "pg", name: null }])).toBeNull();
  });

  it("an explicit id must be done (partial allowed); no full set means null", () => {
    expect(chooseReplaceSet(sets, "2026-11-10T0800Z", null)?.id).toBe("2026-11-10T0800Z");
    expect(chooseReplaceSet(sets, "2026-11-10T0900Z", null)).toBeNull();
    expect(chooseReplaceSet([sets[2] as SetInfo], "latest", null)).toBeNull();
  });
});
