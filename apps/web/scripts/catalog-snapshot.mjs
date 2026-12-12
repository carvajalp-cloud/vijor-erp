#!/usr/bin/env node
/**
 * Phase 13: the public site renders the catalogue from a snapshot taken at build time (no ISR, no private network to
 * catalogo). Writes src/generated/catalog-snapshot.json (gitignored).
 *
 *   node scripts/catalog-snapshot.mjs                 fetch from CATALOG_SNAPSHOT_URL (e.g. https://api.vijornetworks.com/catalogo/v1)
 *                                                     or CATALOGO_URL + /api/v1; a failure stops the build (the live site stays as it is)
 *   node scripts/catalog-snapshot.mjs --ensure        write an empty snapshot only when none exists (typecheck, unit tests)
 *   node scripts/catalog-snapshot.mjs --fixture <f>   copy a fixture (e2e against the Worker preview)
 *   CATALOG_SNAPSHOT_FIXTURE=<f>                      same as --fixture, for builds started by OpenNext (e2e, demo)
 *   CATALOG_SNAPSHOT_OPTIONAL=1                       on a fetch failure write an empty snapshot instead of failing
 *                                                     (fail-closed: no price, no promise is shown)
 *
 * Only public catalogue answers are read (the same ones the site always rendered): never a cost or a margin.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(here, "../src/generated/catalog-snapshot.json");
const ENDPOINTS = ["plans", "promotions", "addons", "services", "products", "flags"];

export function emptySnapshot(source = "empty") {
  return { generatedAt: null, source, plans: [], promotions: [], addons: [], services: [], products: [], flags: [] };
}

/** Base URL of the public catalogue API, without a trailing slash. */
export function baseUrl(env = process.env) {
  const explicit = env.CATALOG_SNAPSHOT_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, "");
  const internal = env.CATALOGO_URL?.trim();
  return internal ? `${internal.replace(/\/+$/, "")}/api/v1` : null;
}

export async function fetchSnapshot(base, fetchImpl = fetch) {
  const out = { generatedAt: new Date().toISOString(), source: base.replace(/^https?:\/\//, "").split("/")[0] };
  for (const name of ENDPOINTS) {
    const res = await fetchImpl(`${base}/${name}`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
    const body = await res.json();
    if (!Array.isArray(body)) throw new Error(`${name}: not a list`);
    out[name] = body;
  }
  // a catalogue without plans or flags is not a catalogue: refuse rather than publish an empty site
  if (out.flags.length === 0) throw new Error("flags: empty list");
  return out;
}

function write(snapshot) {
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, `${JSON.stringify(snapshot, null, 2)}\n`);
}

async function main(argv) {
  if (argv.includes("--ensure")) {
    if (!existsSync(OUT)) write(emptySnapshot());
    return 0;
  }
  const fx = argv.indexOf("--fixture");
  const envFixture = process.env.CATALOG_SNAPSHOT_FIXTURE?.trim();
  if (fx !== -1 || envFixture) {
    const file = fx !== -1 ? argv[fx + 1] : envFixture;
    if (!file) throw new Error("--fixture needs a file");
    write({ ...JSON.parse(readFileSync(resolve(file), "utf8")), source: "fixture" });
    console.log(`[catalog-snapshot] fixture ${file}`);
    return 0;
  }
  const base = baseUrl();
  try {
    if (!base) throw new Error("set CATALOG_SNAPSHOT_URL (or CATALOGO_URL)");
    const snap = await fetchSnapshot(base);
    write(snap);
    console.log(`[catalog-snapshot] ${snap.source}: ${ENDPOINTS.map((n) => `${n} ${snap[n].length}`).join(", ")}`);
    return 0;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (process.env.CATALOG_SNAPSHOT_OPTIONAL === "1") {
      console.warn(`[catalog-snapshot] ${msg} — empty snapshot (CATALOG_SNAPSHOT_OPTIONAL=1)`);
      write(emptySnapshot("empty-optional"));
      return 0;
    }
    console.error(`[catalog-snapshot] ${msg} — build stopped (the published site is unchanged)`);
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      console.error(err);
      process.exit(1);
    },
  );
}
