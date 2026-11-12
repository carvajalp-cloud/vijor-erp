/** CONTRACT §6.5: retry schedules of the customer push and of the pending webhook deliveries. */
const MIN_MS = 60_000;
const TRANSIENT_MIN = [1, 2, 5, 10, 30] as const;

export type FailureKind = "transitorio" | "permanente";

/** After the `attempts`-th failed push: transitorio 1→+1 min, 2→+2, 3→+5, 4→+10, 5→+30, ≥6→+60; permanente +60. */
export function nextPushAttempt(attempts: number, now: Date, kind: FailureKind): Date {
  if (kind === "permanente") return new Date(now.getTime() + 60 * MIN_MS);
  const minutes = attempts >= 1 && attempts <= TRANSIENT_MIN.length ? TRANSIENT_MIN[attempts - 1]! : attempts < 1 ? 1 : 60;
  return new Date(now.getTime() + minutes * MIN_MS);
}

/** A pending delivery: every minute for its first 10 attempts, then every 10 minutes; dropped after `retryHours`. */
export function deliveryDue(receivedAt: Date, attempts: number, now: Date, retryHours: number): { retryAt: Date } | "descartar" {
  if (now.getTime() - receivedAt.getTime() >= retryHours * 60 * MIN_MS) return "descartar";
  return { retryAt: new Date(now.getTime() + (attempts < 10 ? 1 : 10) * MIN_MS) };
}

export type HttpOutcome = "ok" | FailureKind;

/** 2xx ok; 408, 425, 429, 5xx, timeout and network errors are transient; any other answer is permanent. */
export function classifyHttp(status: number | "timeout" | "red"): HttpOutcome {
  if (status === "timeout" || status === "red") return "transitorio";
  if (status >= 200 && status < 300) return "ok";
  if (status === 408 || status === 425 || status === 429 || status >= 500) return "transitorio";
  return "permanente";
}
