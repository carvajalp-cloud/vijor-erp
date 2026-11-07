import type { Metadata } from "next";

import { PendingList } from "@/components/pending-list";
import { t } from "@/lib/t";

/** `/pendientes` — static shell (CONTRACT N26): the IndexedDB write queue of this device. */
export const dynamic = "force-static";

export const metadata: Metadata = { title: t.pending.title };

export default function PendingPage() {
  return <PendingList />;
}
