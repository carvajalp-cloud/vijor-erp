/** Phase 13: `www.<apex>` → `https://<apex><path><query>` (301). null for any other host (apex, preview, localhost). */
export function canonicalRedirect(host: string | null, pathname: string, search: string): string | null {
  if (!host) return null;
  const name = host.toLowerCase().split(":")[0] ?? "";
  if (!name.startsWith("www.") || name.length <= 4) return null;
  return `https://${name.slice(4)}${pathname}${search}`;
}
