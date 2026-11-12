/**
 * CONTRACT §6.7: monthly usage reported by NetOps (`usage.monthly`). The ERP bills extra users on `devicesCounted`
 * (clientes, D7/B1); `usersCounted` and `servers` are informative and stored here only.
 */
export interface UsageValues {
  usersCounted: number;
  devicesCounted: number;
  servers: number;
  detailUrl: string | null;
}

export type UsageDecision = { kind: "nuevo" } | { kind: "sin_cambio" } | { kind: "corregido"; revision: number };

export function usageDecision(prev: (UsageValues & { revision: number }) | null, next: UsageValues): UsageDecision {
  if (!prev) return { kind: "nuevo" };
  const same =
    prev.usersCounted === next.usersCounted &&
    prev.devicesCounted === next.devicesCounted &&
    prev.servers === next.servers &&
    (prev.detailUrl ?? null) === (next.detailUrl ?? null);
  return same ? { kind: "sin_cambio" } : { kind: "corregido", revision: prev.revision + 1 };
}

/** Panamá is UTC−5 all year: the calendar month of an instant there. */
export function panamaPeriod(at: Date): string {
  return new Date(at.getTime() - 5 * 60 * 60 * 1000).toISOString().slice(0, 7);
}

function monthIndex(period: string): number | null {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(period);
  if (!m) return null;
  return Number(m[1]) * 12 + (Number(m[2]) - 1);
}

/** "YYYY-MM" no more than 1 month after the current Panamá month and no more than 24 months before it. */
export function periodOk(period: string, now: Date): boolean {
  const p = monthIndex(period);
  const current = monthIndex(panamaPeriod(now));
  if (p === null || current === null) return false;
  return p - current <= 1 && current - p <= 24;
}
