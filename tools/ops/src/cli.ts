/**
 * `@vijor/ops` command line (CONTRACT §9.1). Exit codes: 0 ok · 1 failed check · 2 usage or missing precondition.
 * Backup-family commands read the environment of §9.2 (`src/env.ts`); check/render commands read files only.
 */
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

import { parseResolve } from "./adapters/http.js";
import { CheckFailedError, PreconditionError, errorText, formatBytes, stderrLogger } from "./adapters/support.js";
import { createTarget } from "./adapters/target.js";
import { runAdmin } from "./commands/admin.js";
import { flagBool, flagString, parseArgs, type ParsedArgs } from "./commands/args.js";
import { runBackup } from "./commands/backup.js";
import { runCaddyDiff } from "./commands/caddy-diff.js";
import { parseEnvName, parseTopology, runComposeCheck } from "./commands/compose-check.js";
import { parseSelectors, type OpsContext } from "./commands/context.js";
import { OpsMetrics, clockFromEnv, runDaemon } from "./commands/daemon.js";
import { runDashboardsCheck } from "./commands/dashboards-check.js";
import { drillOrFail } from "./commands/drill.js";
import { runEnvCheck } from "./commands/env-check.js";
import { runEnvFill } from "./commands/env-fill.js";
import { printFindings, readInput } from "./commands/output.js";
import { runParity } from "./commands/parity.js";
import { runRealmSanitize } from "./commands/realm-sanitize.js";
import { runRedirectsCheck } from "./commands/redirects-check.js";
import { runRenderKuma } from "./commands/render-kuma.js";
import { DEFAULT_AM_TEMPLATE, renderAlertmanager, runRenderObs } from "./commands/render-obs.js";
import { runRenderRedirects } from "./commands/render-redirects.js";
import { runRestoreReplace } from "./commands/restore.js";
import { retentionTable, runRetention } from "./commands/retention.js";
import { fileList, loadAllow, runSecretScan, trackedFiles } from "./commands/secret-scan.js";
import { runVerify } from "./commands/verify.js";
import { cleanEnv, loadOpsEnv, type OpsEnv } from "./env.js";

export const USAGE = `usage: ops <command> [options]        exit 0 ok · 1 failed check · 2 usage / missing precondition

backups (environment: CONTRACT §9.2)
  backup   [--only pg:<db>,globals,garage:<bucket>,keycloak] [--no-retention] [--json]
  verify   [--set <id|latest>] [--no-decrypt]
  drill    [--set <id|latest>] [--only …] [--report-dir <dir>]
  restore  --mode drill|replace [--set <id|latest>] [--only …] [--confirm <BACKUP_ENV>] [--drop-previous]
  retention [--dry-run]
  daemon                                   (scheduler + /healthz + /metrics on OPS_METRICS_PORT)
  metrics                                  (prints the ops metric names, zero values)
  admin <service> <METHOD> <path> [--body <json>] [--base-url <url>]

renderers and checks (files only)
  render-obs --out <dir> [--rules <file>] [--am-template <file>]     (alias render-alertmanager: stdout)
  render-redirects [--check] [--csv <file>] [--out <file>]
  render-kuma --apex <apex> [--skip a,b] [--in <file>] [--out <file>]
  realm-sanitize <in.json> <out.json>
  compose-check <config.json|-> --env staging|prod --topology T1|T2
  env-check <compose.yml…> --template <.env.x.example> [--env prod|staging]
  env-fill <.env.x.example> [--keep a,b]
  secret-scan [--files-from -|<list file>] [--allow <file>] [paths…]
  dashboards-check <dir>
  parity --base <url> [--sitemap] [--paths a,b] [--resolve host:443:ip] [--insecure]
  redirects-check --base <url> [--csv <file>] [--resolve host:443:ip] [--insecure]
  caddy-diff <current> <cutover>
`;

type Out = (s: string) => void;

function backupContext(source: NodeJS.ProcessEnv = process.env): OpsContext {
  const r = loadOpsEnv(source);
  if (!r.ok) throw new PreconditionError(`invalid environment:\n  ${r.errors.join("\n  ")}`);
  return { env: r.env, target: createTarget(r.env), now: () => new Date(), log: stderrLogger };
}

function selectors(args: ParsedArgs) {
  const only = args.lists.only ?? [];
  try {
    return only.length > 0 ? parseSelectors(only) : null;
  } catch (e) {
    throw new PreconditionError(errorText(e));
  }
}

function need(value: string | undefined, what: string): string {
  if (!value) throw new PreconditionError(`missing ${what}\n\n${USAGE}`);
  return value;
}

function findingsExit(label: string, findings: Parameters<typeof printFindings>[1], out: Out): number {
  return printFindings(label, findings, out) > 0 ? 1 : 0;
}

async function dispatch(args: ParsedArgs, out: Out): Promise<number> {
  const cmd = args.command;
  const p = args.positionals;
  switch (cmd) {
    case "backup": {
      const ctx = backupContext();
      const only = selectors(args);
      const r = await runBackup(ctx, { only });
      let retention = "skipped";
      if (!r.partial && !flagBool(args, "no-retention")) {
        const rr = await runRetention(ctx, { dryRun: false });
        retention = `keep ${rr.plan.keep.length}, deleted ${rr.plan.delete.length}`;
      }
      if (flagBool(args, "json")) out(`${JSON.stringify({ ...r, retention })}\n`);
      else out(`backup OK ${r.key} items=${r.items} bytes=${r.bytes} (${formatBytes(r.bytes)}) duration=${Math.round(r.durationMs / 1000)}s partial=${r.partial} retention: ${retention}\n`);
      return 0;
    }
    case "verify": {
      const ctx = backupContext();
      const r = await runVerify(ctx, { set: flagString(args, "set"), decrypt: !flagBool(args, "no-decrypt") });
      out(`verify ${r.setId}: ${r.items} items, decrypted=${r.decrypted}\n`);
      return findingsExit(`verify ${r.setId}`, r.findings, out);
    }
    case "drill": {
      const ctx = backupContext();
      const r = await drillOrFail(ctx, { set: flagString(args, "set"), only: selectors(args), reportDir: flagString(args, "report-dir") });
      out(r.markdown);
      return 0;
    }
    case "restore": {
      const mode = flagString(args, "mode");
      const ctx = backupContext();
      if (mode === "drill") {
        const r = await drillOrFail(ctx, { set: flagString(args, "set"), only: selectors(args), reportDir: flagString(args, "report-dir") });
        out(r.markdown);
        return 0;
      }
      if (mode !== "replace") throw new PreconditionError("restore needs --mode drill|replace");
      const rows = await runRestoreReplace(ctx, {
        confirm: flagString(args, "confirm"),
        set: flagString(args, "set"),
        only: selectors(args),
        dropPrevious: flagBool(args, "drop-previous"),
      });
      for (const r of rows) out(`${r.ok ? "OK    " : "FALLÓ "} ${r.key} ${r.note}\n`);
      return 0;
    }
    case "retention": {
      const ctx = backupContext();
      const r = await runRetention(ctx, { dryRun: flagBool(args, "dry-run") });
      out(`${retentionTable(r.plan)}\n${r.dryRun ? "dry run: nothing deleted" : `deleted ${r.deletedObjects} objects`}\n`);
      return 0;
    }
    case "daemon": {
      const ctx = backupContext();
      await runDaemon(ctx, clockFromEnv(ctx.env));
      return 0;
    }
    case "metrics": {
      out(new OpsMetrics("local").render());
      return 0;
    }
    case "admin": {
      const r = loadOpsEnv({ BACKUP_ENV: "prod", ...cleanEnv(process.env), OPS_CLOCK: undefined });
      if (!r.ok) throw new PreconditionError(`invalid environment:\n  ${r.errors.join("\n  ")}`);
      const env: OpsEnv = r.env;
      const res = await runAdmin(env, { service: need(p[0], "<service>"), method: need(p[1], "<METHOD>"), path: need(p[2], "<path>"), body: flagString(args, "body"), baseUrl: flagString(args, "base-url") });
      out(`HTTP ${res.status}\n${res.body}\n`);
      return 0;
    }
    case "render-obs": {
      const r = await runRenderObs({ out: need(flagString(args, "out"), "--out <dir>"), rules: flagString(args, "rules"), amTemplate: flagString(args, "am-template") });
      out(`render-obs OK: alertmanager.yml, rules/vijor.rules.yml, targets/vijor-services.json (absent: ${r.absent.join(",") || "none"})\n`);
      return 0;
    }
    case "render-alertmanager": {
      out(renderAlertmanager(await readFile(flagString(args, "am-template") ?? DEFAULT_AM_TEMPLATE, "utf8"), process.env));
      return 0;
    }
    case "render-redirects": {
      const r = await runRenderRedirects({ check: flagBool(args, "check"), csv: flagString(args, "csv"), out: flagString(args, "out") });
      const errors = printFindings(`render-redirects (${r.entries} entries)`, r.findings, out);
      if (r.upToDate === false) {
        out("render-redirects --check: the snippet differs from the render of the CSV (run ops render-redirects)\n");
        return 1;
      }
      if (r.upToDate === true) out("render-redirects --check: snippet up to date\n");
      if (r.written) out("render-redirects: snippet written\n");
      return errors > 0 ? 1 : 0;
    }
    case "render-kuma": {
      const r = await runRenderKuma({ apex: need(flagString(args, "apex"), "--apex <apex>"), skip: args.lists.skip ?? [], input: flagString(args, "in") });
      const dest = flagString(args, "out");
      if (dest) {
        await writeFile(dest, r.json, { mode: 0o644 });
        out(`render-kuma: ${r.monitors} monitors written to ${dest} (dropped: ${r.dropped.join(", ") || "none"})\n`);
      } else out(r.json);
      return 0;
    }
    case "realm-sanitize": {
      const findings = await runRealmSanitize(need(p[0], "<in.json>"), need(p[1], "<out.json>"));
      return findingsExit("realm-sanitize", findings, out);
    }
    case "compose-check": {
      const findings = await runComposeCheck(need(p[0], "<config.json|->"), parseEnvName(flagString(args, "env")), parseTopology(flagString(args, "topology")));
      return findingsExit("compose-check", findings, out);
    }
    case "env-check": {
      if (p.length === 0) throw new PreconditionError(`env-check needs at least one compose file\n\n${USAGE}`);
      const envFlag = flagString(args, "env");
      const findings = await runEnvCheck(p, need(flagString(args, "template"), "--template <file>"), envFlag ? parseEnvName(envFlag) : null);
      return findingsExit("env-check", findings, out);
    }
    case "env-fill": {
      const r = await runEnvFill(need(p[0], "<example>"), args.lists.keep ?? []);
      out(r.text.endsWith("\n") ? r.text : `${r.text}\n`);
      return 0;
    }
    case "secret-scan": {
      // `--files-from -` reads the list from stdin, `--files-from <file>` from that file (one path per line or NUL).
      const listFrom = flagString(args, "files-from");
      if (args.flags["files-from"] === true) throw new PreconditionError("secret-scan --files-from needs `-` or a list file");
      const files = listFrom !== undefined ? fileList(await readInput(listFrom)) : p.length > 0 ? p : await trackedFiles();
      const r = await runSecretScan(files, await loadAllow(flagString(args, "allow")));
      return findingsExit(`secret-scan (${r.scanned} files)`, r.findings, out);
    }
    case "dashboards-check": {
      const r = await runDashboardsCheck(need(p[0], "<dir>"));
      return findingsExit(`dashboards-check (${r.files} files)`, r.findings, out);
    }
    case "parity": {
      const resolve = flagString(args, "resolve");
      const r = await runParity({
        base: need(flagString(args, "base"), "--base <url>"),
        sitemap: flagBool(args, "sitemap"),
        paths: args.lists.paths ?? [],
        resolve: resolve ? parseResolve(resolve) : null,
        insecure: flagBool(args, "insecure"),
      });
      return findingsExit(`parity (${r.pages} pages)`, r.findings, out);
    }
    case "redirects-check": {
      const resolve = flagString(args, "resolve");
      const r = await runRedirectsCheck({
        base: need(flagString(args, "base"), "--base <url>"),
        csv: flagString(args, "csv"),
        resolve: resolve ? parseResolve(resolve) : null,
        insecure: flagBool(args, "insecure"),
      });
      return findingsExit(`redirects-check (${r.checked} redirects)`, r.findings, out);
    }
    case "caddy-diff": {
      const findings = await runCaddyDiff(need(p[0], "<current>"), need(p[1], "<cutover>"));
      return findingsExit("caddy-diff", findings, out);
    }
    case undefined:
    case "help":
    case "--help":
      out(USAGE);
      return cmd === undefined ? 2 : 0;
    default:
      throw new PreconditionError(`unknown command: ${cmd}\n\n${USAGE}`);
  }
}

export async function main(argv: readonly string[], out: Out = (s) => process.stdout.write(s), err: Out = (s) => process.stderr.write(s)): Promise<number> {
  const args = parseArgs(argv);
  if (flagBool(args, "help")) {
    out(USAGE);
    return 0;
  }
  try {
    return await dispatch(args, out);
  } catch (e) {
    if (e instanceof PreconditionError) {
      err(`ops: ${e.message}\n`);
      return 2;
    }
    err(`ops: ${errorText(e)}\n`);
    if (!(e instanceof CheckFailedError) && process.env.OPS_DEBUG === "1" && e instanceof Error && e.stack) err(`${e.stack}\n`);
    return 1;
  }
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (e: unknown) => {
      process.stderr.write(`ops: ${errorText(e)}\n`);
      process.exitCode = 1;
    },
  );
}
