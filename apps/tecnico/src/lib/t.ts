import messages from "../../messages/es-PA.json";

/** Every text a technician reads lives in messages/es-PA.json (CLAUDE.md, CONTRACT §10.6). Code imports `t`, never literals. */
export const t = messages;
export type Messages = typeof messages;

/** Fills `{name}` placeholders: `fill(t.sync.pendingMany, { n: 3 })` → "3 cambios pendientes". */
export function fill(template: string, vars: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{(\w+)\}/g, (whole, key: string) => {
    const value = vars[key];
    return value === undefined ? whole : String(value);
  });
}

/** "Todo enviado" · "1 cambio pendiente" · "N cambios pendientes" (SyncBadge, §10.4). */
export function pendingLabel(count: number): string {
  if (count <= 0) return t.sync.synced;
  return count === 1 ? t.sync.pendingOne : fill(t.sync.pendingMany, { n: count });
}

/** The re-login banner: with the count while changes wait, the session line alone when nothing is queued. */
export function needsLoginText(unsent: number): string {
  return unsent > 0 ? fill(t.sync.needsLogin, { n: unsent }) : t.sync.sessionExpired;
}

const errorLines: Readonly<Record<string, string>> = t.errors;

/** One Spanish line per error code (§4.0 codes plus the client-side ones); `fallback` (a server detail) otherwise. */
export function errorText(code: string | undefined, fallback?: string): string {
  return (code ? errorLines[code] : undefined) ?? fallback ?? t.errors.unknown;
}
