import type { ReactNode } from "react";

import { ShellFrame } from "@/components/shell-frame";

/** Layout of the static shell pages (/, /visita, /tickets, /ticket, /pendientes, /cuenta): no session read here (N26). */
export default function ShellLayout({ children }: { children: ReactNode }) {
  return <ShellFrame>{children}</ShellFrame>;
}
