/**
 * Phase O3 — the self-diagnosis' own connection test, run in the visitor's browser against this Worker
 * (/api/autodiagnostico/ping|descarga|subida). The numbers go to the ERP for the vendedora; the page never shows
 * them to the customer (no promises about the service).
 */
export interface ConnectionResult {
  downMbps: number | null;
  upMbps: number | null;
  latencyMs: number | null;
  jitterMs: number | null;
  lossPct: number | null;
  error?: string;
}

export const PING_COUNT = 10;
export const DOWNLOAD_SIZES = [250_000, 1_000_000, 4_000_000, 12_000_000, 25_000_000];
export const UPLOAD_SIZES = [250_000, 1_000_000, 4_000_000, 8_000_000];
/** Stop growing the sample once one transfer takes this long. */
export const TARGET_MS = 2_000;
export const BUDGET_MS = 9_000;

export function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Mean absolute difference between consecutive round trips. */
export function jitter(xs: number[]): number | null {
  if (xs.length < 2) return null;
  let sum = 0;
  for (let i = 1; i < xs.length; i++) sum += Math.abs(xs[i]! - xs[i - 1]!);
  return sum / (xs.length - 1);
}

export function mbps(bytes: number, ms: number): number | null {
  if (bytes <= 0 || ms <= 0) return null;
  return (bytes * 8) / (ms / 1000) / 1_000_000;
}

const round1 = (v: number | null) => (v === null ? null : Math.round(v * 10) / 10);

/** The latency part: the first round trip warms the connection and is dropped. */
export function latencyStats(samples: (number | null)[]): Pick<ConnectionResult, "latencyMs" | "jitterMs" | "lossPct"> {
  const ok = samples.filter((x): x is number => x !== null);
  const lost = samples.length - ok.length;
  const warm = ok.slice(1);
  return { latencyMs: round1(median(warm)), jitterMs: round1(jitter(warm)), lossPct: samples.length ? Math.round((lost / samples.length) * 1000) / 10 : null };
}

type Clock = () => number;

async function timed(clock: Clock, run: () => Promise<number>): Promise<{ bytes: number; ms: number } | null> {
  const t0 = clock();
  try {
    const bytes = await run();
    return { bytes, ms: clock() - t0 };
  } catch {
    return null;
  }
}

/** Grows the transfer until one takes TARGET_MS or the budget runs out; the last (largest) sample counts. */
async function grow(sizes: number[], clock: Clock, one: (size: number) => Promise<number>): Promise<number | null> {
  const start = clock();
  let best: number | null = null;
  for (const size of sizes) {
    const r = await timed(clock, () => one(size));
    if (!r) break;
    best = mbps(r.bytes, r.ms);
    if (r.ms >= TARGET_MS || clock() - start >= BUDGET_MS) break;
  }
  return round1(best);
}

export async function runConnectionTest(
  base = "/api/autodiagnostico",
  opts: { fetchImpl?: typeof fetch; clock?: Clock; onProgress?: (pct: number) => void } = {},
): Promise<ConnectionResult> {
  const f = opts.fetchImpl ?? fetch;
  const clock = opts.clock ?? (() => performance.now());
  const progress = opts.onProgress ?? (() => undefined);
  const bust = () => `r=${Math.random().toString(36).slice(2)}`;

  const pings: (number | null)[] = [];
  for (let i = 0; i < PING_COUNT; i++) {
    const r = await timed(clock, async () => {
      const res = await f(`${base}/ping?${bust()}`, { cache: "no-store", signal: AbortSignal.timeout(3000) });
      if (!res.ok) throw new Error(String(res.status));
      return 0;
    });
    pings.push(r ? r.ms : null);
    progress(Math.round(((i + 1) / PING_COUNT) * 20));
  }
  const lat = latencyStats(pings);
  if (pings.every((p) => p === null)) return { downMbps: null, upMbps: null, ...lat, error: "sin respuesta del servidor de prueba" };

  const downMbps = await grow(DOWNLOAD_SIZES, clock, async (size) => {
    const res = await f(`${base}/descarga?bytes=${size}&${bust()}`, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(String(res.status));
    return (await res.arrayBuffer()).byteLength;
  });
  progress(60);
  const upMbps = await grow(UPLOAD_SIZES, clock, async (size) => {
    const res = await f(`${base}/subida?${bust()}`, { method: "POST", body: new Uint8Array(size), cache: "no-store", signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(String(res.status));
    return size;
  });
  progress(100);
  return { downMbps, upMbps, ...lat, ...(downMbps === null ? { error: "la descarga de prueba no terminó" } : {}) };
}
