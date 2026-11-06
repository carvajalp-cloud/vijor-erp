import type { ReactNode } from "react";

import { getFlags } from "@/lib/catalogo";

/**
 * The golden rule (brief §1): a promise block renders only when its content flag
 * is implemented in catalogo. Server component; flags are fetched once per request.
 */
export async function IfFlag({ flag, children, fallback = null }: { flag: string; children: ReactNode; fallback?: ReactNode }) {
  const flags = await getFlags();
  return <>{flags.has(flag) ? children : fallback}</>;
}

export async function flagOn(flag: string): Promise<boolean> {
  return (await getFlags()).has(flag);
}
