/**
 * Control target of the probe pass (N20): when the control target (default https://dns.google) fails, the
 * Vijor uplink is suspect and customer probes are skipped. After `blindRuns` consecutive failed runs monitoreo
 * declares itself blind (`monitoreo.sondeo.estado.v1 {ok: false}`); the first good run restores it.
 */
export interface ControlState {
  failedRuns: number;
  blindSince: Date | null;
}

export function nextControlState(
  s: ControlState,
  ok: boolean,
  now: Date,
  blindRuns: number,
): { next: ControlState; transition: "blind" | "restored" | null } {
  if (ok) {
    return {
      next: { failedRuns: 0, blindSince: null },
      transition: s.blindSince !== null ? "restored" : null,
    };
  }
  const failedRuns = s.failedRuns + 1;
  if (s.blindSince === null && failedRuns >= blindRuns) {
    return { next: { failedRuns, blindSince: now }, transition: "blind" };
  }
  return { next: { failedRuns, blindSince: s.blindSince }, transition: null };
}

/** Whole minutes the probe pass was blind (`SondeoEstado.blindMinutes`), rounded up, never negative. */
export function blindMinutes(blindSince: Date, now: Date): number {
  return Math.max(0, Math.ceil((now.getTime() - blindSince.getTime()) / 60_000));
}
