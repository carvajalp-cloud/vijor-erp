/**
 * Throttle of FAILED preference lookups per client IP (CONTRACT §5.5, M8). In memory, no dependency.
 *
 * - Only failures count: a token with a bad format, or one mercadeo answers 404 for.
 * - An IP with `limit` (30) failures inside the sliding window (60 s) is blocked: its next requests get 429 with the
 *   `invalid` text and mercadeo is not called, until the oldest failure leaves the window.
 * - A request with a valid token never records anything, so a burst of RFC 8058 one-click POSTs from one mail
 *   provider (Gmail, Outlook) after a campaign is never throttled.
 * - Memory is bounded: at most `maxKeys` IPs (the stalest are dropped first), at most `limit` timestamps per IP.
 */
export const FAILED_LOOKUP_LIMIT = 30;
export const FAILED_LOOKUP_WINDOW_MS = 60_000;
export const FAILED_LOOKUP_MAX_KEYS = 10_000;

export interface FailedLookupOptions {
  limit?: number | undefined;
  windowMs?: number | undefined;
  maxKeys?: number | undefined;
}

export class FailedLookupLimiter {
  private readonly hits = new Map<string, number[]>();
  readonly limit: number;
  readonly windowMs: number;
  readonly maxKeys: number;

  constructor(options: FailedLookupOptions = {}) {
    this.limit = options.limit ?? FAILED_LOOKUP_LIMIT;
    this.windowMs = options.windowMs ?? FAILED_LOOKUP_WINDOW_MS;
    this.maxKeys = options.maxKeys ?? FAILED_LOOKUP_MAX_KEYS;
  }

  private recent(ip: string, now: number): number[] {
    const list = this.hits.get(ip);
    if (!list) return [];
    const kept = list.filter((at) => at > now - this.windowMs && at <= now);
    if (kept.length === 0) this.hits.delete(ip);
    else if (kept.length !== list.length) this.hits.set(ip, kept);
    return kept;
  }

  /** Failures of this IP still inside the window. */
  count(ip: string, now: number = Date.now()): number {
    return this.recent(ip, now).length;
  }

  /** True when the IP already has `limit` failures in the window (the 31st request in a minute is refused). */
  isBlocked(ip: string, now: number = Date.now()): boolean {
    return this.recent(ip, now).length >= this.limit;
  }

  /** Records one failed lookup of this IP. */
  recordFailure(ip: string, now: number = Date.now()): void {
    const list = this.recent(ip, now);
    list.push(now);
    while (list.length > this.limit) list.shift();
    this.hits.delete(ip); // re-insert: Map order = least recently failed first
    this.hits.set(ip, list);
    this.evict(now);
  }

  /** Number of IPs tracked (tests, memory bound). */
  get size(): number {
    return this.hits.size;
  }

  private evict(now: number): void {
    if (this.hits.size <= this.maxKeys) return;
    for (const ip of [...this.hits.keys()]) this.recent(ip, now); // drop expired IPs first
    for (const ip of [...this.hits.keys()]) {
      if (this.hits.size <= this.maxKeys) break;
      this.hits.delete(ip);
    }
  }
}

/**
 * The client IP: the first address of `x-forwarded-for` (set by Caddy in front of the portal), else `x-real-ip`,
 * else `"local"` — Next.js 15 route handlers and server components do not expose the socket address, so direct
 * (non-proxied) callers share one bucket, which only happens on the dev server.
 */
export function clientIp(headers: Pick<Headers, "get">): string {
  const first = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (first) return first.slice(0, 64);
  const real = headers.get("x-real-ip")?.trim();
  if (real) return real.slice(0, 64);
  return "local";
}

const KEY = Symbol.for("vijor.portal.failedLookups");

/** One limiter per server process, shared by the page and the route handler (kept on globalThis across bundles). */
export function failedLookups(): FailedLookupLimiter {
  const g = globalThis as unknown as Record<symbol, FailedLookupLimiter | undefined>;
  let limiter = g[KEY];
  if (!limiter) {
    limiter = new FailedLookupLimiter();
    g[KEY] = limiter;
  }
  return limiter;
}
