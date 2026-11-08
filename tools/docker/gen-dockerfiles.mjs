#!/usr/bin/env node
// Renders services/<svc>/Dockerfile and apps/<app>/Dockerfile from tools/docker/templates/* (CONTRACT §6.2, §6.3, D10).
//   node tools/docker/gen-dockerfiles.mjs           write the 14 Dockerfiles
//   node tools/docker/gen-dockerfiles.mjs --check   exit 1 (and list them) when any generated file differs or is missing
// The COPY list of workspace manifests is derived from pnpm-workspace.yaml, so a new package never breaks
// `pnpm install --frozen-lockfile` inside an image again (the Phase 5–6 importer drift). No dependency: node built-ins only.
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const TEMPLATES = join(ROOT, "tools", "docker", "templates");

/** Pinned base (CONTRACT §6.1): tag for humans, index digest pins. */
export const NODE_IMAGE =
  "node:22.23.4-alpine3.24@sha256:0e1754758c2df4cfa3e68d59e2e1b7374bb7fd9ea6328eaaacf15cc934af8202";

/** Services: V8 heap per service (§6.2: 224, contabilidad and mercadeo 192 — their P/S limits are the smallest). */
const SERVICE_HEAP = { contabilidad: 192, mercadeo: 192 };
const DEFAULT_SERVICE_HEAP = 224;

/** Next apps: port and healthcheck path (§6.3). */
const APPS = {
  web: { port: 3100, health: "/robots.txt" },
  erp: { port: 3101, health: "/login" },
  portal: { port: 3102, health: "/login" },
  tecnico: { port: 3103, health: "/login" },
};

/** Public build-time values of apps/web (inlined by Next). Required ones have no default and are checked in the build. */
const WEB_BUILD_ARGS = [
  { name: "NEXT_PUBLIC_SITE_URL", required: true },
  { name: "NEXT_PUBLIC_WHATSAPP", default: "50761124242" },
  { name: "NEXT_PUBLIC_TURNSTILE_SITE_KEY", required: true },
  { name: "NEXT_PUBLIC_ATTRIBUTION_STORAGE", default: "local" },
];

function packageManagerVersion() {
  const pm = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).packageManager ?? "";
  const m = /^pnpm@(\d+\.\d+\.\d+)/.exec(pm);
  if (!m) throw new Error(`root package.json packageManager is not pnpm@x.y.z: ${pm}`);
  return m[1];
}

/** Globs of pnpm-workspace.yaml (only the `- "dir/*"` and `- "dir"` forms are used in this repository). */
export function workspaceGlobs(text) {
  const globs = [];
  let inPackages = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "");
    if (/^packages:\s*$/.test(line)) { inPackages = true; continue; }
    if (/^\S/.test(line)) inPackages = false;
    const m = inPackages ? /^\s*-\s*["']?([^"'\s]+)["']?\s*$/.exec(line) : null;
    if (m) globs.push(m[1]);
  }
  if (globs.length === 0) throw new Error("pnpm-workspace.yaml: no package globs found");
  return globs;
}

/** Every importer directory (relative, POSIX, sorted) that has a package.json. */
export function importers() {
  const globs = workspaceGlobs(readFileSync(join(ROOT, "pnpm-workspace.yaml"), "utf8"));
  const out = new Set();
  for (const g of globs) {
    if (g.startsWith("!")) continue;
    if (g.endsWith("/*")) {
      const base = g.slice(0, -2);
      const abs = join(ROOT, base);
      if (!existsSync(abs)) continue;
      for (const d of readdirSync(abs, { withFileTypes: true })) {
        if (d.isDirectory() && existsSync(join(abs, d.name, "package.json"))) out.add(`${base}/${d.name}`);
      }
    } else if (!g.includes("*") && existsSync(join(ROOT, g, "package.json"))) {
      out.add(g.replace(/\/$/, ""));
    } else {
      throw new Error(`unsupported workspace glob: ${g}`);
    }
  }
  return [...out].sort();
}

function listDirs(base, pred) {
  return readdirSync(join(ROOT, base), { withFileTypes: true })
    .filter((d) => d.isDirectory() && pred(join(ROOT, base, d.name)))
    .map((d) => d.name)
    .sort();
}

function render(template, values) {
  let out = template;
  // a placeholder alone on its line that renders empty removes the whole line
  for (const [k, v] of Object.entries(values)) if (v === "") out = out.split(`\n@@${k}@@\n`).join("\n");
  for (const [k, v] of Object.entries(values)) out = out.split(`@@${k}@@`).join(v);
  const left = /@@[A-Z_]+@@/.exec(out);
  if (left) throw new Error(`unrendered placeholder ${left[0]}`);
  return out.replace(/[ \t]+\n/g, "\n");
}

export function renderAll() {
  const svcTpl = readFileSync(join(TEMPLATES, "service.Dockerfile"), "utf8").replace(/\r/g, "");
  const appTpl = readFileSync(join(TEMPLATES, "next-app.Dockerfile"), "utf8").replace(/\r/g, "");
  const pnpm = packageManagerVersion();
  const copies = importers()
    .map((d) => `COPY ${d}/package.json ${d}/`)
    .join("\n");
  const files = new Map();

  const services = listDirs("services", (p) => existsSync(join(p, "package.json")) && existsSync(join(p, "src", "main.ts")));
  for (const name of services) {
    files.set(
      `services/${name}/Dockerfile`,
      render(svcTpl, {
        NAME: name,
        NODE_IMAGE,
        PNPM_VERSION: pnpm,
        IMPORTER_COPIES: copies,
        HEAP: String(SERVICE_HEAP[name] ?? DEFAULT_SERVICE_HEAP),
      }),
    );
  }

  const apps = listDirs("apps", (p) => existsSync(join(p, "package.json")) && /next\.config\./.test(readdirSync(p).join(" ")));
  for (const name of apps) {
    const cfg = APPS[name];
    if (!cfg) throw new Error(`apps/${name}: no port/health entry in gen-dockerfiles.mjs APPS`);
    const isWeb = name === "web";
    const buildArgs = isWeb
      ? [
          ...WEB_BUILD_ARGS.map((a) => (a.default !== undefined ? `ARG ${a.name}=${a.default}` : `ARG ${a.name}`)),
          `ENV ${WEB_BUILD_ARGS.map((a) => `${a.name}=$${a.name}`).join(" ")}`,
          `RUN test -n "$NEXT_PUBLIC_SITE_URL" && test -n "$NEXT_PUBLIC_TURNSTILE_SITE_KEY" \\`,
          ` || { echo "web needs --build-arg NEXT_PUBLIC_SITE_URL and NEXT_PUBLIC_TURNSTILE_SITE_KEY (built per environment)" >&2; exit 1; }`,
        ].join("\n")
      : "";
    const runtimeCopies = ["public", "content"]
      .filter((d) => existsSync(join(ROOT, "apps", name, d)))
      .map((d) => `COPY --from=build --chown=10001:10001 /repo/apps/${name}/${d} ./apps/${name}/${d}`)
      .join("\n");
    files.set(
      `apps/${name}/Dockerfile`,
      render(appTpl, {
        NAME: name,
        NODE_IMAGE,
        PNPM_VERSION: pnpm,
        IMPORTER_COPIES: copies,
        PORT: String(cfg.port),
        HEALTH_PATH: cfg.health,
        BUILD_ARGS: buildArgs,
        RUNTIME_COPIES: runtimeCopies,
        HEADER_NOTE: isWeb
          ? "# NEXT_PUBLIC_* are inlined at build time: web is built per environment (vijor/web:<tag>-staging, -prod;\n# Phase 7 builds only vijor/web:p7-rehearsal) — tools/docker/build-images.sh passes the public values."
          : "",
      }),
    );
  }
  return files;
}

function main() {
  const check = process.argv.includes("--check");
  const files = renderAll();
  const differ = [];
  for (const [rel, content] of files) {
    const abs = join(ROOT, rel);
    const current = existsSync(abs) ? readFileSync(abs, "utf8").replace(/\r/g, "") : null;
    if (current === content) continue;
    differ.push(rel);
    if (!check) writeFileSync(abs, content);
  }
  if (check) {
    if (differ.length) {
      console.error(`gen-dockerfiles --check: ${differ.length} file(s) differ from the templates:\n  ${differ.join("\n  ")}`);
      console.error("run: node tools/docker/gen-dockerfiles.mjs");
      process.exit(1);
    }
    console.log(`gen-dockerfiles --check: ${files.size} Dockerfiles match the templates`);
    return;
  }
  console.log(`gen-dockerfiles: ${files.size} Dockerfiles (${differ.length} written${differ.length ? ": " + differ.join(", ") : ""})`);
}

if (relative(process.argv[1] ?? "", fileURLToPath(import.meta.url)) === "") main();
