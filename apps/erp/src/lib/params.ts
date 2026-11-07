/** Helpers for page `searchParams` and service query strings (CONTRACT §9.1: only non-empty values reach a service). */
export type SearchParams = Record<string, string | string[] | undefined>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The trimmed value of a single-valued search param; "" when absent or repeated. */
export function one(v: string | string[] | undefined): string {
  return typeof v === "string" ? v.trim() : "";
}

export function isUuid(v: string): boolean {
  return UUID.test(v);
}

/** `?a=1&b=2` built from the non-empty values only (empty selects never reach the strict DTOs); "" when none is left. */
export function qs(params: Record<string, string | number | boolean | null | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "") continue;
    q.set(k, String(v));
  }
  const s = q.toString();
  return s ? `?${s}` : "";
}
