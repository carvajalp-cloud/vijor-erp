/** What every backup-family command receives: validated env, target, clock and logger. */
import type { Logger } from "../adapters/support.js";
import type { BackupTarget } from "../adapters/target.js";
import type { OpsEnv } from "../env.js";

export interface OpsContext {
  env: OpsEnv;
  target: BackupTarget;
  now: () => Date;
  log: Logger;
}

export type ItemKind = "pg" | "pg_globals" | "garage" | "keycloak_realm";

export interface Selector {
  kind: ItemKind;
  name: string | null; // null = every item of the kind
}

/**
 * `--only` selectors: `pg:<db>`, `pg` (every database), `globals` | `pg_globals`, `garage:<bucket>`, `garage`,
 * `keycloak` | `keycloak_realm`.
 */
export function parseSelectors(list: readonly string[]): Selector[] {
  return list.map((raw) => {
    const [k = "", n] = raw.split(":", 2);
    const kind: ItemKind | null =
      k === "pg" ? "pg" : k === "globals" || k === "pg_globals" ? "pg_globals" : k === "garage" ? "garage" : k === "keycloak" || k === "keycloak_realm" ? "keycloak_realm" : null;
    if (!kind) throw new Error(`unknown --only selector: ${raw} (pg:<db>, globals, garage:<bucket>, keycloak)`);
    return { kind, name: n && n.length > 0 ? n : null };
  });
}

export function selected(selectors: readonly Selector[] | null, kind: ItemKind, name: string): boolean {
  if (!selectors || selectors.length === 0) return true;
  return selectors.some((s) => s.kind === kind && (s.name === null || s.name === name));
}

export function itemKey(kind: ItemKind, name: string): string {
  switch (kind) {
    case "pg":
      return `pg/${name}.dump.age`;
    case "pg_globals":
      return "pg/globals.sql.age";
    case "garage":
      return `garage/${name}.tar.age`;
    case "keycloak_realm":
      return `keycloak/realm-${name}.json.age`;
  }
}
