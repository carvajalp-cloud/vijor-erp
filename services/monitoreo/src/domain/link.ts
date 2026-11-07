/**
 * Internet link monitors (CONTRACT §6.7, decision 12, N19): pure state machine of one monitor. A link goes
 * down after `failureThreshold` consecutive failed probes and comes back after `recoveryThreshold` consecutive
 * successes. The probe itself (http | tcp) lives in `infrastructure/prober.ts`.
 */
export type LinkStatus = "up" | "down" | "unknown";

export interface LinkCounters {
  status: LinkStatus;
  consecutiveFailures: number;
  consecutiveSuccesses: number;
}

/** `skipped`: the control target failed in this pass, so nothing is learnt about the customer link (N20). */
export type ProbeOutcome =
  { kind: "ok"; latencyMs: number } | { kind: "fail"; error: string } | { kind: "skipped" };

export interface LinkThresholds {
  failureThreshold: number;
  recoveryThreshold: number;
}

export interface LinkStep {
  next: LinkCounters;
  transition: "down" | "up" | null;
  /** The failure counter went 0 → 1 with this probe (the caller records `first_failure_at = now`). */
  firstFailure: boolean;
}

export function nextLinkState(s: LinkCounters, o: ProbeOutcome, cfg: LinkThresholds): LinkStep {
  if (o.kind === "skipped") return { next: { ...s }, transition: null, firstFailure: false };
  if (o.kind === "ok") {
    const successes = s.consecutiveSuccesses + 1;
    if (s.status !== "down") {
      return {
        next: { status: "up", consecutiveFailures: 0, consecutiveSuccesses: successes },
        transition: null,
        firstFailure: false,
      };
    }
    const recovered = successes >= cfg.recoveryThreshold;
    return {
      next: { status: recovered ? "up" : "down", consecutiveFailures: 0, consecutiveSuccesses: successes },
      transition: recovered ? "up" : null,
      firstFailure: false,
    };
  }
  const failures = s.consecutiveFailures + 1;
  const goesDown = s.status !== "down" && failures >= cfg.failureThreshold;
  return {
    next: { status: goesDown ? "down" : s.status, consecutiveFailures: failures, consecutiveSuccesses: 0 },
    transition: goesDown ? "down" : null,
    firstFailure: s.consecutiveFailures === 0,
  };
}

/** Whole minutes between the first failed probe and the recovery, rounded up, never negative. */
export function downtimeMinutes(downAt: Date, upAt: Date): number {
  return Math.max(0, Math.ceil((upAt.getTime() - downAt.getTime()) / 60_000));
}

/**
 * A1 (D30): "si el corte pasa de 6 h" = strictly more than the threshold (LINK_CREDIT_CLAIM_MIN_DOWNTIME_MIN, default
 * 360). When due, the recovery flags the incident once and `monitoreo.enlace.recuperado.v1` carries `creditClaim`.
 */
export function creditClaimDue(downtimeMin: number, thresholdMin: number): boolean {
  return downtimeMin > thresholdMin;
}

/** A new down within `flapWindowMin` of the last recovery reopens the previous incident (N19). */
export function shouldReopen(lastUpAt: Date | null, now: Date, flapWindowMin: number): boolean {
  return lastUpAt !== null && now.getTime() - lastUpAt.getTime() <= flapWindowMin * 60_000;
}

export type ParsedTarget =
  { ok: true; host: string; port: number; url?: string | undefined } | { ok: false; error: string };

const MAX_TARGET = 500;
/** Same shape as `HOST_PORT` of the DTOs (`^[A-Za-z0-9.-]+:\d{1,5}$`), with a host that starts and ends alphanumeric. */
const TCP_TARGET = /^([A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?):(\d{1,5})$/;

/**
 * Validates a probe target for its method: `http` → an http(s) URL without credentials (the target travels in
 * events and in the carrier claim e-mail), `tcp` → `host:port`. Errors are short English reasons; the HTTP layer
 * answers 400 `invalid_target`.
 */
export function parseTarget(target: string, method: "http" | "tcp"): ParsedTarget {
  const t = target.trim();
  if (t.length === 0 || t.length > MAX_TARGET) return { ok: false, error: "empty or too long" };
  if (method === "tcp") {
    const m = TCP_TARGET.exec(t);
    if (!m) return { ok: false, error: "expected host:port" };
    const port = Number(m[2]);
    if (port < 1 || port > 65_535) return { ok: false, error: "port out of range" };
    return { ok: true, host: m[1] ?? "", port };
  }
  let u: URL;
  try {
    u = new URL(t);
  } catch {
    return { ok: false, error: "invalid url" };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:")
    return { ok: false, error: "only http and https urls" };
  if (u.username !== "" || u.password !== "")
    return { ok: false, error: "credentials are not allowed in the url" };
  const port = u.port !== "" ? Number(u.port) : u.protocol === "https:" ? 443 : 80;
  return { ok: true, host: u.hostname, port, url: u.href };
}
