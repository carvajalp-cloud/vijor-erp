#!/usr/bin/env node
// pnpm gen:service <name>  — scaffolds services/<name> from tools/gen-service/template (ADR-0007).
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const name = process.argv[2];
if (!name || !/^[a-z][a-z0-9-]{1,30}$/.test(name)) {
  console.error("usage: pnpm gen:service <name>   (lowercase, e.g. ventas, mesa, facturacion)");
  process.exit(64);
}
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const template = join(here, "template");
const target = join(root, "services", name);
if (existsSync(target)) {
  console.error(`services/${name} already exists`);
  process.exit(1);
}
cpSync(template, target, { recursive: true });

const title = name.charAt(0).toUpperCase() + name.slice(1);
// Port = 3010 + index. Phase 8 (ADR-0016): integraciones reuses 3014, the port of the retired monitoreo.
const port = 3010 + ["catalogo", "ventas", "clientes", "mesa", "integraciones", "notificaciones", "facturacion", "contabilidad", "mercadeo", "reportes"].indexOf(name);
const vars = { __NAME__: name, __TITLE__: title, __PORT__: String(port > 3009 ? port : 3099) };

function walk(dir) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full);
    else {
      let text = readFileSync(full, "utf8");
      for (const [k, v] of Object.entries(vars)) text = text.replaceAll(k, v);
      writeFileSync(full, text);
    }
  }
}
walk(target);
mkdirSync(join(target, "drizzle"), { recursive: true });

console.log(`services/${name} created (port ${vars.__PORT__}). Next:
  1. add the service to pnpm (automatic: it is under services/*) and run: corepack pnpm install
  2. edit src/infrastructure/db/schema.ts and run: pnpm --filter @vijor/${name} db:generate
  3. add a Caddy route (infra/caddy/*) and a compose service (compose.*.yml) when it should be reachable
  4. declare its events in packages/events/src/${name}.ts and the stream exists already (VIJOR_${name.toUpperCase()})`);
