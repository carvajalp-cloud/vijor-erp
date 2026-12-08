/**
 * Test-only content-flag overrides (phase 10 e2e): honoured only when ENV_NAME is dev|test, like the services'
 * `/dev/*` simulators. In production ENV_NAME is never dev|test, so the cookie is never read and the page stays static.
 */
export const FLAG_OVERRIDE_COOKIE = "vijor_test_flags";

export function flagOverridesAllowed(env: string | undefined = process.env["ENV_NAME"]): boolean {
  return env === "dev" || env === "test";
}

/** "a=1,b=0,c=on,d=off" (or "a:1|b:0", cookie-safe) → switches each flag on or off; anything else is ignored. */
export function applyFlagOverrides(flags: Set<string>, raw: string | undefined): Set<string> {
  const out = new Set(flags);
  for (const part of (raw ?? "").split(/[,|]/)) {
    const [key, value] = part.split(/[=:]/).map((s) => s.trim());
    if (!key || value === undefined) continue;
    if (value === "1" || value === "on") out.add(key);
    else if (value === "0" || value === "off") out.delete(key);
  }
  return out;
}
