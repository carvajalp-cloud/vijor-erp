import { connect } from "node:net";

import { Inject, Injectable } from "@nestjs/common";
import { ENV } from "@vijor/service-kit";

import { type ProbeOutcome, parseTarget } from "../domain/link.js";

import type { MonitoreoEnv } from "./env.js";
import { codeOf, isTimeout, networkReason, timeoutReason } from "./net-errors.js";

/**
 * Link probes from the monitoreo host (decision 12): `http` = any HTTP answer within the timeout (the link carries
 * traffic, whatever the status code; redirects are not followed), `tcp` = a completed TCP handshake. ICMP is
 * deferred (needs CAP_NET_RAW). A probe never throws; it runs outside any transaction (F11.2). Failure reasons are
 * Spanish (`net-errors.ts`): they become `link_monitors.last_error`, which the ERP shows as is.
 */
export async function probeTarget(
  target: string,
  method: "http" | "tcp",
  timeoutMs: number,
): Promise<ProbeOutcome> {
  const parsed = parseTarget(target, method);
  // same wording as the 400 `invalid_target` of the HTTP layer; the domain's English reason stays internal
  if (!parsed.ok) return { kind: "fail", error: invalidTargetReason(method) };
  if (method === "tcp") return probeTcp(parsed.host, parsed.port, timeoutMs);
  return probeHttp(parsed.url ?? target.trim(), parsed.host, parsed.port, timeoutMs);
}

/**
 * `fetch` (undici) refuses the WHATWG "bad ports" (9, 21, 25, 53, 5060, 6000, 10080, …) locally, before any packet
 * leaves: `TypeError("fetch failed", { cause: Error("bad port") })`. Such an http monitor could never be up.
 */
export function isBlockedPort(err: unknown): boolean {
  const cause = err instanceof Error ? err.cause : undefined;
  return cause instanceof Error && cause.message === "bad port";
}

function invalidTargetReason(method: "http" | "tcp"): string {
  return `destino no válido: se espera ${method === "http" ? "una URL http(s)://" : "host:puerto"}`;
}

/** Certificate problems happen after the peer answered the TLS handshake: the link is up (self-signed routers). */
const TLS_CERT_CODES = /CERT|SELF_SIGNED|UNABLE_TO_VERIFY/;

/** Maps a `fetch` rejection to a probe outcome. */
export function classifyHttpError(err: unknown, timeoutMs: number, latencyMs: number): ProbeOutcome {
  if (!isTimeout(err)) {
    const code = codeOf(err instanceof Error ? err.cause : undefined) ?? codeOf(err);
    if (code !== undefined && TLS_CERT_CODES.test(code)) return { kind: "ok", latencyMs };
  }
  return { kind: "fail", error: networkReason(err, timeoutMs) };
}

async function probeHttp(url: string, host: string, port: number, timeoutMs: number): Promise<ProbeOutcome> {
  const started = performance.now();
  try {
    const res = await fetch(url, {
      method: "GET",
      redirect: "manual",
      headers: { "user-agent": "vijor-monitoreo/1 (link probe)" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const latencyMs = Math.round(performance.now() - started);
    await res.body?.cancel().catch(() => undefined);
    return { kind: "ok", latencyMs };
  } catch (err) {
    // a port fetch refuses: a TCP handshake still tells whether the link carries traffic (no false "down")
    if (isBlockedPort(err)) return probeTcp(host.replace(/^\[(.*)\]$/, "$1"), port, timeoutMs);
    return classifyHttpError(err, timeoutMs, Math.round(performance.now() - started));
  }
}

function probeTcp(host: string, port: number, timeoutMs: number): Promise<ProbeOutcome> {
  return new Promise((resolve) => {
    const started = performance.now();
    let settled = false;
    const socket = connect({ host, port });
    const finish = (outcome: ProbeOutcome): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(outcome);
    };
    const timer = setTimeout(() => finish({ kind: "fail", error: timeoutReason(timeoutMs) }), timeoutMs);
    socket.once("connect", () => finish({ kind: "ok", latencyMs: Math.round(performance.now() - started) }));
    socket.once("error", (err) => finish({ kind: "fail", error: networkReason(err, timeoutMs) }));
  });
}

/** Runs `fn` over `items` with at most `limit` calls in flight (the probe pass uses 10); results keep input order. */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return results;
}

/** Injectable face of the probes, with the timeout and the control target from the env (N20). */
@Injectable()
export class Prober {
  constructor(@Inject(ENV) private readonly env: MonitoreoEnv) {}

  probe(target: string, method: "http" | "tcp"): Promise<ProbeOutcome> {
    return probeTarget(target, method, this.env.LINK_PROBE_TIMEOUT_MS);
  }

  /** The control target, probed once per pass: when it fails every customer outcome is `skipped`. */
  probeControl(): Promise<ProbeOutcome> {
    return probeTarget(this.env.LINK_CONTROL_TARGET, "http", this.env.LINK_PROBE_TIMEOUT_MS);
  }
}
